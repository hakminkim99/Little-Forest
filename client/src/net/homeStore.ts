import { create } from 'zustand';
import {
  buildHomeInterior,
  parseHomeStorage,
  registerDynamicInterior,
  releaseDynamicInterior,
  type HomeStorageItem,
  type HomeVisitorsEvent,
  type HouseInterior,
  type MyHome,
  type MyHomeEvent,
} from '@little-forest/shared';

/**
 * 내 개인 집 정보 (개인 집 시스템 2단계) — 소유자 본인 화면에만 있는 상태.
 * 방 상태(players 등)와 따로 둔다: 서버가 나에게만 보내 준 값이다.
 *
 * 요청 규칙
 * - 게임에 들어와 내 데이터(PLAYER_DATA)를 처음 받은 뒤 한 번만 요청한다.
 * - 이미 받았으면(ready) 다시 묻지 않는다. 재접속해도 그대로 쓴다 (로그아웃·마을 이동 때 reset).
 * - 기다리는 중(loading)에는 겹쳐 보내지 않는다. 답이 REQUEST_TIMEOUT_MS 안에 오지 않으면 다시 보낼 수 있고,
 *   MAX_ATTEMPTS 번까지 시도한 뒤에는 error 로 둔다.
 *
 * 개인 집 시스템 3단계: 받은 배치를 공용 규칙(buildHomeInterior)으로 다시 검사해 실내를 만들고
 * 공용 실내 목록에 등록한다 → 서버와 같은 벽·가구 충돌로 예측 이동하고, 같은 가구를 그린다.
 * 배치에 문제가 있으면 실내를 만들지 않는다 (서버도 같은 검사로 입장을 막는다).
 */
export const HOME_REQUEST_TIMEOUT_MS = 8000;
export const HOME_MAX_ATTEMPTS = 3;

export type HomeStatus = 'idle' | 'loading' | 'ready' | 'error';

interface HomeState {
  status: HomeStatus;
  home: MyHome | null;
  /** 내 집 실내 (검사를 통과한 배치로 만든 것). 배치·revision 이 바뀌면 새 객체 */
  interior: HouseInterior | null;
  /** 이번 요청으로 집이 처음 만들어졌는지 */
  created: boolean;
  /**
   * 내 가구 보관함 (개인 집 4-3·4-4단계). 서버가 보내 준 값만 쓴다 — 클라에서 수량을 늘리거나 줄이지 않는다.
   * null = 아직 모름 (받은 적 없음). [] = 비어 있음.
   */
  storage: HomeStorageItem[] | null;
  /** 마지막 집 정보에 보관함이 빠져 있었는지 (서버가 읽지 못함 → "다시 불러오기" 안내) */
  storageMissing: boolean;
  error: string | null;
  attempts: number;
  requestedAt: number;
  /** 마지막으로 보관함 다시 불러오기를 보낸 시각 */
  refreshAt: number;
  /** 지금 내 집에 놀러 온 손님 (4-7단계, 서버가 주인에게만 보낸다 — visitorId 는 방문 식별자, 사용자 id 아님). 화면은 4-8단계 */
  visitors: HomeVisitorsEvent['visitors'];
  receiveVisitors(event: HomeVisitorsEvent): void;
  /** 지금 요청을 보내도 되면 loading 으로 바꾸고 true (보내는 쪽이 실제로 send 한다) */
  beginRequest(now: number): boolean;
  /** 보내지 못했을 때 (연결 없음) — 시도 횟수를 되돌린다 */
  cancelRequest(): void;
  /** 답을 기다리다 시간이 지났는지 확인 → 다시 보낼 수 있게 / 다 써 버리면 error */
  checkTimeout(now: number): void;
  receive(event: MyHomeEvent): void;
  /** 보관함 다시 불러오기를 보낼 수 있는지 확인 (ready 일 때만, 기다리는 중이면 겹쳐 보내지 않음) */
  beginRefresh(now: number): boolean;
  reset(): void;
}

