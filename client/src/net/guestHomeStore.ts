import { create } from 'zustand';
import {
  buildHomeInterior,
  homeIdOfSpace,
  registerDynamicInterior,
  releaseDynamicInterior,
  type HomeLayoutUpdateEvent,
  type HouseInterior,
  type VisitHomeEvent,
} from '@little-forest/shared';

/**
 * 다른 사람의 개인 집에 손님으로 놀러 갔을 때의 상태 (개인 집 시스템 4-7단계).
 * 내 집 정보(homeStore — 내 배치·보관함)와 따로 둔다: 섞이면 남의 집에서 내 집 배치를 그리거나 편집 화면이 열릴 수 있다.
 *
 * 들고 있는 것: 지금 놀러 간 공간 id, 집 주인 이름, 서버가 보내 준 가구 배치로 만든 실내.
 * 들고 있지 않는 것: 주인 userId·보관함·revision·편집 권한 (서버도 보내지 않는다).
 *
 * 실내는 공용 실내 목록에 'guest' 이름으로 등록한다 → 서버와 같은 벽·가구 충돌로 예측 이동하고,
 * 같은 가구를 그리고, 같은 가구 id 로 앉기·눕기를 요청한다 (앉을 수 있는지는 서버가 다시 확인한다).
 *
 * 받은 초대·보낸 초대 화면 상태는 homeInviteStore (4-8단계) 가 따로 들고 있다.
 */
const HOLDER = 'guest';

interface GuestHomeState {
  /** 놀러 간 공간 id (home:<id>). '' = 손님이 아님 */
  space: string;
  ownerName: string;
  interior: HouseInterior | null;
  /** 배치를 받을 때마다 올리는 화면용 번호 (주인의 revision 이 아니다 — 서버는 revision 을 보내지 않는다) */
  version: number;
  receiveVisit(event: VisitHomeEvent): boolean;
  receiveLayout(event: HomeLayoutUpdateEvent): boolean;
  /** 방문 끝 (HOME_VISIT_ENDED). space 가 지금 방문과 다르면 무시 */
  end(space: string): void;
  /**
   * 내 공간이 바뀌었을 때 (방 상태). 방문 중인 공간에서 다른 곳으로 옮겨졌으면 정리한다
   * — HOME_VISIT_ENDED 가 오지 못한 경우(끊김 등)를 위한 방어. 방문 공간으로 "들어오는" 변화는 건드리지 않는다
   * (VISIT_HOME 이 방 상태보다 먼저 도착한다).
   */
  onSpaceChange(prev: string, next: string): void;
  reset(): void;
}

function build(space: string, template: unknown, furniture: unknown, version: number, balconyBuilt = false): HouseInterior | null {
  const homeId = homeIdOfSpace(space);
  if (!homeId || typeof template !== 'string' || !Array.isArray(furniture)) return null;
  // 내 집과 같은 공용 검사로 실내를 만든다 (배치가 이상하면 그리지 않는다 — 서버도 같은 검사를 통과한 배치만 보낸다)
  const built = buildHomeInterior({ homeId, template, revision: version, furniture, balconyBuilt });
  return built.ok ? built.interior : null;
}

const INITIAL = { space: '', ownerName: '', interior: null as HouseInterior | null, version: 0 };

export const useGuestHomeStore = create<GuestHomeState>()((set, get) => ({
  ...INITIAL,
  receiveVisit(event) {
    if (!event || typeof event !== 'object') return false;
    const version = get().version + 1;
    const interior = build(event.space, event.template, event.furniture, version, event.balconyBuilt === true);
    if (!interior) return false;
    const prev = get().interior;
    registerDynamicInterior(interior, HOLDER);
    if (prev && prev.id !== interior.id) releaseDynamicInterior(prev.id, HOLDER);
    set({ space: interior.id, ownerName: typeof event.ownerName === 'string' ? event.ownerName : '', interior, version });
    return true;
  },
  receiveLayout(event) {
    if (!event || typeof event !== 'object') return false;
    const s = get();
    // 지금 놀러 가 있는 집의 배치만 받는다
    if (!s.space || event.space !== s.space) return false;
    const version = s.version + 1;
    const interior = build(event.space, event.template, event.furniture, version, event.balconyBuilt === true);
    if (!interior) return false;
    registerDynamicInterior(interior, HOLDER);
    set({ interior, version });
    return true;
  },
  end(space) {
    if (!get().space || space !== get().space) return;
    get().reset();
  },
  onSpaceChange(prev, next) {
    const s = get().space;
    if (s && prev === s && next !== s) get().reset();
  },
  reset() {
    const interior = get().interior;
    if (interior) releaseDynamicInterior(interior.id, HOLDER);
    set({ ...INITIAL, version: get().version });
  },
}));

/**
 * 화면 위쪽 장소 이름: 손님으로 놀러 간 집이면 "○○ 님의 집" (개인 집 템플릿의 기본 이름 "내 집"을 남의 집에 쓰지 않게).
 * 그 밖의 실내는 원래 이름 그대로.
 */
export function interiorPlaceName(interiorId: string, defaultName: string): string {
  const { space, ownerName } = useGuestHomeStore.getState();
  if (space && interiorId === space) return `${ownerName || '이웃'} 님의 집`;
  return defaultName;
}
