/**
 * 게임 서버(Colyseus) 연결 하나를 관리한다.
 * - 입장(joinOrCreate) / 잠깐 끊김 → SDK 자동 재접속 / 완전히 끊김 → 몇 초 뒤 새로 입장(서버가 마지막 위치로 복귀시켜 줌)
 * - 받은 상태를 두 갈래로 나눈다:
 *   · 자주 바뀌는 위치 → 보간 버퍼(SnapshotBuffer)·내 캐릭터 보정값 (React 리렌더 없음, 3D 쪽이 매 프레임 꺼내 씀)
 *   · 가끔 바뀌는 정보(이름·접속 여부·감정) → networkStore (HUD 가 구독)
 */
import { Client, type Room } from '@colyseus/sdk';
import {
  CLOSE_CODES,
  EVENT,
  MESSAGE,
  ROOM_NAME,
  JitterTracker,
  PATCH_INTERVAL_MS,
  SnapshotBuffer,
  isEmote,
  isPlayerAction,
  isSpecies,
  isVillagerId,
  type ActivityResultEvent,
  type Emote,
  type FishBiteEvent,
  type GardenPlot,
  type GatherStateEvent,
  type VillagerAction,
  type VillagerTalkEvent,
  type InputMessage,
  type JoinOptions,
  type PlayerDataEvent,
  type RejectedEvent,
  type SaveStatusEvent,
  type SocialEvent,
  type VillageInfoEvent,
} from '@little-forest/shared';
import { useProgressStore, type PlacedDecoration } from '../progress/progressStore';
import { useSocialStore } from '../social/socialStore';
import { GAME_SERVER_URL } from './config';
import { getAccessToken } from '../auth/supabaseClient';
import { useNetworkStore, type NetPlayer } from './networkStore';
import { localJump } from '../game/player/localJump';
import { useActivityStore, villagerTargets, type VillagerView } from '../activity/activityStore';

/** 서버의 PlayerState 를 클라에서 읽는 모양 */
interface PlayerView {
  userId: string;
  name: string;
  species: string;
  colorId: string;
  x: number;
  z: number;
  rotY: number;
  moving: boolean;
  emote: string;
  action?: string;
  lastInputSeq: number;
  connected: boolean;
  /** 서버가 승인한 점프 횟수 (바뀌면 새 점프) */
  jumpSeq?: number;
}
interface VillagerStateView {
  id: string;
  x: number;
  z: number;
  rotY: number;
  moving: boolean;
  action: string;
}
interface GardenPlotStateView {
  plotId: string;
  plantedBy: string;
  plantedByName: string;
  flowerId: string;
  waterCount: number;
  wateredAt: number;
  plantedAt: number;
}
type MapView<T> = Map<string, T> & { forEach(cb: (v: T, key: string) => void): void };
interface VillageView {
  players: Map<string, PlayerView> & { forEach(cb: (p: PlayerView, key: string) => void): void };
  villagers?: MapView<VillagerStateView>;
  garden?: MapView<GardenPlotStateView>;
  decorations?: Map<string, PlacedDecoration> & { forEach(cb: (d: PlacedDecoration, key: string) => void): void };
}

/** 내 캐릭터에 대한 서버 확정값 */
export interface SelfUpdate {
  x: number;
  z: number;
  lastInputSeq: number;
  /** 새로 입장해서 받은 첫 값 → 예측 위치를 통째로 맞춰야 함 */
  fresh: boolean;
}

const RETRY_DELAY_MS = 4000;

const MATCHMAKE_REJECT_CODES = new Set([
  521, // MATCHMAKE_INVALID_CRITERIA (마을이 가득 참 등)
  525, // AUTH_FAILED (구성원이 아님)
  526, // APPLICATION_ERROR (캐릭터가 없음, 저장된 정보를 못 불러옴)
]);

