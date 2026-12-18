import { describe, expect, it } from 'vitest';
import {
  EVENT,
  VISIT_GAME_COOLDOWN_MS,
  VISIT_GAME_INVITE_MS,
  VISIT_GAME_MAX_ROUNDS,
  VISIT_GAME_REDO_DELAY_MS,
  VISIT_GAME_REWARD,
  VISIT_GAME_REWARD_DAILY_MAX,
  VISIT_GAME_TIMEOUT_MS,
  type PlayerProgress,
  type RpsPick,
  type VisitGameEvent,
  type VisitGameRewardEvent,
  type VisitGameView,
} from '@little-forest/shared';
import type { VisitGameRepo, VisitGameRewardResult } from '../../db/visitGameRepo';
import { VisitGameSystem, requestIdFor, type VisitPair } from './visitGameSystem';

const O = 'owner-user';
const G = 'guest-user';
const PAIR: VisitPair = { ownerUserId: O, guestUserId: G, ownerName: '주인', guestName: '손님' };

interface Sent {
  userId: string;
  type: string;
  payload: unknown;
}

function setup(opts: { reward?: (userId: string, requestId: string) => Promise<VisitGameRewardResult> } = {}) {
  let t = Date.UTC(2027, 0, 10, 3, 0, 0);
  let pair: VisitPair | null = PAIR;
  let rnd = [0.1, 0.9];
  const sent: Sent[] = [];
  const rewards: Array<{ userId: string; requestId: string; acorns: number; cap: number }> = [];
  const progresses: string[] = [];
  const repo = {
    reward: async (userId: string, requestId: string, acorns: number, cap: number) => {
      rewards.push({ userId, requestId, acorns, cap });
      if (opts.reward) return opts.reward(userId, requestId);
      return { ok: true, acorns, progress: { currency: 100 } as unknown as PlayerProgress } satisfies VisitGameRewardResult;
    },
  } as unknown as VisitGameRepo;
  const sys = new VisitGameSystem({
    repo,
    now: () => t,
    random: () => rnd.shift() ?? 0.5,
    pairOf: (u) => (pair && (u === O || u === G) ? pair : null),
    sendToUser: (userId, type, payload) => sent.push({ userId, type, payload }),
    sendProgress: (u) => progresses.push(u),
  });
  const views = (userId: string): VisitGameView[] =>
    sent.filter((s) => s.userId === userId && s.type === EVENT.VISIT_GAME).map((s) => (s.payload as VisitGameEvent).view);
  const last = (userId: string) => views(userId).at(-1)!;
  const rewardEvents = (userId: string) => sent.filter((s) => s.userId === userId && s.type === EVENT.VISIT_GAME_REWARD).map((s) => s.payload as VisitGameRewardEvent);
  return {
    sys,
    sent,
    rewards,
    progresses,
    views,
    last,
    rewardEvents,
    advance: (ms: number) => (t += ms),
    setPair: (p: VisitPair | null) => (pair = p),
    setRandom: (...v: number[]) => (rnd = v),
    flush: () => new Promise((r) => setTimeout(r, 5)),
  };
}

/** 신청 → 수락까지 */
function started(s: ReturnType<typeof setup>, kind: 'rps' | 'dice' = 'rps', inviter = O) {
  s.sys.invite(inviter, kind);
  s.sys.accept(inviter === O ? G : O);
}

