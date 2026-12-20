/**
 * 업데이트 17 — 모험의 숲 보스 "숲지기 고목왕" (MonsterSystem·CombatSystem). 시계·난수를 주입해 실제 시간을 기다리지 않는다.
 */
import { describe, expect, it } from 'vitest';
import { MapSchema } from '@colyseus/schema';
import type { Client } from '@colyseus/core';
import {
  ADVENTURE_SPACE,
  BOSS_ALREADY_MESSAGE,
  BOSS_ID,
  BOSS_RULES,
  BOSS_SPAWN,
  EVENT,
  MONSTERS,
  bossDayKey,
  nextBossAt,
  BOSSES,
  CAVE_SPACE,
  CAVE_TITLE_MESSAGE,
  bossRewardFor,
  type MonsterKind,
  type Reward,
  type Vec2,
} from '@little-forest/shared';
import { MonsterState, PlayerState } from '../schema/VillageState';
import { MonsterSystem, type MonsterPrey } from './monsterSystem';
import { CombatSystem } from './combatSystem';
import type { MonsterRepo } from '../../db/monsterRepo';

const DT = 1 / 30;
/** KST 2026-12-15 12:00 */
const NOON = Date.UTC(2026, 11, 15, 3, 0, 0);

function setup(opts: { already?: Set<string> } = {}) {
  const clock = { t: NOON };
  const map = new MapSchema<MonsterState>();
  const monsters = new MonsterSystem(map, () => 0.5);
  monsters.init(clock.t);
  const players = new Map<string, PlayerState>();
  const sent: { to: string; type: string; payload: any }[] = [];
  const bossGrants: { userId: string; day: string; kind: MonsterKind; reward: Reward; together: boolean; title?: string | null }[] = [];
  const titled: string[] = [];
  const slams: { phase: 'start' | 'hit'; x: number; z: number }[] = [];
  const repo = {
    grantReward: async () => ({ ok: true as const, newEntries: [], progress: { currency: 0, inventory: [] } as never }),
    grantBossReward: async (userId: string, _v: string, day: string, kind: MonsterKind, reward: Reward, together: boolean, _e?: string, title?: string | null) => {
      if (opts.already?.has(userId)) return { ok: true as const, already: true, newEntries: [], progress: { currency: 0, inventory: [] } as never };
      bossGrants.push({ userId, day, kind, reward, together, title });
      // 업데이트 23-C: 처음 받는 칭호면 DB 가 title 을 돌려준다
      return { ok: true as const, newEntries: [], progress: { currency: 0, inventory: [] } as never, ...(title ? { title } : {}) };
    },
  } as unknown as MonsterRepo;
  const combat = new CombatSystem({
    villageId: 'v',
    repo,
    monsters,
    now: () => clock.t,
    random: () => 0.5,
    players: () => players.entries(),
    sendToSpace: (space, type, payload) => {
      for (const [id, p] of players) if (p.space === space) sent.push({ to: id, type, payload });
    },
    sendToSession: (to, type, payload) => sent.push({ to, type, payload }),
    sendToUser: (userId, type, payload) => sent.push({ to: `user:${userId}`, type, payload }),
    sendProgress: () => undefined,
    revive: () => undefined,
    fainted: () => undefined,
    setTimeout: () => undefined,
    titleGranted: (userId) => titled.push(userId),
  });
  monsters.onAttack = (m, s) => combat.monsterAttack(m, s);
  monsters.onSlamStart = (m, x, z) => {
    slams.push({ phase: 'start', x, z });
    combat.bossSlamStart(m, x, z);
  };
  monsters.onSlamHit = (m, x, z) => {
    slams.push({ phase: 'hit', x, z });
    combat.bossSlam(m, x, z);
  };
  const add = (id: string, x: number, z: number) => {
    const p = new PlayerState({
      userId: `u-${id}`,
      name: id,
      species: 'rabbit',
      colorId: 'snow',
      x,
      z,
      rotY: 0,
      moving: false,
      emote: '',
      lastInputSeq: 0,
      connected: true,
      action: '',
      jumpSeq: 0,
      space: ADVENTURE_SPACE,
    });
    combat.initPlayer(p);
    players.set(id, p);
    return p;
  };
  // 업데이트 23-C: 수정 비
  const rains: { phase: 'start' | 'hit'; count: number }[] = [];
  monsters.onRainStart = (m, circles, windup) => {
    rains.push({ phase: 'start', count: circles.length });
    combat.bossRainStart(m, circles, windup);
  };
  monsters.onRainHit = (m, circles) => {
    rains.push({ phase: 'hit', count: circles.length });
    combat.bossRain(m, circles);
  };
  const prey = (): MonsterPrey[] => [...players].filter(([, p]) => p.hp > 0).map(([id, p]) => ({ id, x: p.x, z: p.z, space: p.space }));
  const run = (seconds: number, who: () => readonly MonsterPrey[] = prey) => {
    const n = Math.round(seconds / DT);
    for (let i = 0; i < n; i++) {
      clock.t += DT * 1000;
      monsters.step(DT, clock.t, who());
    }
  };
  const boss = () => map.get(BOSS_ID)!;
  return { clock, map, monsters, combat, players, sent, bossGrants, slams, rains, titled, add, run, boss };
}