export class VillageConnection {
  private client = new Client(GAME_SERVER_URL);
  private room: Room<any, VillageView> | null = null;
  private disposed = false;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private freshJoin = false;
  private pendingSelf: SelfUpdate | null = null;
  private playersKey = '';
  private decorationsKey = '';
  private villagersKey = '';
  private gardenKey = '';
  readonly buffers = new Map<string, SnapshotBuffer>();
  /** 플레이어별로 마지막으로 본 jumpSeq (처음 본 값은 기록만 하고 점프로 치지 않는다) */
  private seenJumpSeq = new Map<string, number>();
  /** 다른 플레이어의 가장 최근 점프가 도착한 시각 (performance.now, 위치 스냅샷과 같은 시계) */
  private remoteJumpAt = new Map<string, number>();
  /** 상태 도착 간격의 흔들림 → 다른 플레이어를 얼마나 과거로 그릴지 (네트워크가 들쭉날쭉하면 늘어남) */
  readonly jitter = new JitterTracker(PATCH_INTERVAL_MS);
  private pingTimer: ReturnType<typeof setInterval> | null = null;

  constructor(private villageId: string) {}

  /**
   * 탭을 닫거나 새로고침할 때: "나가기"를 알리고 끊는다.
   * 그냥 끊기면 서버는 네트워크 문제로 보고 20초 동안 캐릭터를 남겨 두기 때문에,
   * 다른 사람 화면에서 바로 사라지도록 정상 퇴장으로 처리한다. (마지막 위치는 서버가 기억)
   */
  private onPageHide = () => {
    const room = this.room;
    if (room) void room.leave(true).catch(() => undefined);
  };

  /** 이번 프레임에 쓸 보간 지연 (여러 플레이어가 한 프레임에 불러도 한 번만 움직인다) */
  private delayFrame = { at: 0, value: 110 };
  interpolationDelay(dt: number): number {
    const now = performance.now();
    if (now - this.delayFrame.at > 4) this.delayFrame = { at: now, value: this.jitter.delay(dt) };
    return this.delayFrame.value;
  }

  get sessionId(): string | null {
    return this.room?.sessionId ?? null;
  }

  get isConnected(): boolean {
    return useNetworkStore.getState().status === 'connected';
  }

  start(): void {
    window.addEventListener('pagehide', this.onPageHide);
    void this.join();
  }

  /** 1/30초마다 내 이동 입력을 보낸다 (연결이 없으면 보내지 않음) */
  sendInput(input: InputMessage): void {
    const status = useNetworkStore.getState().status;
    if (this.room && (status === 'connected' || status === 'reconnecting')) this.room.send(MESSAGE.INPUT, input);
  }

  /**
   * 점프 요청 (내용 없음). 서버가 쿨다운·연결·활동을 확인하고 승인하면 jumpSeq 를 올린다.
   * 거절되면 REJECTED(action 'jump') 가 와서 내 화면의 점프를 거둔다. 연결이 없으면 false.
   */
  sendJump(): boolean {
    if (!this.room || !this.isConnected) return false;
    this.room.send(MESSAGE.JUMP, {});
    return true;
  }

  /** 다른 플레이어의 가장 최근 점프가 도착한 시각 (없으면 undefined) */
  remoteJumpStart(sessionId: string): number | undefined {
    return this.remoteJumpAt.get(sessionId);
  }

  private clearJumps(): void {
    this.seenJumpSeq.clear();
    this.remoteJumpAt.clear();
  }

  sendEmote(emote: Emote): void {
    if (this.room && this.isConnected) this.room.send(MESSAGE.EMOTE, { emote });
  }

  /** 채팅 보내기. 연결이 없으면 false (서버가 길이·도배를 다시 검사하고 거절하면 REJECTED 로 알려 줌) */
  sendChat(text: string): boolean {
    if (!this.room || !this.isConnected) return false;
    this.room.send(MESSAGE.CHAT, { text });
    return true;
  }

  /** 가까이 있는 친구에게 인사 (거리는 서버가 다시 확인) */
  sendGreet(targetSessionId: string): boolean {
    if (!this.room || !this.isConnected) return false;
    this.room.send(MESSAGE.GREET, { targetSessionId });
    return true;
  }

  /** 가방의 장식물을 (x, z)에 놓기 — 서버가 자리·개수·권한을 확인하고 DB 에 저장한 뒤 모두에게 보인다 */
  placeDecoration(itemId: string, x: number, z: number, rotY: number): boolean {
    if (!this.room || !this.isConnected) return false;
    this.room.send(MESSAGE.PLACE_DECORATION, { itemId, x, z, rotY });
    return true;
  }

