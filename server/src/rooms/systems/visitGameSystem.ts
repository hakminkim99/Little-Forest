/**
 * 업데이트 21-C: 친구 방문 활동 — 가위바위보 · 주사위 (서버 권한).
 *
 * - 판은 서버 메모리에만 있다 (집 주인 userId 하나에 판 하나). DB 는 판이 끝까지 진행된 뒤 보상을 줄 때만 부른다.
 * - 신청 조건: 주인의 개인 집 안에 주인과 손님이 "정확히 둘" (host.pairOf). 가까이 있을 필요는 없다 (집 안 위치는 비공개).
 * - 가위바위보는 고른 값을 서버 메모리(Game.picks)에만 둔다. 상대에게는 "골랐는지" 참/거짓만 보내고,
 *   둘 다 모였을 때 한 번에 같이 공개한다. 클라가 보낸 결과·주사위 눈은 읽지 않는다 (눈은 서버가 굴린다).
 * - 한쪽이 집을 나가거나 끊기거나 셋 이상이 되거나 시간이 지나면 아무 일 없이 끝난다 (보상·벌칙 없음).
 * - 보상: 둘 다 소액 🌰. 같은 상대와의 쿨다운 안에 끝난 판·하루 한도를 채운 사람은 놀기만 하고 보상은 없다 (그때 DB 도 안 부른다).
 *   요청 id 는 판 id + 사용자로 만들어 재시도해도 한 번만 처리된다. 도토리는 DB(lf_visit_game_reward)만 바꾼다.
 */
import { createHash, randomBytes } from 'node:crypto';
import {
  EVENT,
  VISIT_GAME_COOLDOWN_MS,
  VISIT_GAME_END_MESSAGES,
  VISIT_GAME_INVITE_MS,
  VISIT_GAME_MAX_ROUNDS,
  VISIT_GAME_REDO_DELAY_MS,
  VISIT_GAME_REWARD,
  VISIT_GAME_REWARD_DAILY_MAX,
  VISIT_GAME_TIMEOUT_MS,
  dailyKey,
  diceOutcome,
  flipOutcome,
  isRpsPick,
  isVisitGameKind,
  rollDie,
  rpsOutcome,
  type PlayerProgress,
  type RpsPick,
  type VisitGameEndReason,
  type VisitGameEvent,
  type VisitGameKind,
  type VisitGameRewardEvent,
  type VisitGameView,
  type VisitOutcome,
} from '@little-forest/shared';
import type { VisitGameRepo } from '../../db/visitGameRepo';

/** 지금 이 집에 있는 두 사람 (서버가 등록한 방문·집 안 위치가 모두 맞을 때만) */
export interface VisitPair {
  ownerUserId: string;
  guestUserId: string;
  ownerName: string;
  guestName: string;
}

export interface VisitGameHost {
  repo: VisitGameRepo;
  now(): number;
  random(): number;
  /** 이 사용자가 놀이를 할 수 있는 자리(자기 집이거나 놀러 간 집 안에 주인·손님이 정확히 둘)에 있으면 그 둘, 아니면 null */
  pairOf(userId: string): VisitPair | null;
  /** 그 사용자의 모든 창에 */
  sendToUser(userId: string, type: string, payload: unknown): void;
  sendProgress(userId: string, progress: PlayerProgress): void;
}

/** 같은 사람의 신청 사이 최소 간격 */
export const VISIT_GAME_INVITE_COOLDOWN_MS = 1_000;
/** 보상 저장을 다시 시도하는 횟수와 간격 (요청 id 가 같아 두 번 지급되지 않는다) */
const REWARD_TRIES = 3;
const REWARD_RETRY_MS = 400;

const ERRORS: Record<string, string> = {
  no_pair: '집 안에 친구와 둘만 있을 때 같이 놀 수 있어요.',
  busy: '이미 놀이를 하고 있어요.',
  too_fast: '잠시만요, 조금 있다가 다시 해 주세요.',
};

interface Game {
  id: string;
  ownerUserId: string;
  guestUserId: string;
  ownerName: string;
  guestName: string;
  kind: VisitGameKind;
  /** 신청한 사람 */
  inviter: string;
  phase: 'invited' | 'play' | 'result';
  /** 이 단계의 마감 (서버 시계) */
  expiresAt: number;
  round: number;
  /** 가위바위보 선택 — 서버 메모리에만. 어떤 메시지·상태에도 공개 전에는 나가지 않는다 */
  picks: Map<string, RpsPick>;
  /** 주사위를 굴리겠다고 한 사람 */
  rolled: Set<string>;
  /** 비겨서 다음 번을 시작할 시각 (phase 'result' 일 때) */
  nextRoundAt: number;
}