describe('신청 · 수락 · 거절', () => {
  it('신청하면 두 사람 모두에게 화면이 가고, 받은 쪽만 수락할 수 있다', () => {
    const s = setup();
    s.sys.invite(G, 'rps');
    expect(s.last(G)).toMatchObject({ phase: 'invited', mine: true, partnerName: '주인' });
    expect(s.last(O)).toMatchObject({ phase: 'invited', mine: false, partnerName: '손님' });
    s.sys.accept(G); // 신청한 본인은 수락 못 한다
    expect(s.last(G).phase).toBe('invited');
    s.sys.accept(O);
    expect(s.last(O)).toMatchObject({ phase: 'play', round: 1, myDone: false, partnerDone: false });
    expect(s.last(G)).toMatchObject({ phase: 'play', round: 1 });
  });

  it('집 안에 둘뿐이 아니면(셋 이상·집 밖) 거절하고 판이 생기지 않는다', () => {
    const s = setup();
    s.setPair(null);
    s.sys.invite(O, 'rps');
    expect(s.last(O)).toMatchObject({ phase: 'ended' });
    expect(s.views(G)).toHaveLength(0);
    expect(s.sys.size).toBe(0);
  });

  it('모르는 놀이 종류는 무시한다', () => {
    const s = setup();
    s.sys.invite(O, 'poker');
    s.sys.invite(O, undefined);
    expect(s.sent).toHaveLength(0);
    expect(s.sys.size).toBe(0);
  });

  it('판이 이미 있으면 거절한다 (원래 판은 그대로)', () => {
    const s = setup();
    s.sys.invite(O, 'rps');
    s.advance(1500);
    s.sys.invite(G, 'dice');
    expect(s.last(G)).toMatchObject({ phase: 'ended', message: expect.stringContaining('이미') });
    expect(s.sys.size).toBe(1);
    expect(s.last(O)).toMatchObject({ phase: 'invited', kind: 'rps' });
  });

  it('너무 빨리 다시 신청하면 거절한다', () => {
    const s = setup();
    s.sys.invite(O, 'rps');
    s.sys.decline(G);
    s.sys.invite(O, 'rps');
    expect(s.last(O)).toMatchObject({ phase: 'ended' });
    expect(s.sys.size).toBe(0);
  });

  it('거절하면 조용히 끝난다 (보상 없음)', async () => {
    const s = setup();
    s.sys.invite(O, 'rps');
    s.sys.decline(G);
    expect(s.last(O)).toMatchObject({ phase: 'ended', reason: 'declined' });
    expect(s.last(G)).toMatchObject({ phase: 'ended', reason: 'declined' });
    expect(s.sys.size).toBe(0);
    await s.flush();
    expect(s.rewards).toHaveLength(0);
  });

  it('신청한 사람이 스스로 거절할 수는 없다 (취소는 leave)', () => {
    const s = setup();
    s.sys.invite(O, 'rps');
    s.sys.decline(O);
    expect(s.sys.size).toBe(1);
    s.sys.leave(O);
    expect(s.sys.size).toBe(0);
  });

  it('신청은 시간이 지나면 사라진다', () => {
    const s = setup();
    s.sys.invite(O, 'rps');
    s.advance(VISIT_GAME_INVITE_MS - 1);
    s.sys.tick();
    expect(s.sys.size).toBe(1);
    s.advance(2);
    s.sys.tick();
    expect(s.sys.size).toBe(0);
    expect(s.last(G)).toMatchObject({ phase: 'ended', reason: 'expired' });
  });
});

