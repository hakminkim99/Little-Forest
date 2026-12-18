/**
 * 업데이트 20-C: 숨바꼭질 (서버 권위). 한 방(마을)에 한 판.
 *
 * 단계: lobby(대기) → counting(술래가 세는 동안 숨기) → seeking(찾기) → done(결과) → lobby.
 * 지키는 것:
 * - 숨은 사람의 자리(spotId)는 이 객체의 메모리에만 있다. 방 상태(PlayerState)·방송·HIDE_STATE 어디에도 넣지 않는다.
 *   숨은 사람(숨기 전인 사람 포함)은 본인 말고 누구의 view 에도 없다 (VillageRoom.refreshViews 가 canView 로 걸러냄).
 * - 찾기는 모든 자리가 같은 코드 경로·같은 문구 (없으면 HIDE_MISS 한 가지). 술래만 받는다.
 * - 스스로 나온 사람은 "나온 자리"가 곧 "거기 있었다"는 정보이므로 대기 정자(중립 지점)로 옮긴 뒤에 다시 보이게 한다.
 * - 모든 판은 반드시 끝난다 (단계 시간 + 하드 캡 + 사람이 모자라면 중단).
 * - 보상은 판이 끝난 뒤 사람마다 한 번: 금액은 hideRewardFor, 하루 한도는 서버 메모리로 먼저 보고 DB(lf_hide_seek_reward)가 최종 판단.
 *   요청 id 는 (판, 사용자)로 정해져 같은 판 보상은 다시 보내도 한 번만 들어간다.
 */
import { createHash } from 'node:crypto';
import {
  EVENT,
  HIDE_ACTION_COOLDOWN_MS,
  HIDE_DURI_NAME,
  HIDE_MAX_PLAYERS,
  HIDE_MISS_TEXT,
  HIDE_REWARD_DAILY_MAX,
  HIDE_ROUND_EXTRA_MS,
  HIDE_SEARCH_COOLDOWN_MS,
  HIDE_SPOTS,
  HIDE_SPOT_RANGE,
  HIDE_SPOT_SERVER_SLACK,
  HIDE_TIMINGS,
  canSeeInHide,
  dailyKey,
  getHideSpot,
  hideNeutralFor,
  hideRewardFor,
  hideSpotHidePoint,
  hideSpotWorld,
  hideStartCheck,
  isHideSpotId,
  nextHidePhase,
  pickHideSeeker,
  type HideDuriEvent,
  type HideFoundEvent,
  type HideMissEvent,
  type HideParticipantInfo,
  type HidePhase,
  type HideResultEvent,
  type HideRole,
  type HideSpot,
  type HideStateEvent,
  type HideTimings,
  type PlayerProgress,
} from '@little-forest/shared';
import type { HideSeekRepo } from '../../db/hideSeekRepo';
import { DuriSeeker } from './hideSeekNpc';

/** 이 시스템이 보는 플레이어 (PlayerState 의 일부) */
export interface HideBody {
  userId: string;
  name: string;
  x: number;
  z: number;
  rotY: number;
  connected: boolean;
  hp: number;
}

export interface HideSeekHost {
  now(): number;
  random(): number;
  newId(): string;
  /** 지금 숲 안에 있는 연결된 사람들 (들어온 순서) */
  members(): { sessionId: string; player: HideBody }[];
  /** 같은 공간 안 순간이동 (위치·방향을 바꾸고, 대기 입력을 비우고, 그 사람의 화면이 새 자리로 맞춰지게) */
  teleport(sessionId: string, pose: { x: number; z: number; rotY: number }): void;
  /** 누가 누구를 볼 수 있는지 다시 계산 (단계·역할·발견 상태가 바뀔 때마다) */
  refreshViews(): void;
  send(sessionId: string, type: string, payload: unknown): void;
  sendProgress(userId: string, progress: PlayerProgress): void;
  reject(sessionId: string, reason: string): void;
  later(ms: number, fn: () => void): void;
  repo: HideSeekRepo | null;
  /** 단계 시간 (테스트가 짧게 줄여 쓴다. 없으면 기본값) */
  timings?(): HideTimings | undefined;
  log(message: string): void;
}