export class VisitGameSystem {
  /** 집 주인 userId → 판 */
  private games = new Map<string, Game>();
  private lastInviteAt = new Map<string, number>();
  /** 둘(정렬해 붙인 키) → 마지막으로 판이 끝난 시각 */
  private lastDoneAt = new Map<string, number>();
  /** 사용자 → 오늘(한국 날짜) 보상을 받았거나 받는 중인 판 수 */
  private rewardedToday = new Map<string, { day: string; n: number }>();

  constructor(private host: VisitGameHost) {}

  // ───────────── 조회 ─────────────

  private gameOf(userId: string): Game | undefined {
    for (const g of this.games.values()) if (g.ownerUserId === userId || g.guestUserId === userId) return g;
    return undefined;
  }

  get size(): number {
    return this.games.size;
  }

  private nameFor(g: Game, userId: string): string {
    return userId === g.ownerUserId ? g.guestName : g.ownerName;
  }

  private partnerOf(g: Game, userId: string): string {
    return userId === g.ownerUserId ? g.guestUserId : g.ownerUserId;
  }

  // ───────────── 보내기 ─────────────

  private send(userId: string, view: VisitGameView): void {
    this.host.sendToUser(userId, EVENT.VISIT_GAME, { view, serverNow: this.host.now() } satisfies VisitGameEvent);
  }

  private sendEnded(userId: string, reason: VisitGameEndReason, message?: string): void {
    this.send(userId, { phase: 'ended', reason, message: message ?? VISIT_GAME_END_MESSAGES[reason] });
  }

  /** 그 사람 입장의 신청·진행 화면 (공개 전의 상대 선택은 담지 않는다) */
  private viewFor(g: Game, userId: string): VisitGameView {
    if (g.phase === 'invited') {
      return { phase: 'invited', kind: g.kind, partnerName: this.nameFor(g, userId), mine: g.inviter === userId, expiresAt: g.expiresAt };
    }
    const partner = this.partnerOf(g, userId);
    const done = (u: string) => (g.kind === 'rps' ? g.picks.has(u) : g.rolled.has(u));
    return {
      phase: 'play',
      kind: g.kind,
      partnerName: this.nameFor(g, userId),
      round: g.round,
      maxRounds: VISIT_GAME_MAX_ROUNDS,
      myDone: done(userId),
      partnerDone: done(partner),
      expiresAt: g.expiresAt,
    };
  }

  private sendBoth(g: Game): void {
    this.send(g.ownerUserId, this.viewFor(g, g.ownerUserId));
    this.send(g.guestUserId, this.viewFor(g, g.guestUserId));
  }

  private end(g: Game, reason: VisitGameEndReason, selfReason?: { userId: string; reason: VisitGameEndReason }): void {
    this.games.delete(g.ownerUserId);
    for (const u of [g.ownerUserId, g.guestUserId]) {
      if (selfReason && selfReason.userId === u) this.sendEnded(u, selfReason.reason);
      else this.sendEnded(u, reason);
    }
  }

  // ───────────── 신청 · 수락 · 거절 · 그만두기 ─────────────

  invite(userId: string, kind: unknown): void {
    if (!isVisitGameKind(kind)) return;
    const now = this.host.now();
    const last = this.lastInviteAt.get(userId) ?? 0;
    if (now - last < VISIT_GAME_INVITE_COOLDOWN_MS) return this.sendEnded(userId, 'cancelled', ERRORS.too_fast);
    this.lastInviteAt.set(userId, now);
    const pair = this.host.pairOf(userId);
    if (!pair) return this.sendEnded(userId, 'cancelled', ERRORS.no_pair);
    if (this.games.has(pair.ownerUserId)) return this.sendEnded(userId, 'cancelled', ERRORS.busy);
    const g: Game = {
      id: randomBytes(12).toString('base64url'),
      ownerUserId: pair.ownerUserId,
      guestUserId: pair.guestUserId,
      ownerName: pair.ownerName,
      guestName: pair.guestName,
      kind,
      inviter: userId,
      phase: 'invited',
      expiresAt: now + VISIT_GAME_INVITE_MS,
      round: 0,
      picks: new Map(),
      rolled: new Set(),
      nextRoundAt: 0,
    };
    this.games.set(pair.ownerUserId, g);
    this.sendBoth(g);
  }

  accept(userId: string): void {
    const g = this.gameOf(userId);
    // 신청한 사람 본인은 수락할 수 없다 (자기 신청을 스스로 받는 일이 없게)
    if (!g || g.phase !== 'invited' || g.inviter === userId) return;
    g.phase = 'play';
    g.round = 1;
    g.expiresAt = this.host.now() + VISIT_GAME_TIMEOUT_MS;
    this.sendBoth(g);
  }