describe('가위바위보', () => {
  it('먼저 낸 선택은 공개 전에 상대가 받는 어떤 메시지에도 없다 ("골랐다"는 사실만)', () => {
    const s = setup();
    started(s);
    s.sys.pick(O, 'rock' satisfies RpsPick);
    expect(s.last(O)).toMatchObject({ phase: 'play', myDone: true, partnerDone: false });
    expect(s.last(G)).toMatchObject({ phase: 'play', myDone: false, partnerDone: true });
    const toGuest = JSON.stringify(s.sent.filter((x) => x.userId === G));
    expect(toGuest).not.toMatch(/rock|paper|scissors/);
    // 같이 보낸 메시지(주인 쪽)도 자기 선택을 돌려보내지 않는다 (클라는 자기가 고른 것을 직접 안다)
    expect(JSON.stringify(s.sent.filter((x) => x.userId === O))).not.toMatch(/rock|paper|scissors/);
  });

  it('둘 다 고르면 같이 공개되고 결과가 서로 맞는다 (이김/짐)', async () => {
    const s = setup();
    started(s);
    s.sys.pick(O, 'rock');
    s.sys.pick(G, 'scissors');
    expect(s.last(O)).toMatchObject({ phase: 'result', mine: 'rock', theirs: 'scissors', outcome: 'win', final: true });
    expect(s.last(G)).toMatchObject({ phase: 'result', mine: 'scissors', theirs: 'rock', outcome: 'lose', final: true });
    expect(s.sys.size).toBe(0);
    await s.flush();
  });

  it('한 번 고른 것은 바꿀 수 없다', () => {
    const s = setup();
    started(s);
    s.sys.pick(O, 'rock');
    s.sys.pick(O, 'paper');
    s.sys.pick(G, 'rock');
    expect(s.last(O)).toMatchObject({ mine: 'rock', outcome: 'draw' });
  });

  it('이상한 값·판이 없을 때·주사위 판에서의 선택은 무시한다', () => {
    const s = setup();
    s.sys.pick(O, 'rock'); // 판 없음
    started(s);
    for (const bad of ['stone', '', 7, null, undefined, { a: 1 }]) s.sys.pick(O, bad);
    expect(s.last(O)).toMatchObject({ phase: 'play', myDone: false });
    const d = setup();
    started(d, 'dice');
    d.sys.pick(O, 'rock');
    expect(d.last(O)).toMatchObject({ phase: 'play', myDone: false });
  });

  it('비기면 결과를 보여 준 뒤 다시 시작하고, 끝까지 비기면(3번) 비긴 채로 끝나고 보상은 나간다', async () => {
    const s = setup();
    started(s);
    for (let round = 1; round <= VISIT_GAME_MAX_ROUNDS; round++) {
      expect(s.last(O)).toMatchObject({ phase: 'play', round, myDone: false });
      s.sys.pick(O, 'paper');
      s.sys.pick(G, 'paper');
      const final = round === VISIT_GAME_MAX_ROUNDS;
      expect(s.last(O)).toMatchObject({ phase: 'result', outcome: 'draw', final });
      if (!final) {
        s.sys.pick(O, 'rock'); // 결과를 보여 주는 동안의 선택은 무시
        s.advance(VISIT_GAME_REDO_DELAY_MS - 1);
        s.sys.tick();
        expect(s.last(O).phase).toBe('result');
        s.advance(2);
        s.sys.tick();
      }
    }
    await s.flush();
    expect(s.sys.size).toBe(0);
    expect(s.rewards.map((r) => r.userId).sort()).toEqual([G, O].sort());
  });
});

describe('주사위', () => {
  it('양쪽이 굴리기를 누르면 서버가 굴려 같이 공개한다 (클라가 눈을 보내도 읽지 않는다)', async () => {
    const s = setup();
    started(s, 'dice');
    s.setRandom(0.0, 0.99);
    s.sys.roll(O);
    expect(s.last(G)).toMatchObject({ phase: 'play', partnerDone: true });
    expect(JSON.stringify(s.sent.filter((x) => x.userId === G))).not.toMatch(/"phase":"result"|"theirs"/);
    s.sys.pick(G, 'rock'); // 주사위 판에서 선택 메시지는 의미 없다
    s.sys.roll(G);
    expect(s.last(O)).toMatchObject({ phase: 'result', mine: 1, theirs: 6, outcome: 'lose', final: true });
    expect(s.last(G)).toMatchObject({ phase: 'result', mine: 6, theirs: 1, outcome: 'win' });
    await s.flush();
  });

  it('같은 눈이면 비김 → 다시 굴린다', () => {
    const s = setup();
    started(s, 'dice');
    s.setRandom(0.5, 0.5);
    s.sys.roll(O);
    s.sys.roll(G);
    expect(s.last(O)).toMatchObject({ phase: 'result', outcome: 'draw', final: false });
    s.advance(VISIT_GAME_REDO_DELAY_MS + 1);
    s.sys.tick();
    expect(s.last(O)).toMatchObject({ phase: 'play', round: 2, myDone: false });
  });

  it('두 번 눌러도 한 번만 센다', () => {
    const s = setup();
    started(s, 'dice');
    s.sys.roll(O);
    s.sys.roll(O);
    expect(s.last(O)).toMatchObject({ phase: 'play', myDone: true, partnerDone: false });
  });
});