const INITIAL = {
  status: 'idle' as HomeStatus,
  home: null,
  interior: null,
  created: false,
  storage: null as HomeStorageItem[] | null,
  storageMissing: false,
  error: null,
  attempts: 0,
  requestedAt: 0,
  refreshAt: -Infinity,
  visitors: [] as HomeVisitorsEvent['visitors'],
};
/** 보관함 다시 불러오기 사이 최소 간격 */
export const HOME_REFRESH_COOLDOWN_MS = 3000;
/** 공용 실내 목록에 등록할 때 쓰는 이름 (이 화면 하나) */
const HOLDER = 'self';

function unregister(interior: HouseInterior | null) {
  if (interior) releaseDynamicInterior(interior.id, HOLDER);
}

export const useHomeStore = create<HomeState>()((set, get) => ({
  ...INITIAL,
  beginRequest(now) {
    const s = get();
    if (s.status === 'ready') return false;
    if (s.status === 'loading' && now - s.requestedAt < HOME_REQUEST_TIMEOUT_MS) return false;
    if (s.attempts >= HOME_MAX_ATTEMPTS) {
      if (s.status !== 'error') set({ status: 'error', error: s.error ?? '내 집 정보를 불러오지 못했어요.' });
      return false;
    }
    set({ status: 'loading', attempts: s.attempts + 1, requestedAt: now });
    return true;
  },
  cancelRequest() {
    const s = get();
    if (s.status !== 'loading') return;
    set({ status: s.home ? 'ready' : 'idle', attempts: Math.max(0, s.attempts - 1) });
  },
  checkTimeout(now) {
    const s = get();
    if (s.status !== 'loading' || now - s.requestedAt < HOME_REQUEST_TIMEOUT_MS) return;
    set(s.attempts >= HOME_MAX_ATTEMPTS ? { status: 'error', error: '내 집 정보를 불러오지 못했어요.' } : { status: 'idle' });
  },
  receive(event) {
    if (!event || typeof event !== 'object') return;
    if (event.ok) {
      if (!event.home || typeof event.home.homeId !== 'string' || !Array.isArray(event.home.furniture)) return;
      const built = buildHomeInterior(event.home);
      if (!built.ok) {
        if (get().status === 'ready') return;
        set({ status: 'error', error: '내 집 배치를 그릴 수 없어요.' });
        return;
      }
      const prev = get().interior;
      // 보관함: 들어 있으면 그 값으로, 빠져 있으면 "모름" — 빈 보관함으로 보지 않는다 (지난 값이 있으면 그대로 둔다)
      const hasStorage = Array.isArray(event.storage);
      const storage = hasStorage ? parseHomeStorage(event.storage) : get().storage;
      registerDynamicInterior(built.interior, HOLDER);
      if (prev && prev.id !== built.interior.id) unregister(prev);
      set({ status: 'ready', home: event.home, interior: built.interior, created: Boolean(event.created), error: null, storage, storageMissing: !hasStorage });
      return;
    }
    // 이미 받은 집이 있으면 늦게 온 실패 답으로 지우지 않는다
    if (get().status === 'ready') return;
    const attempts = get().attempts;
    set({ status: attempts >= HOME_MAX_ATTEMPTS ? 'error' : 'idle', error: typeof event.reason === 'string' ? event.reason : null });
  },
  beginRefresh(now) {
    const s = get();
    if (s.status !== 'ready' || now - s.refreshAt < HOME_REFRESH_COOLDOWN_MS) return false;
    set({ refreshAt: now });
    return true;
  },
  receiveVisitors(event) {
    const list = Array.isArray(event?.visitors) ? event.visitors : [];
    set({
      visitors: list
        .filter((v) => v && typeof v.visitorId === 'string' && typeof v.name === 'string')
        .map((v) => ({ visitorId: v.visitorId, name: v.name })),
    });
  },
  reset() {
    unregister(get().interior);
    set({ ...INITIAL });
  },
}));