  decline(userId: string): void {
    const g = this.gameOf(userId);
    if (!g || g.phase !== 'invited' || g.inviter === userId) return;
    this.end(g, 'declined');
  }

  /** 놀이 그만두기 · 보낸 신청 취소 (판이 끝난 뒤 창을 닫는 것은 서버가 모른다 — 판이 없으면 아무 일 없음) */
  leave(userId: string): void {
    const g = this.gameOf(userId);
    if (!g) return;
    this.end(g, 'left', { userId, reason: 'cancelled' });
  }

  // ───────────── 고르기 · 굴리기 ─────────────

  pick(userId: string, pick: unknown): void {
    const g = this.gameOf(userId);
    if (!g || g.phase !== 'play' || g.kind !== 'rps' || !isRpsPick(pick)) return;
    if (g.picks.has(userId)) return; // 한 번 고른 것은 바꿀 수 없다
    g.picks.set(userId, pick);
    if (g.picks.size < 2) return this.sendBoth(g); // "골랐다" 는 사실만 알린다 (값은 아님)
    this.resolve(g);
  }

  roll(userId: string): void {
    const g = this.gameOf(userId);
    if (!g || g.phase !== 'play' || g.kind !== 'dice') return;
    if (g.rolled.has(userId)) return;
    g.rolled.add(userId);
    if (g.rolled.size < 2) return this.sendBoth(g);
    this.resolve(g);
  }

  // ───────────── 판정 ─────────────

  private resolve(g: Game): void {
    const now = this.host.now();
    let ownerValue: string | number;
    let guestValue: string | number;
    let ownerOutcome: VisitOutcome;
    if (g.kind === 'rps') {
      const a = g.picks.get(g.ownerUserId)!;
      const b = g.picks.get(g.guestUserId)!;
      ownerValue = a;
      guestValue = b;
      ownerOutcome = rpsOutcome(a, b);
    } else {
      // 눈은 서버가 굴린다 (클라가 보낸 값은 없다)
      const a = rollDie(this.host.random());
      const b = rollDie(this.host.random());
      ownerValue = a;
      guestValue = b;
      ownerOutcome = diceOutcome(a, b);
    }
    const final = ownerOutcome !== 'draw' || g.round >= VISIT_GAME_MAX_ROUNDS;
    const noReward = final ? this.noRewardReasons(g, now) : { owner: null, guest: null };
    const base = { phase: 'result' as const, kind: g.kind, round: g.round, maxRounds: VISIT_GAME_MAX_ROUNDS, final };
    this.send(g.ownerUserId, { ...base, partnerName: g.guestName, mine: ownerValue, theirs: guestValue, outcome: ownerOutcome, noReward: noReward.owner });
    this.send(g.guestUserId, { ...base, partnerName: g.ownerName, mine: guestValue, theirs: ownerValue, outcome: flipOutcome(ownerOutcome), noReward: noReward.guest });
    if (!final) {
      // 비겼다: 결과를 잠깐 보여 준 뒤 같은 놀이를 다시 (tick 이 다음 번을 시작한다)
      g.phase = 'result';
      g.picks.clear();
      g.rolled.clear();
      g.nextRoundAt = now + VISIT_GAME_REDO_DELAY_MS;
      g.expiresAt = g.nextRoundAt;
      return;
    }
    // 끝까지 진행된 판: 판을 지우고 보상 (둘 다)
    this.games.delete(g.ownerUserId);
    this.lastDoneAt.set(pairKey(g.ownerUserId, g.guestUserId), now);
    if (!noReward.owner) this.grant(g, g.ownerUserId);
    if (!noReward.guest) this.grant(g, g.guestUserId);
  }

  /** 보상을 못 받는 이유 (서버 메모리에서 알 수 있는 것). 없으면 null = 보상을 시도한다 */
  private noRewardReasons(g: Game, now: number): { owner: 'cooldown' | 'daily_full' | null; guest: 'cooldown' | 'daily_full' | null } {
    const last = this.lastDoneAt.get(pairKey(g.ownerUserId, g.guestUserId));
    const cooling = last !== undefined && now - last < VISIT_GAME_COOLDOWN_MS;
    const one = (u: string): 'cooldown' | 'daily_full' | null => (cooling ? 'cooldown' : this.rewardedCount(u, now) >= VISIT_GAME_REWARD_DAILY_MAX ? 'daily_full' : null);
    return { owner: one(g.ownerUserId), guest: one(g.guestUserId) };
  }