const near = (d: number): Vec2 => ({ x: BOSS_SPAWN.x, z: BOSS_SPAWN.z + d });

describe('보스 숲지기 고목왕 (업데이트 17)', () => {
  it('처음부터 공터에 가득 찬 체력으로 깨어 있다', () => {
    const { boss, monsters } = setup();
    expect(boss()).toMatchObject({ kind: 'elderoak', x: BOSS_SPAWN.x, z: BOSS_SPAWN.z, hp: 1500, maxHp: 1500, state: 'idle' });
    expect(monsters.bossAlive()).toBe(true);
  });

  it('다가가면 쫓아오고, 싸우는 중 가끔 땅 쿵: 빨간 원(시작) → windup 뒤 쿵, 원 안의 사람만 다친다', () => {
    const t = setup();
    const a = near(1.8);
    const inRing = t.add('a', a.x, a.z);
    const far = t.add('b', BOSS_SPAWN.x + 6, BOSS_SPAWN.z); // AGGRO 안이지만 쿵 범위 밖
    // 둘 다 가만히 서 있다 (보스가 다가온다)
    // 근처 다른 몬스터가 끼어들어도 쓰러지지 않게 체력을 넉넉히
    inRing.maxHp = inRing.hp = 2000;
    t.run(BOSS_RULES.slam.firstDelayMs / 1000 + 0.5);
    expect(t.slams.filter((s) => s.phase === 'start').length).toBe(1);
    expect(t.sent.some((m) => m.type === EVENT.BOSS_SLAM && m.payload.radius === BOSS_RULES.slam.radius)).toBe(true);
    const start = t.slams[0];
    t.run(BOSS_RULES.slam.windupMs / 1000 + 0.2);
    const hit = t.slams.find((s) => s.phase === 'hit')!;
    expect(hit).toBeTruthy();
    // 준비하는 동안 움직이지 않는다
    expect(hit.x).toBeCloseTo(start.x, 5);
    const hurts = t.sent.filter((m) => m.type === EVENT.PLAYER_HURT && m.payload.monsterId === BOSS_ID);
    const slamHurt = hurts.filter((m) => m.payload.damage === BOSS_RULES.slam.damage);
    expect(slamHurt.some((m) => m.payload.sessionId === 'a')).toBe(true);
    expect(slamHurt.some((m) => m.payload.sessionId === 'b')).toBe(false);
    expect(inRing.hp).toBeLessThan(inRing.maxHp);
    void far;
  });

  it('여럿이 때려도 움찔(hurt)로 꼼짝 못 하지 않는다', () => {
    const { monsters, boss, clock } = setup();
    monsters.hit(BOSS_ID, 10, 'a', clock.t);
    expect(boss().state).not.toBe('hurt');
    expect(boss().hp).toBe(1490);
  });

  it('잡히면 다음 날 0시(KST)까지 잠들어 있다가 가득 찬 체력으로 다시 나타난다', () => {
    const t = setup();
    expect(t.monsters.hit(BOSS_ID, 99_999, 'a', t.clock.t)).toEqual({ killed: true, kind: 'elderoak' });
    expect(t.boss().state).toBe('dead');
    expect(t.monsters.bossAlive()).toBe(false);
    const someone = [{ id: 'x', x: 0, z: -110 }];
    // 오후 11시 59분까지 (11시간 59분) — 시계만 옮기고 한 번 생각
    t.clock.t = nextBossAt(NOON) - 1000;
    t.run(0.2, () => someone);
    expect(t.boss().state).toBe('dead');
    t.clock.t = nextBossAt(NOON) + 10;
    t.run(0.2, () => someone);
    expect(t.boss().state).not.toBe('dead');
    expect(t.boss().hp).toBe(MONSTERS.elderoak.hp);
  });

  it('서버가 다시 켜진 날 이미 잡혔으면(markBossDefeated) 그날은 나오지 않는다', () => {
    const t = setup();
    t.monsters.markBossDefeated(t.clock.t);
    expect(t.boss().state).toBe('dead');
    expect(t.monsters.targets().find((m) => m.id === BOSS_ID)?.hp).toBe(0);
    t.clock.t = nextBossAt(NOON) + 10;
    t.run(0.2, () => [{ id: 'x', x: 0, z: -110 }]);
    expect(t.boss().state).not.toBe('dead');
  });

  it('잡으면 때린 사람 모두에게 보스 보상 (둘 이상이면 함께 보너스), 날짜는 한국 날짜', async () => {
    const t = setup();
    t.add('a', 0, 0);
    t.add('b', 0, 0);
    // CombatSystem 의 때린 사람 목록은 use() 로 채워진다 → 위치를 보스 앞으로
    for (const id of ['a', 'b']) {
      const p = t.players.get(id)!;
      p.x = BOSS_SPAWN.x;
      p.z = BOSS_SPAWN.z + 2;
      p.rotY = Math.PI;
    }
    const client = (id: string) => ({ sessionId: id, send: () => undefined }) as unknown as Client;
    t.combat.use(client('b'), t.players.get('b')!, 'attack');
    t.monsters.hit(BOSS_ID, t.boss().hp - 1, 'a', t.clock.t);
    t.clock.t += 1000;
    t.combat.use(client('a'), t.players.get('a')!, 'attack');
    await t.combat.settled();
    expect(t.boss().state).toBe('dead');
    expect(t.bossGrants.map((g) => g.userId).sort()).toEqual(['u-a', 'u-b']);
    for (const g of t.bossGrants) {
      expect(g).toMatchObject({ kind: 'elderoak', day: bossDayKey(NOON), together: true });
      expect(g.reward.currency).toBe(250);
    }
    const rewards = t.sent.filter((m) => m.type === EVENT.MONSTER_REWARD);
    expect(rewards).toHaveLength(2);
    expect(rewards[0].payload.message).toContain('함께 보너스');
    expect(rewards[0].payload.acorns).toBe(250);
  });

  it('혼자 잡으면 보너스 없이, 오늘 이미 받은 사람은 안내만', async () => {
    const t = setup({ already: new Set(['u-a']) });
    const a = t.add('a', BOSS_SPAWN.x, BOSS_SPAWN.z + 2);
    a.rotY = Math.PI;
    t.monsters.hit(BOSS_ID, 1499, 'a', t.clock.t);
    t.combat.use({ sessionId: 'a', send: () => undefined } as unknown as Client, a, 'attack');
    await t.combat.settled();
    expect(t.boss().state).toBe('dead');
    expect(t.bossGrants).toHaveLength(0);
    expect(t.sent.find((m) => m.type === EVENT.BOSS_NOTICE)?.payload.message).toBe(BOSS_ALREADY_MESSAGE);

    const s = setup();
    const b = s.add('b', BOSS_SPAWN.x, BOSS_SPAWN.z + 2);
    b.rotY = Math.PI;
    s.monsters.hit(BOSS_ID, 1499, 'b', s.clock.t);
    s.combat.use({ sessionId: 'b', send: () => undefined } as unknown as Client, b, 'attack');
    await s.combat.settled();
    expect(s.bossGrants).toHaveLength(1);
    expect(s.bossGrants[0].together).toBe(false);
    expect(s.bossGrants[0].reward.currency).toBe(150);
  });
});