  /** 놓인 장식물 치우기 (놓은 사람 또는 관리자 — 서버가 확인) */
  removeDecoration(id: string): boolean {
    if (!this.room || !this.isConnected) return false;
    this.room.send(MESSAGE.REMOVE_DECORATION, { id });
    return true;
  }

  // ───────────── 8단계: 주민·활동 (결과는 모두 서버가 정한다) ─────────────

  private sendIfConnected(type: string, payload: unknown = {}): boolean {
    if (!this.room || !this.isConnected) return false;
    this.room.send(type, payload);
    return true;
  }

  /** 주민에게 말 걸기 (hour: 내 시계의 시각 → 아침/낮/저녁 인사에만 쓰임) */
  talk(villagerId: string, hour: number): boolean {
    return this.sendIfConnected(MESSAGE.TALK, { villagerId, hour });
  }

  fishCast(): boolean {
    return this.sendIfConnected(MESSAGE.FISH_CAST);
  }

  fishReel(): boolean {
    return this.sendIfConnected(MESSAGE.FISH_REEL);
  }

  fishCancel(): boolean {
    return this.sendIfConnected(MESSAGE.FISH_CANCEL);
  }

  gather(spotId: string): boolean {
    return this.sendIfConnected(MESSAGE.GATHER, { spotId });
  }

  garden(plotId: string, action: 'plant' | 'water' | 'harvest'): boolean {
    return this.sendIfConnected(MESSAGE.GARDEN, { plotId, action });
  }

  /** 내 캐릭터 보정값 — 새 값이 왔을 때 한 번만 돌려준다 */
  takeSelfUpdate(): SelfUpdate | null {
    const u = this.pendingSelf;
    this.pendingSelf = null;
    return u;
  }

  /** 지금 바로 다시 연결 시도 (안내창의 "다시 연결" 버튼) */
  retryNow(): void {
    if (this.disposed || this.room) return;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    void this.join();
  }

  dispose(): void {
    this.disposed = true;
    window.removeEventListener('pagehide', this.onPageHide);
    if (this.retryTimer) clearTimeout(this.retryTimer);
    const room = this.room;
    this.room = null;
    if (room) {
      room.removeAllListeners();
      void room.leave(true).catch(() => undefined);
    }
    this.buffers.clear();
    this.clearJumps();
    this.stopPing();
    useNetworkStore.setState({ status: 'connecting', detail: null, retryAt: null, players: [], selfSessionId: null, pingMs: null });
    useSocialStore.getState().clear();
    useProgressStore.getState().reset();
    useActivityStore.getState().reset();
  }

  // ───────────── 내부 ─────────────

  private async join(): Promise<void> {
    if (this.disposed) return;
    const prev = useNetworkStore.getState().status;
    useNetworkStore.setState({
      status: prev === 'offline' ? 'offline' : 'connecting',
      detail: prev === 'offline' ? '게임 서버에 다시 연결하는 중…' : null,
      retryAt: null,
    });
    // 캐릭터는 보내지 않는다: 서버가 DB 에 저장된 캐릭터·위치·진행 상황을 불러온다
    const options: JoinOptions = { villageId: this.villageId };
    try {
      // 로그인 토큰을 붙여 입장 요청 → 서버가 서명 검증 + 이 마을 구성원인지 확인 (아니면 525 로 거절)
      this.client.auth.token = (await getAccessToken()) ?? '';
      const room = await this.client.joinOrCreate<VillageView>(ROOM_NAME, options);
      if (this.disposed) {
        void room.leave(true).catch(() => undefined);
        return;
      }
      this.attach(room);
    } catch (error) {
      if (this.disposed) return;
      const code = (error as { code?: number }).code;
      const message = error instanceof Error ? error.message : String(error);
      if (code !== undefined && MATCHMAKE_REJECT_CODES.has(code)) {
        useNetworkStore.setState({ status: 'rejected', detail: message, retryAt: null });
        return;
      }
      console.warn('[net] 접속 실패:', message);
      this.goOffline('게임 서버에 연결할 수 없어요.');
    }
  }