interface Part {
  sessionId: string;
  userId: string;
  name: string;
  role: HideRole;
  /** 숨는 자리에 숨어 있다 (자리 id 는 이 객체 밖으로 나가지 않는다) */
  hidden: boolean;
  spotId: string | null;
}

interface Round {
  no: number;
  id: string;
  phase: HidePhase;
  phaseAt: number;
  startedAt: number;
  seekAt: number | null;
  /** 사람 술래 (두리가 술래면 null) */
  seeker: string | null;
  seekerName: string;
  duriSeeker: boolean;
  parts: Map<string, Part>;
  foundCount: number;
  outcome: HideResultEvent['outcome'] | null;
}

/** 판·사용자로 정한 보상 요청 id (UUID 모양) — 같은 판의 같은 사람은 몇 번을 보내도 같은 id */
export function hideRewardRequestId(roundId: string, userId: string): string {
  const h = createHash('sha256').update(`hide-seek:${roundId}:${userId}`).digest('hex');
  const variant = ((parseInt(h[16], 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

const REWARD_RETRY_MS = [0, 2_000, 6_000] as const;

export class HideSeekSystem {
  private phase: HidePhase = 'lobby';
  private round: Round | null = null;
  private roundCounter = 0;
  private volunteers = new Set<string>();
  private lastAction = new Map<string, number>();
  private lastSearch = new Map<string, number>();
  private duri: DuriSeeker;
  private lastDuriSendAt = 0;
  private lobbyKey = '';
  private rewardedToday = new Map<string, { day: string; n: number }>();
  private disposed = false;

  constructor(private host: HideSeekHost) {
    this.duri = new DuriSeeker(() => host.random());
  }

  private get tm(): HideTimings {
    return this.host.timings?.() ?? HIDE_TIMINGS;
  }

  // ───────────── 방이 묻는 것 ─────────────

  get currentPhase(): HidePhase {
    return this.phase;
  }

  /** 지금 판이 진행 중인가 (counting·seeking) */
  get active(): boolean {
    return this.phase === 'counting' || this.phase === 'seeking';
  }

  /** 숲에 더 들어올 수 있는지 (null = 들어올 수 있음) */
  entryBlocked(): string | null {
    return this.host.members().length >= HIDE_MAX_PLAYERS ? '숨바꼭질 숲이 가득 찼어요. 조금 있다가 다시 와 주세요. 🌳' : null;
  }

  /**
   * 보는 사람(viewer)이 숲 안의 대상(target)을 볼 수 있는지 (같은 공간인지는 부르는 쪽이 먼저 본다).
   * 판 중에는 숨은 사람(숨기 전 포함)이 본인 말고 누구에게도 안 보인다.
   */
  canView(viewerSessionId: string, targetSessionId: string): boolean {
    if (viewerSessionId === targetSessionId) return true;
    if (!this.round || !this.active) return true;
    const role = this.round.parts.get(targetSessionId)?.role ?? 'spectator';
    return canSeeInHide(this.phase, false, { role });
  }

  /** 지금 "숨은 사람" 역할인지 (숨기 전 포함). 이 사람은 말·인사·감정표현·점프를 못 하고, 다른 사람이 대상으로 지정해도 없는 사람처럼 답한다 */
  isConcealed(sessionId: string): boolean {
    if (!this.round || !this.active) return false;
    return this.round.parts.get(sessionId)?.role === 'hider';
  }

  /** 움직이지 못하는 사람 (자리에 숨은 사람, 세는 동안의 술래) */
  isFrozen(sessionId: string): boolean {
    if (!this.round || !this.active) return false;
    const p = this.round.parts.get(sessionId);
    if (!p) return false;
    return (p.role === 'hider' && p.hidden) || (p.role === 'seeker' && this.phase === 'counting');
  }

  // ───────────── 들어오고 나가기 ─────────────

  /** 숲에 들어온 직후 (위치는 방이 이미 정했다) */
  onEnter(sessionId: string): void {
    this.host.refreshViews();
    this.sendState(sessionId);
    this.broadcastLobbyIfChanged(true);
  }

  /** 숲을 떠남 (나가기·접속 끊김·퇴장). 공간은 이미 바뀌었어도 된다 */
  onLeave(sessionId: string): void {
    this.volunteers.delete(sessionId);
    this.lastAction.delete(sessionId);
    this.lastSearch.delete(sessionId);
    const r = this.round;
    if (r && r.parts.has(sessionId)) this.removeParticipant(r, sessionId);
    this.host.refreshViews();
    this.broadcastState();
  }

  // ───────────── 메시지 ─────────────

  volunteer(sessionId: string): void {
    if (this.phase !== 'lobby') return this.host.reject(sessionId, '지금은 술래를 정할 수 없어요.');
    if (!this.isMember(sessionId)) return;
    if (this.volunteers.has(sessionId)) this.volunteers.delete(sessionId);
    else this.volunteers.add(sessionId);
    this.broadcastState();
  }

  start(sessionId: string, solo: boolean): void {
    if (this.phase !== 'lobby') return this.host.reject(sessionId, '이미 한 판이 진행 중이에요.');
    const members = this.host.members();
    if (!members.some((m) => m.sessionId === sessionId)) return;
    const check = hideStartCheck(members.length, solo);
    if (!check.ok) return this.host.reject(sessionId, check.reason);
    if (!this.cooldown(sessionId)) return;
    const now = this.host.now();
    const humans = members.filter((m) => m.player.hp > 0);
    const ids = humans.map((m) => m.sessionId);
    const seekerId = check.solo ? null : pickHideSeeker(ids, this.volunteers, () => this.host.random());
    const parts = new Map<string, Part>();
    for (const m of humans) {
      parts.set(m.sessionId, {
        sessionId: m.sessionId,
        userId: m.player.userId,
        name: m.player.name,
        role: m.sessionId === seekerId ? 'seeker' : 'hider',
        hidden: false,
        spotId: null,
      });
    }
    const seekerName = seekerId ? parts.get(seekerId)!.name : HIDE_DURI_NAME;
    this.round = {
      no: ++this.roundCounter,
      id: this.host.newId(),
      phase: 'counting',
      phaseAt: now,
      startedAt: now,
      seekAt: null,
      seeker: seekerId,
      seekerName,
      duriSeeker: seekerId === null,
      parts,
      foundCount: 0,
      outcome: null,
    };
    this.phase = 'counting';
    this.volunteers.clear();
    // 술래는 대기 정자에서 세고, 두리가 술래면 두리도 정자에서 센다
    const spot = hideNeutralFor([]);
    if (seekerId) this.host.teleport(seekerId, spot);
    else this.duri.reset(spot);
    this.host.refreshViews();
    this.broadcastState();
    this.sendDuri(true);
    this.host.log(`숨바꼭질 시작: 술래 ${seekerName}, 참가 ${parts.size}명${check.solo ? ' (혼자 놀기)' : ''}`);
  }

  hide(sessionId: string, spotId: string): void {
    const r = this.round;
    const p = r?.parts.get(sessionId);
    if (!r || !p || this.phase !== 'counting' || p.role !== 'hider') return this.host.reject(sessionId, '지금은 숨을 수 없어요.');
    if (p.hidden) return this.host.reject(sessionId, '이미 숨어 있어요. 🙈');
    const spot = getHideSpot(spotId);
    const body = this.body(sessionId);
    if (!spot || !body) return this.host.reject(sessionId, '여기에는 숨을 수 없어요.');
    const c = hideSpotWorld(spot);
    if (Math.hypot(body.x - c.x, body.z - c.z) > HIDE_SPOT_RANGE + HIDE_SPOT_SERVER_SLACK) return this.host.reject(sessionId, '숨을 자리에 조금 더 가까이 가 주세요.');
    if (!this.cooldown(sessionId)) return;
    this.placeHidden(p, spot);
    this.sendState(sessionId);
  }

  unhide(sessionId: string): void {
    const r = this.round;
    const p = r?.parts.get(sessionId);
    if (!r || !p || !p.hidden || !this.active) return this.host.reject(sessionId, '지금은 나올 수 없어요.');
    if (!this.cooldown(sessionId)) return;
    p.hidden = false;
    p.spotId = null;
    // 나온 자리가 곧 "거기 있었다"는 정보라서, 다시 보이게 하기 전에 대기 정자로 옮긴다
    this.host.teleport(sessionId, hideNeutralFor(this.positions(sessionId)));
    if (this.phase === 'seeking') p.role = 'spectator'; // 찾는 중에 나오면 구경꾼 (이번 판은 끝)
    this.host.refreshViews();
    this.broadcastState();
    this.checkEnd();
  }

  search(sessionId: string, spotId: string): void {
    const r = this.round;
    if (!r || this.phase !== 'seeking' || r.seeker !== sessionId) return this.host.reject(sessionId, '지금은 찾을 수 없어요.');
    const now = this.host.now();
    const since = now - (this.lastSearch.get(sessionId) ?? -Infinity);
    if (since < HIDE_SEARCH_COOLDOWN_MS) return; // 연타는 조용히 무시
    const body = this.body(sessionId);
    if (!body) return;
    const spot = isHideSpotId(spotId) ? getHideSpot(spotId) : undefined;
    // 없는 자리 이름도 "여긴 없네"와 똑같이 답한다 (자리가 있는지·누가 있는지 알 수 없게)
    if (spot) {
      const c = hideSpotWorld(spot);
      if (Math.hypot(body.x - c.x, body.z - c.z) > HIDE_SPOT_RANGE + HIDE_SPOT_SERVER_SLACK) return this.host.reject(sessionId, '찾아볼 자리에 조금 더 가까이 가 주세요.');
    }
    this.lastSearch.set(sessionId, now);
    const found = spot ? this.reveal(spot) : 0;
    if (found === 0) this.host.send(sessionId, EVENT.HIDE_MISS, { text: HIDE_MISS_TEXT } satisfies HideMissEvent);
    this.checkEnd();
  }

  // ───────────── 한 틱 ─────────────

  step(dt: number): void {
    if (this.disposed) return;
    this.sync();
    const r = this.round;
    if (!r) {
      this.broadcastLobbyIfChanged(false);
      return;
    }
    const now = this.host.now();
    if (this.active && now - r.startedAt >= this.tm.countMs + this.tm.seekMs + HIDE_ROUND_EXTRA_MS) {
      this.finish('abandoned'); // 어떤 경우에도 판은 끝난다
      return;
    }
    if (this.phase === 'counting' || this.phase === 'seeking') {
      if (this.phase === 'seeking' && r.duriSeeker) {
        const spot = this.duri.step(dt);
        if (spot) this.reveal(spot);
      }
      this.sendDuri(false);
    }
    this.checkEnd();
    const next = nextHidePhase({
      phase: this.phase,
      elapsedMs: now - r.phaseAt,
      hidersLeft: this.hidersLeft(r),
      participants: r.parts.size + (r.duriSeeker ? 1 : 0),
      timings: this.tm,
    });
    if (next === this.phase) return;
    if (this.phase === 'counting' && next === 'seeking') this.beginSeeking(r, now);
    else if (this.phase === 'counting' && next === 'done') this.finish('abandoned');
    else if (this.phase === 'seeking' && next === 'done') this.finish(this.hidersLeft(r) === 0 && r.foundCount > 0 ? 'allFound' : this.hidersLeft(r) === 0 ? 'abandoned' : r.parts.size + (r.duriSeeker ? 1 : 0) <= 1 ? 'abandoned' : 'timeUp');
    else if (this.phase === 'done' && next === 'lobby') this.backToLobby();
  }

  dispose(): void {
    this.disposed = true;
  }

  // ───────────── 단계 바뀜 ─────────────

  private beginSeeking(r: Round, now: number): void {
    // 세는 시간이 끝났는데 못 숨은 사람은 가장 가까운 자리에 자동으로 숨는다
    for (const p of r.parts.values()) {
      if (p.role !== 'hider' || p.hidden) continue;
      const body = this.body(p.sessionId);
      let best: HideSpot = HIDE_SPOTS[0];
      let bestD = Infinity;
      if (body) {
        for (const s of HIDE_SPOTS) {
          const c = hideSpotWorld(s);
          const d = Math.hypot(body.x - c.x, body.z - c.z);
          if (d < bestD) {
            bestD = d;
            best = s;
          }
        }
      }
      this.placeHidden(p, best);
    }
    this.phase = 'seeking';
    r.phase = 'seeking';
    r.phaseAt = now;
    r.seekAt = now;
    this.host.refreshViews();
    this.broadcastState();
    this.sendDuri(true);
  }

  /** 판 끝: 결과를 알리고 보상을 준다 */
  private finish(outcome: HideResultEvent['outcome']): void {
    const r = this.round;
    if (!r || this.phase === 'done') return;
    const now = this.host.now();
    const seekElapsedMs = r.seekAt === null ? 0 : now - r.seekAt;
    r.outcome = outcome;
    r.phase = 'done';
    r.phaseAt = now;
    this.phase = 'done';
    // 끝났으니 모두 서로 보인다 (끝까지 숨은 사람도 드러난다)
    this.host.refreshViews();
    const survivors = [...r.parts.values()].filter((p) => p.role === 'hider').map((p) => p.name);
    const completed = outcome !== 'abandoned';
    const members = this.host.members();
    for (const m of members) {
      const p = r.parts.get(m.sessionId);
      const base = { outcome, seekerName: r.seekerName, survivors, first: false, capped: false, acorns: 0 };
      if (!p) {
        this.host.send(m.sessionId, EVENT.HIDE_RESULT, base satisfies HideResultEvent);
        continue;
      }
      const acorns = hideRewardFor(
        { participated: true, role: p.role, hiddenToEnd: p.role === 'hider', allFound: outcome === 'allFound', seekElapsedMs, completed },
        this.tm,
      );
      void this.grant(r, p, acorns, base);
    }
    this.broadcastState();
    this.host.log(`숨바꼭질 끝: ${outcome}, 술래 ${r.seekerName}`);
  }

  private backToLobby(): void {
    const placed: { x: number; z: number }[] = [];
    for (const m of this.host.members()) {
      const pose = hideNeutralFor(placed);
      placed.push(pose);
      this.host.teleport(m.sessionId, pose);
    }
    this.round = null;
    this.phase = 'lobby';
    this.volunteers.clear();
    this.host.refreshViews();
    this.lobbyKey = '';
    this.broadcastLobbyIfChanged(true);
  }

  // ───────────── 안쪽 ─────────────

  /** 숨은 사람을 그 자리 뒤에 세운다 (그 사람 화면만 움직인다 — 아무에게도 안 보이는 상태) */
  private placeHidden(p: Part, spot: HideSpot): void {
    p.hidden = true;
    p.spotId = spot.id;
    const at = hideSpotHidePoint(spot);
    const c = hideSpotWorld(spot);
    this.host.teleport(p.sessionId, { x: at.x, z: at.z, rotY: Math.atan2(c.x - at.x, c.z - at.z) + Math.PI });
  }

  /** 이 자리에 숨은 사람을 모두 찾는다. 찾은 사람 수 */
  private reveal(spot: HideSpot): number {
    const r = this.round;
    if (!r || this.phase !== 'seeking') return 0;
    const found = [...r.parts.values()].filter((p) => p.role === 'hider' && p.hidden && p.spotId === spot.id);
    if (found.length === 0) return 0;
    for (const p of found) {
      p.role = 'spectator';
      p.hidden = false;
      p.spotId = null;
      r.foundCount += 1;
    }
    this.host.refreshViews();
    const event: HideFoundEvent = { foundSessionIds: found.map((p) => p.sessionId), foundNames: found.map((p) => p.name), seekerName: r.seekerName };
    for (const m of this.host.members()) this.host.send(m.sessionId, EVENT.HIDE_FOUND, event);
    this.broadcastState();
    return found.length;
  }

  private checkEnd(): void {
    const r = this.round;
    if (!r || this.phase !== 'seeking') return;
    if (this.hidersLeft(r) === 0) this.finish(r.foundCount > 0 ? 'allFound' : 'abandoned');
    else if (r.parts.size + (r.duriSeeker ? 1 : 0) <= 1) this.finish('abandoned');
  }

  private hidersLeft(r: Round): number {
    let n = 0;
    for (const p of r.parts.values()) if (p.role === 'hider') n += 1;
    return n;
  }

  /** 판 중 사람이 나갔을 때: 술래가 나가면 새 술래 (발견된 구경꾼 → 숨은 사람 → 두리) */
  private removeParticipant(r: Round, sessionId: string): void {
    const gone = r.parts.get(sessionId);
    r.parts.delete(sessionId);
    if (!gone) return;
    if (this.phase === 'done') return;
    if (r.seeker === sessionId) {
      const next =
        [...r.parts.values()].find((p) => p.role === 'spectator') ?? [...r.parts.values()].find((p) => p.role === 'hider');
      if (next) {
        // 숨어 있던 사람이 술래가 되면 먼저 정자로 옮긴 뒤 다시 보이게 한다
        next.hidden = false;
        next.spotId = null;
        next.role = 'seeker';
        r.seeker = next.sessionId;
        r.seekerName = next.name;
        this.host.teleport(next.sessionId, hideNeutralFor([]));
      } else {
        r.seeker = null;
        r.duriSeeker = true;
        r.seekerName = HIDE_DURI_NAME;
        this.duri.reset(hideNeutralFor([]));
      }
    }
    if (r.parts.size + (r.duriSeeker ? 1 : 0) <= 1 || r.parts.size === 0) this.finish('abandoned');
  }

  /** 숲에서 사라진 참가자 정리 (접속 끊김 등 — onLeave 를 못 받은 경우도 한 곳에서 잡는다) */
  private sync(): void {
    const present = new Set(this.host.members().map((m) => m.sessionId));
    let changed = false;
    for (const id of [...this.volunteers]) if (!present.has(id)) this.volunteers.delete(id);
    const r = this.round;
    if (r) {
      for (const id of [...r.parts.keys()]) {
        if (!present.has(id) && r.parts.has(id)) {
          this.removeParticipant(r, id);
          changed = true;
        }
      }
    }
    if (changed) {
      this.host.refreshViews();
      this.broadcastState();
    }
  }

  private body(sessionId: string): HideBody | undefined {
    return this.host.members().find((m) => m.sessionId === sessionId)?.player;
  }

  private isMember(sessionId: string): boolean {
    return this.host.members().some((m) => m.sessionId === sessionId);
  }

  private positions(except: string): { x: number; z: number }[] {
    return this.host.members().filter((m) => m.sessionId !== except).map((m) => ({ x: m.player.x, z: m.player.z }));
  }

  private cooldown(sessionId: string): boolean {
    const now = this.host.now();
    if (now - (this.lastAction.get(sessionId) ?? -Infinity) < HIDE_ACTION_COOLDOWN_MS) return false;
    this.lastAction.set(sessionId, now);
    return true;
  }

  // ───────────── 알림 ─────────────

  /** 이 사람이 받을 상태 (역할별로 걸러서 — 숨은 사람의 자리·위치는 어디에도 없다) */
  private stateFor(sessionId: string): HideStateEvent {
    const r = this.round;
    const now = this.host.now();
    const members = this.host.members();
    const part = r?.parts.get(sessionId);
    let remainingMs: number | null = null;
    if (r && this.phase === 'counting') remainingMs = Math.max(0, this.tm.countMs - (now - r.phaseAt));
    else if (r && this.phase === 'seeking') remainingMs = Math.max(0, this.tm.seekMs - (now - r.phaseAt));
    else if (r && this.phase === 'done') remainingMs = Math.max(0, this.tm.doneMs - (now - r.phaseAt));
    const listed = this.phase === 'lobby' || this.phase === 'done';
    const participants: HideParticipantInfo[] = listed
      ? members.map((m) => ({ sessionId: m.sessionId, name: m.player.name, volunteer: this.volunteers.has(m.sessionId) }))
      : [];
    const role: HideRole | null = part ? part.role : r && this.active ? 'spectator' : null;
    return {
      phase: this.phase,
      round: r?.no ?? this.roundCounter,
      remainingMs,
      role,
      seekerSessionId: r?.seeker ?? null,
      seekerName: r?.seekerName ?? '',
      duriSeeker: r?.duriSeeker ?? false,
      hiddenLeft: r ? this.hidersLeft(r) : 0,
      hiding: !!part?.hidden,
      participants,
      volunteer: this.volunteers.has(sessionId),
      canStart: this.phase === 'lobby' && members.length >= 2,
      canSolo: this.phase === 'lobby' && members.length === 1,
    };
  }

  private sendState(sessionId: string): void {
    this.host.send(sessionId, EVENT.HIDE_STATE, this.stateFor(sessionId));
  }

  private broadcastState(): void {
    for (const m of this.host.members()) this.sendState(m.sessionId);
  }

  /** 대기 중 사람이 늘거나 줄면 상태를 다시 보낸다 */
  private broadcastLobbyIfChanged(force: boolean): void {
    if (this.phase !== 'lobby') return;
    const key = this.host
      .members()
      .map((m) => m.sessionId)
      .join(',');
    if (!force && key === this.lobbyKey) return;
    this.lobbyKey = key;
    this.broadcastState();
  }

  /** 두리가 술래일 때 두리의 자리 (술래는 공개 정보라 숲 안 모두에게) */
  private sendDuri(force: boolean): void {
    const r = this.round;
    if (!r || !r.duriSeeker) return;
    const now = this.host.now();
    if (!force && now - this.lastDuriSendAt < 100) return;
    this.lastDuriSendAt = now;
    const event: HideDuriEvent = { x: this.duri.x, z: this.duri.z, rotY: this.duri.rotY, moving: this.duri.moving };
    for (const m of this.host.members()) this.host.send(m.sessionId, EVENT.HIDE_DURI, event);
  }

  // ───────────── 보상 ─────────────

  private async grant(r: Round, p: Part, acorns: number, base: HideResultEvent): Promise<void> {
    const send = (extra: Partial<HideResultEvent>) => {
      if (this.disposed) return;
      this.host.send(p.sessionId, EVENT.HIDE_RESULT, { ...base, ...extra } satisfies HideResultEvent);
    };
    if (acorns <= 0 || !this.host.repo) return send({});
    const now = this.host.now();
    const day = dailyKey(now);
    const today = this.rewardedToday.get(p.userId);
    // 오늘 한도를 이미 채운 걸 서버가 알면 DB 를 부르지 않는다 (놀 수는 있다)
    if (today && today.day === day && today.n >= HIDE_REWARD_DAILY_MAX) return send({ capped: true });
    const requestId = hideRewardRequestId(r.id, p.userId);
    for (let attempt = 0; attempt < REWARD_RETRY_MS.length; attempt++) {
      if (REWARD_RETRY_MS[attempt] > 0) await new Promise<void>((resolve) => this.host.later(REWARD_RETRY_MS[attempt], resolve));
      if (this.disposed) return;
      try {
        const res = await this.host.repo.reward(p.userId, requestId, acorns, HIDE_REWARD_DAILY_MAX);
        if (res.ok) {
          if (!res.duplicate) {
            const cur = this.rewardedToday.get(p.userId);
            this.rewardedToday.set(p.userId, { day, n: (cur && cur.day === day ? cur.n : 0) + 1 });
            this.host.sendProgress(p.userId, res.progress);
            return send({ acorns: res.acorns, first: res.first });
          }
          return send({});
        }
        if (res.code === 'full') {
          this.rewardedToday.set(p.userId, { day, n: HIDE_REWARD_DAILY_MAX });
          return send({ capped: true });
        }
        this.host.log(`숨바꼭질 보상 거절(${res.code}): ${p.userId}`);
        return send({});
      } catch (e) {
        console.error('[hideSeek] 보상 저장 실패 (다시 시도):', e);
      }
    }
    send({ failed: true });
  }
}