describe('업데이트 23-C: 수정 골렘왕 (동굴 보스)', () => {
  const KING = BOSSES.crystalking;
  const inCave = (t: ReturnType<typeof setup>, id: string, dx: number, dz: number) => {
    const p = t.add(id, KING.spawn.x + dx, KING.spawn.z + dz);
    p.space = CAVE_SPACE;
    p.maxHp = p.hp = 5000;
    return p;
  };

  it('동굴 사람만 동굴 몬스터를 깨우고, 숲 몬스터는 그대로 (공간마다 따로 생각한다)', () => {
    const t = setup();
    inCave(t, 'a', 0, 2.5);
    const forest = [...t.map.values()].filter((m) => !m.id.startsWith('cave-') && m.id !== KING.id).map((m) => `${m.x},${m.z}`);
    t.run(3);
    expect(t.map.get(KING.id)!.state).not.toBe('idle');
    expect([...t.map.values()].filter((m) => !m.id.startsWith('cave-') && m.id !== KING.id).map((m) => `${m.x},${m.z}`)).toEqual(forest);
    expect(t.boss().state).toBe('idle');
  });

  it('땅 울림과 수정 비를 번갈아 쓴다: 수정 비는 원 여러 개 → windup 뒤 원 안 사람만 다친다', () => {
    const t = setup();
    const a = inCave(t, 'a', 0, 2.5);
    const far = inCave(t, 'far', 12, 0); // 보스 방 밖 (돌아가는 거리 밖 — 수정 비 원이 생기지 않는다)
    const rules = KING.rules;
    t.run(rules.slam.firstDelayMs / 1000 + rules.slam.windupMs / 1000 + 0.5);
    expect(t.slams.filter((s) => s.phase === 'hit')).toHaveLength(1);
    expect(t.rains).toHaveLength(0);
    t.run(rules.slam.everyMs / 1000 + 0.3);
    expect(t.rains.filter((r) => r.phase === 'start')).toHaveLength(1);
    expect(t.rains[0]!.count).toBe(rules.rain!.count);
    const warn = t.sent.find((m) => m.type === EVENT.BOSS_SLAM && m.payload.circles);
    expect(warn?.payload.circles).toHaveLength(rules.rain!.count);
    expect(warn?.payload.windupMs).toBe(rules.rain!.windupMs);
    // 숲 사람에게는 가지 않는다 (동굴 사람에게만)
    expect(t.sent.filter((m) => m.type === EVENT.BOSS_SLAM).every((m) => t.players.get(m.to)?.space === CAVE_SPACE)).toBe(true);
    // 준비하는 동안 원 안에 그대로 서 있는 사람(a)을 원 하나가 덮는다
    const circles = warn!.payload.circles as { x: number; z: number; radius: number }[];
    expect(circles.some((c) => Math.hypot(a.x - c.x, a.z - c.z) <= c.radius)).toBe(true);
    const hpBefore = a.hp;
    t.run(rules.rain!.windupMs / 1000 + 0.2);
    expect(t.rains.filter((r) => r.phase === 'hit')).toHaveLength(1);
    // (같은 알림이 동굴 사람 모두에게 가므로 a 가 받은 것만 센다)
    const rainHurts = t.sent.filter((m) => m.to === 'a' && m.type === EVENT.PLAYER_HURT && m.payload.monsterId === KING.id && m.payload.damage === rules.rain!.damage);
    expect(rainHurts.filter((m) => m.payload.sessionId === 'a')).toHaveLength(1);
    expect(rainHurts.some((m) => m.payload.sessionId === 'far')).toBe(false);
    expect(a.hp).toBeLessThan(hpBefore);
    // 그다음은 다시 땅 울림
    t.run(rules.slam.everyMs / 1000 + rules.slam.windupMs / 1000 + 0.3);
    expect(t.slams.filter((s) => s.phase === 'hit')).toHaveLength(2);
    void far;
  });

  it('골렘왕이 잡혀도 고목왕은 깨어 있다 (보스마다 따로)', () => {
    const t = setup();
    t.monsters.markBossDefeated(t.clock.t, 'crystalking');
    expect(t.monsters.bossAlive('crystalking')).toBe(false);
    expect(t.monsters.bossAlive()).toBe(true);
    expect(t.map.get(KING.id)!.state).toBe('dead');
  });

  it('잡으면 골렘왕 보상(칭호 id 포함)을 저장하고, 처음 칭호면 안내 + 이름표 새로고침', async () => {
    const t = setup();
    const a = inCave(t, 'a', 0, 1.6);
    const b = inCave(t, 'b', 0, -1.6);
    const conn = (id: string) => ({ sessionId: id, send: (type: string, payload: unknown) => t.sent.push({ to: id, type, payload }) }) as unknown as Client;
    t.map.get(KING.id)!.hp = 1000;
    b.rotY = 0;
    t.combat.use(conn('b'), b, 'attack');
    t.map.get(KING.id)!.hp = 1;
    a.rotY = Math.PI;
    t.combat.use(conn('a'), a, 'attack');
    await t.combat.settled();
    expect(t.bossGrants).toHaveLength(2);
    const grant = t.bossGrants[0]!;
    expect(grant).toMatchObject({ kind: 'crystalking', together: true, title: 'cave_conqueror', day: bossDayKey(t.clock.t) });
    expect(grant.reward).toEqual(bossRewardFor('crystalking', true, () => 0.5));
    const notices = t.sent.filter((m) => m.type === EVENT.BOSS_NOTICE).map((m) => m.payload.message);
    expect(notices).toContain(CAVE_TITLE_MESSAGE);
    expect(t.titled.sort()).toEqual(['u-a', 'u-b']);
    const rewardMsg = t.sent.find((m) => m.type === EVENT.MONSTER_REWARD)!.payload;
    expect(rewardMsg).toMatchObject({ kind: 'crystalking', acorns: 400 });
  });
});