  private attach(room: Room<any, VillageView>): void {
    this.room = room;
    this.freshJoin = true;
    this.playersKey = '';
    this.decorationsKey = '';
    this.villagersKey = '';
    this.gardenKey = '';
    this.buffers.clear();
    this.clearJumps();
    useActivityStore.getState().setFishing('idle');
    // 서버의 재접속 대기(20초) 안에서 SDK 가 알아서 다시 붙는다
    room.reconnection.maxRetries = 12;
    room.reconnection.minUptime = 1000;

    useNetworkStore.setState({ status: 'connected', detail: null, retryAt: null, selfSessionId: room.sessionId });
    this.startPing(room);

    room.onStateChange((state) => this.onState(state));
    // 소셜 이벤트: 채팅·인사·입장·퇴장은 모두 서버를 거쳐 같은 마을 사람에게만 온다
    room.onMessage(EVENT.SOCIAL_HISTORY, (events: SocialEvent[]) => {
      useSocialStore.getState().setHistory(Array.isArray(events) ? events : [], room.sessionId);
    });
    room.onMessage(EVENT.SOCIAL, (event: SocialEvent) => {
      useSocialStore.getState().receive(event, room.sessionId);
    });
    room.onMessage(EVENT.REJECTED, (event: RejectedEvent) => {
      // 점프 거절은 알림 없이 내 화면의 점프만 거둔다 (서버 기준과 어긋난 점프가 남지 않도록)
      if (event.action === 'jump') {
        localJump.cancel(performance.now());
        return;
      }
      useSocialStore.getState().toast(event.reason, 'warn');
    });
    // 저장 데이터: 서버(DB)가 기준. 입장·재접속·변경 때마다 최신 값이 온다
    room.onMessage(EVENT.PLAYER_DATA, (event: PlayerDataEvent) => {
      useProgressStore.getState().receive(event.progress, event.isNew);
    });
    room.onMessage(EVENT.VILLAGE_INFO, (info: VillageInfoEvent) => {
      useProgressStore.getState().setVillage(info);
    });
    room.onMessage(EVENT.SAVE_STATUS, (event: SaveStatusEvent) => {
      if (event.message) useSocialStore.getState().toast(event.ok ? `💾 ${event.message}` : `⚠️ ${event.message}`, event.ok ? 'info' : 'warn');
    });
    // 8단계: 주민 대화·낚시·채집·텃밭 (나에게만 오는 결과)
    room.onMessage(EVENT.VILLAGER_TALK, (event: VillagerTalkEvent) => {
      if (isVillagerId(event.villagerId)) useActivityStore.getState().receiveTalk(event);
    });
    room.onMessage(EVENT.FISH_BITE, (event: FishBiteEvent) => {
      useActivityStore.getState().setFishing('bite', event.windowMs);
    });
    room.onMessage(EVENT.ACTIVITY_RESULT, (event: ActivityResultEvent) => {
      useActivityStore.getState().receiveResult(event);
    });
    room.onMessage(EVENT.GATHER_STATE, (event: GatherStateEvent) => {
      useActivityStore.getState().receiveGatherState(event.cooldowns ?? {}, event.serverNow);
    });
    room.onDrop(() => {
      useNetworkStore.setState({ status: 'reconnecting', detail: '연결이 잠깐 끊겼어요. 다시 연결하는 중…' });
    });
    room.onReconnect(() => {
      useNetworkStore.setState({ status: 'connected', detail: null });
      // 끊긴 동안 못 보낸 설정이 있으면 지금 저장
      void useProgressStore.getState().flushPending();
    });
    room.onLeave((code) => {
      if (this.room !== room) return;
      this.room = null;
      this.stopPing();
      this.buffers.clear();
    this.clearJumps();
      useNetworkStore.setState({ players: [], selfSessionId: null, pingMs: null });
      if (this.disposed) return;
      if (code === CLOSE_CODES.ACCESS_REVOKED) {
        useNetworkStore.setState({ status: 'rejected', detail: '마을 관리자가 이 계정의 마을 접근 권한을 해제했어요.' });
        return;
      }
      if (code === CLOSE_CODES.REPLACED) {
        useNetworkStore.setState({ status: 'replaced', detail: '다른 창에서 같은 캐릭터로 접속해서 이 창의 연결을 넘겨줬어요.' });
        return;
      }
      this.goOffline('마을과의 연결이 끊어졌어요.');
    });
    room.onError((code, message) => console.warn('[net] 방 오류', code, message));
  }