describe('끝나는 경우 (아무 일 없이, 보상 없음)', () => {
  it('선택 시간이 지나면 끝난다', async () => {
    const s = setup();
    started(s);
    s.sys.pick(O, 'rock');
    s.advance(VISIT_GAME_TIMEOUT_MS + 1);
    s.sys.tick();
    expect(s.last(O)).toMatchObject({ phase: 'ended', reason: 'timeout' });
    expect(s.last(G)).toMatchObject({ phase: 'ended', reason: 'timeout' });
    expect(s.sys.size).toBe(0);
    await s.flush();
    expect(s.rewards).toHaveLength(0);
  });

  it('한쪽이 나가거나 셋 이상이 되어 둘뿐이 아니게 되면 끝난다', async () => {
    const s = setup();
    started(s);
    s.sys.pick(O, 'rock');
    s.setPair(null);
    s.sys.revalidate();
    expect(s.last(O)).toMatchObject({ phase: 'ended', reason: 'left' });
    expect(s.last(G)).toMatchObject({ phase: 'ended', reason: 'left' });
    expect(s.sys.size).toBe(0);
    // 끝난 판에 늦게 온 선택은 아무 일도 없다
    s.sys.pick(G, 'paper');
    await s.flush();
    expect(s.rewards).toHaveLength(0);
  });

  it('다른 사람이 짝이 되어도(손님이 바뀜) 예전 판은 끝난다', () => {
    const s = setup();
    started(s);
    s.setPair({ ...PAIR, guestUserId: 'someone-else', guestName: '다른 친구' });
    s.sys.tick();
    expect(s.sys.size).toBe(0);
  });

  it('그만하기: 누른 사람은 "그만뒀어요", 상대는 "떠났어요" 로 끝난다', () => {
    const s = setup();
    started(s);
    s.sys.leave(G);
    expect(s.last(G)).toMatchObject({ phase: 'ended', reason: 'cancelled' });
    expect(s.last(O)).toMatchObject({ phase: 'ended', reason: 'left' });
    s.sys.leave(G); // 두 번 눌러도 안전
  });
});