  private rewardedCount(userId: string, now: number): number {
    const day = dailyKey(now);
    const e = this.rewardedToday.get(userId);
    return e && e.day === day ? e.n : 0;
  }

  private bump(userId: string, now: number, delta: number): void {
    const day = dailyKey(now);
    const e = this.rewardedToday.get(userId);
    if (!e || e.day !== day) this.rewardedToday.set(userId, { day, n: Math.max(0, delta) });
    else e.n = Math.max(0, e.n + delta);
  }

  /** 보상 한 번 (DB). 먼저 메모리 횟수를 올려 두어 같은 사람의 판이 겹쳐도 한도를 넘기지 않는다 */
  private grant(g: Game, userId: string): void {
    const now = this.host.now();
    this.bump(userId, now, 1);
    const requestId = requestIdFor(g.id, userId);
    void (async () => {
      for (let i = 0; i < REWARD_TRIES; i++) {
        try {
          const r = await this.host.repo.reward(userId, requestId, VISIT_GAME_REWARD, VISIT_GAME_REWARD_DAILY_MAX);
          if (r.ok) {
            if (r.duplicate) return;
            this.host.sendProgress(userId, r.progress);
            this.sendReward(userId, { ok: true, acorns: r.acorns, message: `함께 놀아서 🌰 ${r.acorns}개를 받았어요!` });
            return;
          }
          if (r.code === 'full') {
            // DB 가 아는 한도가 더 앞서 있었다 (서버가 다시 켜졌거나 다른 방에서 받음) — 메모리도 맞춘다
            this.rewardedToday.set(userId, { day: dailyKey(this.host.now()), n: VISIT_GAME_REWARD_DAILY_MAX });
            this.sendReward(userId, { ok: false, code: 'full', message: '오늘 놀이 보상은 다 받았어요. 놀이는 마음껏 해요!' });
            return;
          }
          this.bump(userId, this.host.now(), -1);
          this.sendReward(userId, { ok: false, code: r.code, message: '이번에는 보상을 받지 못했어요.' });
          return;
        } catch (e) {
          if (i === REWARD_TRIES - 1) {
            console.error('[visitGame] 보상 저장 실패:', e);
            this.bump(userId, this.host.now(), -1);
            return;
          }
          await new Promise((res) => setTimeout(res, REWARD_RETRY_MS));
        }
      }
    })();
  }

  private sendReward(userId: string, payload: VisitGameRewardEvent): void {
    this.host.sendToUser(userId, EVENT.VISIT_GAME_REWARD, payload);
  }

  // ───────────── 시간 · 자리 확인 ─────────────

  /** 둘이 여전히 그 집 안에 둘뿐인가 (한쪽이 나가거나 끊기거나 셋 이상이 되면 판이 끝난다). 방에서 1초마다·집 드나들 때마다 부른다 */
  revalidate(): void {
    for (const g of [...this.games.values()]) {
      const pair = this.host.pairOf(g.ownerUserId);
      if (!pair || pair.ownerUserId !== g.ownerUserId || pair.guestUserId !== g.guestUserId) this.end(g, 'left');
    }
  }

  /** 1초마다: 자리 확인 + 신청 만료 + 선택 시간 초과 + 비김 다음 번 시작 */
  tick(): void {
    this.revalidate();
    const now = this.host.now();
    for (const g of [...this.games.values()]) {
      if (g.phase === 'invited' && now >= g.expiresAt) this.end(g, 'expired');
      else if (g.phase === 'play' && now >= g.expiresAt) this.end(g, 'timeout');
      else if (g.phase === 'result' && now >= g.nextRoundAt) {
        g.phase = 'play';
        g.round += 1;
        g.expiresAt = now + VISIT_GAME_TIMEOUT_MS;
        this.sendBoth(g);
      }
    }
    // 오래된 기록 정리
    for (const [k, t] of this.lastDoneAt) if (now - t > VISIT_GAME_COOLDOWN_MS * 6) this.lastDoneAt.delete(k);
    for (const [k, t] of this.lastInviteAt) if (now - t > 60_000) this.lastInviteAt.delete(k);
  }

  dispose(): void {
    this.games.clear();
    this.lastInviteAt.clear();
    this.lastDoneAt.clear();
    this.rewardedToday.clear();
  }
}

function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

/** 판 id + 사용자 → 같은 판은 언제나 같은 요청 id (uuid 모양). 재시도해도 DB 가 한 번만 처리한다 */
export function requestIdFor(gameId: string, userId: string): string {
  const h = createHash('sha256').update(`visit-game:${gameId}:${userId}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