  /** 주민: 위치는 매 프레임 쓰는 값이라 store 가 아니라 모듈 변수(villagerTargets)로 */
  private readVillagers(state: VillageView): void {
    if (!state.villagers) return;
    const views: VillagerView[] = [];
    state.villagers.forEach((v) => {
      if (!isVillagerId(v.id)) return;
      villagerTargets.set(v.id, { x: v.x, z: v.z, rotY: v.rotY, moving: v.moving });
      views.push({ id: v.id, action: v.action as VillagerAction | '' });
    });
    const key = views.map((v) => `${v.id}|${v.action}`).join(',');
    if (key !== this.villagersKey) {
      this.villagersKey = key;
      useActivityStore.getState().setVillagers(views);
    }
  }

  /** 텃밭 (마을 사람 모두가 함께 쓰는 칸) */
  private readGarden(state: VillageView): void {
    if (!state.garden) return;
    const plots: GardenPlot[] = [];
    state.garden.forEach((g) =>
      plots.push({
        plotId: g.plotId,
        plantedBy: g.plantedBy || null,
        plantedByName: g.plantedByName,
        flowerId: g.flowerId,
        waterCount: g.waterCount,
        wateredAt: g.wateredAt,
        plantedAt: g.plantedAt,
      }),
    );
    const key = plots.map((p) => `${p.plotId}|${p.plantedBy}|${p.waterCount}|${p.wateredAt}`).sort().join(',');
    if (key !== this.gardenKey) {
      this.gardenKey = key;
      useActivityStore.getState().setGarden(plots);
    }
  }

  /** 5초마다 왕복 시간(ping)을 재서 화면에 보여 준다 (느린 연결 안내용) */
  private startPing(room: Room<any, VillageView>): void {
    this.stopPing();
    const measure = () => {
      if (this.room !== room || useNetworkStore.getState().status !== 'connected') return;
      try {
        room.ping((ms) => {
          if (this.room === room) useNetworkStore.setState({ pingMs: Math.round(ms) });
        });
      } catch {
        // 연결이 막 끊기는 중이면 무시
      }
    };
    measure();
    this.pingTimer = setInterval(measure, 5000);
  }

  private stopPing(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
  }