describe('보상', () => {
  it('끝까지 한 판이면 둘 다 소액을 한 번씩 받고, 요청 id 는 판 id + 사용자로 정해진다', async () => {
    const s = setup();
    started(s);
    s.sys.pick(O, 'rock');
    s.sys.pick(G, 'scissors');
    await s.flush();
    expect(s.rewards).toHaveLength(2);
    for (const r of s.rewards) {
      expect(r.acorns).toBe(VISIT_GAME_REWARD);
      expect(r.cap).toBe(VISIT_GAME_REWARD_DAILY_MAX);
      expect(r.requestId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    }
    expect(new Set(s.rewards.map((r) => r.requestId)).size).toBe(2);
    expect(s.progresses.sort()).toEqual([G, O].sort());
    expect(s.rewardEvents(O)[0]).toMatchObject({ ok: true, acorns: VISIT_GAME_REWARD });
    expect(requestIdFor('a', 'u')).toBe(requestIdFor('a', 'u'));
    expect(requestIdFor('a', 'u')).not.toBe(requestIdFor('b', 'u'));
    expect(requestIdFor('a', 'u')).not.toBe(requestIdFor('a', 'v'));
  });

  it('같은 상대와 쿨다운 안에 끝난 판은 놀 수는 있고 보상은 없다 (DB 도 안 부른다). 쿨다운이 지나면 다시 받는다', async () => {
    const s = setup();
    const play = async () => {
      s.advance(1500);
      started(s);
      s.sys.pick(O, 'rock');
      s.sys.pick(G, 'scissors');
      await s.flush();
    };
    await play();
    expect(s.rewards).toHaveLength(2);
    await play(); // 1.5초 뒤 — 쿨다운 안
    expect(s.rewards).toHaveLength(2);
    expect(s.last(O)).toMatchObject({ phase: 'result', final: true, noReward: 'cooldown' });
    s.advance(VISIT_GAME_COOLDOWN_MS + 100);
    await play();
    expect(s.rewards).toHaveLength(4);
    expect(s.last(O)).toMatchObject({ noReward: null });
  });

  it('하루 보상 판 수를 채운 사람은 보상만 없다 (DB 호출 없음, 놀이는 계속). 날짜가 바뀌면 다시 받는다', async () => {
    const s = setup();
    for (let i = 0; i < VISIT_GAME_REWARD_DAILY_MAX; i++) {
      s.advance(VISIT_GAME_COOLDOWN_MS + 1500);
      started(s);
      s.sys.pick(O, 'rock');
      s.sys.pick(G, 'scissors');
      await s.flush();
    }
    const done = s.rewards.length;
    expect(done).toBe(VISIT_GAME_REWARD_DAILY_MAX * 2);
    s.advance(VISIT_GAME_COOLDOWN_MS + 1500);
    started(s);
    s.sys.pick(O, 'rock');
    s.sys.pick(G, 'scissors');
    await s.flush();
    expect(s.rewards).toHaveLength(done);
    expect(s.last(O)).toMatchObject({ phase: 'result', final: true, noReward: 'daily_full' });
    // 하루가 지나면 새로 시작
    s.advance(24 * 60 * 60 * 1000);
    started(s);
    s.sys.pick(O, 'rock');
    s.sys.pick(G, 'scissors');
    await s.flush();
    expect(s.rewards).toHaveLength(done + 2);
  });

  it('DB 가 한도가 찼다고 하면 놀이는 그대로 끝나고 안내만 간다 (이후 판도 DB 를 부르지 않는다)', async () => {
    const s = setup({ reward: async (u) => (u === G ? { ok: false, code: 'full' } : { ok: true, acorns: 3, progress: {} as PlayerProgress }) });
    started(s);
    s.sys.pick(O, 'rock');
    s.sys.pick(G, 'scissors');
    await s.flush();
    expect(s.rewardEvents(G)[0]).toMatchObject({ ok: false, code: 'full' });
    expect(s.progresses).toEqual([O]);
    s.advance(VISIT_GAME_COOLDOWN_MS + 1500);
    started(s);
    s.sys.pick(O, 'rock');
    s.sys.pick(G, 'scissors');
    await s.flush();
    expect(s.rewards.filter((r) => r.userId === G)).toHaveLength(1);
    expect(s.last(G)).toMatchObject({ noReward: 'daily_full' });
  });

  it('DB 가 잠깐 실패해도 같은 요청 id 로 다시 시도해 한 번만 받는다', async () => {
    let calls = 0;
    const s = setup({
      reward: async () => {
        calls++;
        if (calls === 1) throw new Error('잠깐 끊김');
        return { ok: true, acorns: 3, progress: {} as PlayerProgress };
      },
    });
    started(s);
    s.sys.pick(O, 'rock');
    s.sys.pick(G, 'scissors');
    await new Promise((r) => setTimeout(r, 700));
    const ownerCalls = s.rewards.filter((r) => r.userId === O);
    expect(ownerCalls.length).toBeGreaterThanOrEqual(1);
    const ids = new Set(s.rewards.filter((r) => r.userId === O).map((r) => r.requestId));
    expect(ids.size).toBe(1);
  });

  it('"같은 요청이 이미 처리됨" 이면 두 번째 안내·진행은 보내지 않는다', async () => {
    const s = setup({ reward: async () => ({ ok: true, acorns: 0, progress: {} as PlayerProgress, duplicate: true }) });
    started(s);
    s.sys.pick(O, 'rock');
    s.sys.pick(G, 'scissors');
    await s.flush();
    expect(s.progresses).toHaveLength(0);
    expect(s.rewardEvents(O)).toHaveLength(0);
  });
});