  private goOffline(detail: string): void {
    const retryAt = Date.now() + RETRY_DELAY_MS;
    useNetworkStore.setState({ status: 'offline', detail, retryAt, players: [], selfSessionId: null, pingMs: null });
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.join();
    }, RETRY_DELAY_MS);
  }

  private onState(state: VillageView): void {
    const room = this.room;
    if (!room || !state.players) return;
    const now = performance.now();
    this.jitter.push(now);
    const list: NetPlayer[] = [];

    state.players.forEach((p, sessionId) => {
      const isSelf = sessionId === room.sessionId;
      // 점프: jumpSeq 가 바뀌었을 때만 새 점프. 처음 보는 값(입장·재입장 직후)은 기록만 해서 지난 점프를 다시 그리지 않는다.
      // 내 점프는 누르는 즉시 화면에 그리므로(예측) 여기서는 기록만 한다.
      const jumpSeq = p.jumpSeq ?? 0;
      const seen = this.seenJumpSeq.get(sessionId);
      this.seenJumpSeq.set(sessionId, jumpSeq);
      if (!isSelf && seen !== undefined && seen !== jumpSeq) this.remoteJumpAt.set(sessionId, now);
      if (import.meta.env.DEV && seen !== jumpSeq) {
        // 브라우저 테스트용: 점프 번호가 바뀌는 것을 프레임과 상관없이 기록 (처음 본 값은 replay=false 로 표시)
        const w = window as unknown as { __lfJumps?: object[] };
        (w.__lfJumps ??= []).push({ name: p.name, isSelf, jumpSeq, t: Math.round(now), played: !isSelf && seen !== undefined });
        if (w.__lfJumps.length > 200) w.__lfJumps.shift();
      }
      if (isSelf) {
        this.pendingSelf = { x: p.x, z: p.z, lastInputSeq: p.lastInputSeq, fresh: this.freshJoin || !!this.pendingSelf?.fresh };
        this.freshJoin = false;
      } else {
        let buffer = this.buffers.get(sessionId);
        if (!buffer) {
          buffer = new SnapshotBuffer();
          this.buffers.set(sessionId, buffer);
        }
        buffer.push({ t: now, x: p.x, z: p.z, rotY: p.rotY, moving: p.moving });
      }
      list.push({
        sessionId,
        userId: p.userId,
        name: p.name,
        species: isSpecies(p.species) ? p.species : 'rabbit',
        colorId: p.colorId,
        connected: p.connected,
        emote: isEmote(p.emote) ? p.emote : '',
        action: p.action && isPlayerAction(p.action) ? p.action : '',
        isSelf,
      });
    });

    // 장식물 (자주 바뀌지 않으므로 바뀌었을 때만 store 갱신)
    const decorations: PlacedDecoration[] = [];
    state.decorations?.forEach((d) =>
      decorations.push({ id: d.id, itemId: d.itemId, x: d.x, z: d.z, rotY: d.rotY, placedBy: d.placedBy, placedByName: d.placedByName }),
    );
    const dKey = decorations.map((d) => d.id).sort().join(',');
    if (dKey !== this.decorationsKey) {
      this.decorationsKey = dKey;
      useProgressStore.getState().setDecorations(decorations);
    }

    this.readVillagers(state);
    this.readGarden(state);

    // 나간 사람의 보간 버퍼 정리
    for (const id of this.buffers.keys()) if (!state.players.has(id)) this.buffers.delete(id);
    for (const id of this.seenJumpSeq.keys()) {
      if (!state.players.has(id)) {
        this.seenJumpSeq.delete(id);
        this.remoteJumpAt.delete(id);
      }
    }

    // HUD 용 목록은 실제로 바뀌었을 때만 갱신 (매 패치마다 리렌더하지 않도록)
    list.sort((a, b) => Number(b.isSelf) - Number(a.isSelf) || a.name.localeCompare(b.name, 'ko'));
    const key = list.map((p) => `${p.sessionId}|${p.name}|${p.species}|${p.colorId}|${p.connected}|${p.emote}|${p.action}`).join(',');
    if (key !== this.playersKey) {
      this.playersKey = key;
      useNetworkStore.setState({ players: list });
    }
  }
}

// ───────────── 한 화면에 연결 하나 ─────────────
// React 개발 모드(StrictMode)는 effect 를 두 번 실행한다. 바로 끊고 다시 들어가면 같은 사용자의 입장 요청이
// 엇갈릴 수 있으므로, 연결은 하나만 두고 정리는 잠깐 미뤄서 곧바로 다시 쓰면 그대로 이어 쓴다.

let current: VillageConnection | null = null;
let currentKey = '';
let releaseTimer: ReturnType<typeof setTimeout> | null = null;

export function acquireVillageConnection(villageId: string, appearanceKey = ''): VillageConnection {
  // appearanceKey: 캐릭터를 바꾸고 돌아오면 새로 입장해서 서버가 새 캐릭터를 읽게 한다
  const key = JSON.stringify([villageId, appearanceKey]);
  if (releaseTimer) {
    clearTimeout(releaseTimer);
    releaseTimer = null;
  }
  if (current && currentKey === key) return current;
  current?.dispose();
  current = new VillageConnection(villageId);
  currentKey = key;
  current.start();
  return current;
}

export function releaseVillageConnection(connection: VillageConnection): void {
  if (connection !== current) return;
  if (releaseTimer) clearTimeout(releaseTimer);
  releaseTimer = setTimeout(() => {
    releaseTimer = null;
    if (current === connection) {
      connection.dispose();
      current = null;
      currentKey = '';
    }
  }, 150);
}

/** 3D 쪽(useFrame)에서 지금 연결을 꺼내 쓸 때 */
export function getVillageConnection(): VillageConnection | null {
  return current;
}
