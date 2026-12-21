/**
 * 업데이트 8-3B — 전투 (공격·기술·데미지·기절·회복·보상). 시계·난수를 주입해 실제 시간을 기다리지 않는다.
 */
import { describe, expect, it } from 'vitest';
import { MapSchema } from '@colyseus/schema';
import type { Client } from '@colyseus/core';
import {
  ADVENTURE_SPACE,
  EVENT,
  FAINT,
  MONSTERS,
  MONSTER_SPAWNS,
  MP_SHORT_MESSAGE,
  WHIRL,
  type CombatHitEvent,
  type MonsterKind,
  type Reward,
} from '@little-forest/shared';
import { MonsterState, PlayerState } from '../schema/VillageState';
import { MonsterSystem } from './monsterSystem';
import { CombatSystem } from './combatSystem';
import type { MonsterRepo } from '../../db/monsterRepo';

const jelly = MONSTER_SPAWNS.find((s) => s.kind === 'jelly')!;

function setup(opts: { failOnce?: boolean; attackMultiplier?: (sessionId: string) => number } = {}) {
  const clock = { t: 1_000_000 };
  const map = new MapSchema<MonsterState>();
  const monsters = new MonsterSystem(map, () => 0.5);
  monsters.init(clock.t);
  const players = new Map<string, PlayerState>();
  const sent: { to: string; type: string; payload: any }[] = [];
  const granted: { userId: string; kind: MonsterKind; reward: Reward; eventId: string }[] = [];
  const timers: (() => void)[] = [];
  let failures = opts.failOnce ? 1 : 0;
  const repo = {
    grantReward: async (userId: string, _v: string, kind: MonsterKind, reward: Reward, eventId: string) => {
      if (failures-- > 0) throw new Error('db down');
      granted.push({ userId, kind, reward, eventId });
      return { ok: true as const, newEntries: [], progress: { currency: 0, inventory: [] } as never };
    },
  } as unknown as MonsterRepo;
  const revived: string[] = [];
  const combat = new CombatSystem({
    villageId: 'v',
    ...(opts.attackMultiplier ? { attackMultiplier: opts.attackMultiplier } : {}),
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
    revive: (sessionId, player) => {
      revived.push(sessionId);
      player.space = '';
      player.x = 0;
      player.z = 8;
    },
    fainted: () => undefined,
    setTimeout: (fn) => timers.push(fn),
  });
  monsters.onAttack = (m, s) => combat.monsterAttack(m, s);
  const add = (id: string, x: number, z: number, rotY = 0, space = ADVENTURE_SPACE) => {
    const p = new PlayerState({
      userId: `u-${id}`,
      name: id,
      species: 'rabbit',
      colorId: 'snow',
      x,
      z,
      rotY,
      moving: false,
      emote: '',
      lastInputSeq: 0,
      connected: true,
      action: '',
      jumpSeq: 0,
      space,
    });
    combat.initPlayer(p);
    players.set(id, p);
    const client = { sessionId: id, send: (type: string, payload: unknown) => sent.push({ to: id, type, payload }) } as unknown as Client;
    return { p, client };
  };
  return { clock, map, monsters, players, sent, granted, timers, revived, combat, add };
}

const hits = (sent: { type: string; payload: any }[]) => sent.filter((s) => s.type === EVENT.COMBAT_HIT).map((s) => s.payload as CombatHitEvent);
const rejects = (sent: { to: string; type: string; payload: any }[], to: string) =>
  sent.filter((s) => s.to === to && s.type === EVENT.REJECTED).map((s) => s.payload.reason as string);

// 말랑이 바로 앞(-z 쪽 1 거리)에 서서 +z(말랑이 쪽)를 본다
const facing = (x: number, z: number) => [x, z - 1, 0] as const;

describe('CombatSystem (업데이트 8-3B)', () => {
  it('들어오면 HP 100 · MP 40 으로 가득 찬다', () => {
    const { add } = setup();
    const { p } = add('a', 0, 0);
    expect({ hp: p.hp, maxHp: p.maxHp, mp: p.mp, maxMp: p.maxMp }).toEqual({ hp: 100, maxHp: 100, mp: 40, maxMp: 40 });
  });

  it('모험의 숲 밖·기절 중·앉은 채로는 공격이 거절되고 몬스터는 그대로', () => {
    const { add, combat, map, sent } = setup();
    const v = add('v', 0, 0, 0, '');
    combat.use(v.client, v.p, 'attack');
    expect(rejects(sent, 'v')[0]).toContain('모험의 숲');
    const a = add('a', ...facing(jelly.x, jelly.z));
    a.p.hp = 0;
    combat.use(a.client, a.p, 'attack');
    a.p.hp = 50;
    a.p.furnitureAction = 'sit';
    combat.use(a.client, a.p, 'attack');
    expect(rejects(sent, 'a')).toHaveLength(2);
    expect(map.get(jelly.id)!.hp).toBe(MONSTERS.jelly.hp);
    expect(hits(sent)).toHaveLength(0);
  });

  it('기본 공격은 앞의 몬스터를 맞히고(같은 공간 모두에게 알림), 쿨다운 600ms 안에는 다시 안 된다', () => {
    const { add, combat, map, sent, clock } = setup();
    const a = add('a', ...facing(jelly.x, jelly.z));
    const b = add('b', jelly.x + 5, jelly.z + 5);
    add('v', 0, 0, 0, '');
    combat.use(a.client, a.p, 'attack');
    expect(map.get(jelly.id)!.hp).toBe(MONSTERS.jelly.hp - 2);
    const h = hits(sent);
    expect(h).toHaveLength(2); // a·b 에게만 (마을 사람 v 에게는 안 감)
    expect(sent.filter((s) => s.type === EVENT.COMBAT_HIT).map((s) => s.to).sort()).toEqual(['a', 'b']);
    expect(h[0]).toEqual({ attacker: 'a', move: 'attack', targets: [{ monsterId: jelly.id, damage: 2, killed: false }] });
    clock.t += 300;
    combat.use(a.client, a.p, 'attack');
    expect(map.get(jelly.id)!.hp).toBe(MONSTERS.jelly.hp - 2);
    clock.t += 300;
    combat.use(a.client, a.p, 'attack');
    expect(map.get(jelly.id)!.hp).toBe(MONSTERS.jelly.hp - 4);
    void b;
  });

  it('빗나가도(앞에 아무도 없음) 휘두른 사실은 알린다', () => {
    const { add, combat, sent } = setup();
    const a = add('a', jelly.x, jelly.z - 6, Math.PI);
    combat.use(a.client, a.p, 'attack');
    expect(hits(sent)).toEqual([{ attacker: 'a', move: 'attack', targets: [] }]);
  });

  it('회오리 베기는 MP 10 을 쓰고 공격력 × 1.8, 쿨다운 3초 · MP 가 모자라면 레몬 안내', () => {
    const { add, combat, map, sent, clock } = setup();
    const a = add('a', jelly.x + 1, jelly.z, 0);
    combat.use(a.client, a.p, 'whirl');
    expect(a.p.mp).toBe(40 - WHIRL.mpCost);
    expect(map.get(jelly.id)!.hp).toBe(MONSTERS.jelly.hp - 4);
    clock.t += 1000;
    combat.use(a.client, a.p, 'whirl');
    expect(a.p.mp).toBe(30);
    expect(rejects(sent, 'a')[0]).toContain('기다려');
    clock.t += 2000;
    a.p.mp = 9;
    combat.use(a.client, a.p, 'whirl');
    expect(rejects(sent, 'a').at(-1)).toBe(MP_SHORT_MESSAGE);
    expect(a.p.mp).toBe(9);
    expect(map.get(jelly.id)!.hp).toBe(MONSTERS.jelly.hp - 4);
  });

  it('잡으면 때린 사람 모두에게 각자 한 번씩 보상 (사건 id 는 사람마다 다르다)', async () => {
    const { add, combat, map, granted, sent, clock } = setup();
    const a = add('a', ...facing(jelly.x, jelly.z));
    const b = add('b', jelly.x, jelly.z + 1, Math.PI);
    combat.use(b.client, b.p, 'attack');
    map.get(jelly.id)!.hp = 2;
    clock.t += 1000;
    combat.use(a.client, a.p, 'attack');
    expect(map.get(jelly.id)!.state).toBe('dead');
    expect(hits(sent).at(-1)!.targets[0]).toMatchObject({ killed: true });
    await combat.settled();
    expect(granted.map((g) => g.userId).sort()).toEqual(['u-a', 'u-b']);
    expect(new Set(granted.map((g) => g.eventId)).size).toBe(2);
    expect(granted[0].reward.items[0]).toEqual({ itemId: 'silver_coin', quantity: 1 });
    const rewards = sent.filter((s) => s.type === EVENT.MONSTER_REWARD);
    expect(rewards.map((r) => r.to).sort()).toEqual(['user:u-a', 'user:u-b']);
    expect(rewards[0].payload.message).toBe('퐁! 말랑이가 사라졌어요. 🪙 +1');
    // 사라진 몬스터는 더 맞지 않고 보상도 더 없다
    clock.t += 1000;
    combat.use(a.client, a.p, 'attack');
    await combat.settled();
    expect(granted).toHaveLength(2);
  });

  it('보상 저장이 실패하면 같은 사건 id 로 한 번 다시 한다', async () => {
    const { add, combat, map, granted, timers } = setup({ failOnce: true });
    const a = add('a', ...facing(jelly.x, jelly.z));
    map.get(jelly.id)!.hp = 1;
    combat.use(a.client, a.p, 'attack');
    await combat.settled();
    expect(granted).toHaveLength(0);
    expect(timers).toHaveLength(1);
    timers[0]();
    await combat.settled();
    expect(granted).toHaveLength(1);
  });

  it('몬스터가 때리면 공격력만큼 HP 가 줄고, 0 이면 기절 → 3초 뒤 분수 옆에서 HP·MP 50% (가방은 그대로)', () => {
    const { add, combat, monsters, sent, clock, revived } = setup();
    const a = add('a', jelly.x + 1, jelly.z);
    combat.monsterAttack(jelly.id, 'a');
    expect(a.p.hp).toBe(100 - MONSTERS.jelly.attack);
    expect(sent.find((s) => s.type === EVENT.PLAYER_HURT)!.payload).toEqual({ sessionId: 'a', monsterId: jelly.id, damage: 3, hp: 97 });
    a.p.hp = 2;
    a.p.mp = 4;
    combat.monsterAttack(jelly.id, 'a');
    expect(a.p.hp).toBe(0);
    expect(combat.isFainted('a')).toBe(true);
    expect(sent.find((s) => s.type === EVENT.FAINT)!.payload).toMatchObject({ phase: 'faint', reviveInMs: FAINT.reviveDelayMs });
    // 기절하면 몬스터는 더 때리지 않고 공격도 못 한다
    combat.monsterAttack(jelly.id, 'a');
    expect(sent.filter((s) => s.type === EVENT.PLAYER_HURT)).toHaveLength(2);
    clock.t += FAINT.reviveDelayMs - 10;
    combat.step();
    expect(revived).toEqual([]);
    clock.t += 20;
    combat.step();
    expect(revived).toEqual(['a']);
    expect(a.p.space).toBe('');
    expect({ hp: a.p.hp, mp: a.p.mp }).toEqual({ hp: 50, mp: 20 });
    expect(sent.filter((s) => s.type === EVENT.FAINT).at(-1)!.payload).toMatchObject({ phase: 'revive', message: expect.stringContaining('분수 옆') });
    void monsters;
  });

  it('마을(집·광산 포함)에서는 3초마다 3% 씩 차고, 모험의 숲에서는 차지 않는다', () => {
    const { add, combat, clock } = setup();
    const v = add('v', 0, 0, 0, '');
    const m = add('m', 0, 0, 0, 'mine');
    const f = add('f', jelly.x, jelly.z);
    for (const x of [v, m, f]) {
      x.p.hp = 50;
      x.p.mp = 10;
    }
    combat.step();
    expect([v.p.hp, v.p.mp, m.p.hp, f.p.hp, f.p.mp]).toEqual([53, 11, 53, 50, 10]);
    clock.t += 1000;
    combat.step();
    expect(v.p.hp).toBe(53);
    clock.t += 2000;
    combat.step();
    expect(v.p.hp).toBe(56);
    v.p.hp = 99;
    clock.t += 3000;
    combat.step();
    expect(v.p.hp).toBe(100);
    expect(f.p.hp).toBe(50);
  });
});

describe('장비가 전투에 반영된다 (업데이트 8-3C)', () => {
  it('칼 등급만큼 공격력이 세진다 (구리 칼 9)', () => {
    const { add, combat, map } = setup();
    const a = add('a', ...facing(jelly.x, jelly.z));
    combat.applyEquipment(a.p, 2, 0);
    combat.use(a.client, a.p, 'attack');
    expect(map.get(jelly.id)!.hp).toBe(MONSTERS.jelly.hp - 9);
  });

  it('업데이트 23-D: 다이아 칼 강화 수치만큼 데미지가 오르고, 다이아 칼이 아니면 수치는 0', () => {
    const { add, combat, sent } = setup();
    const a = add('a', ...facing(jelly.x, jelly.z));
    combat.applyEquipment(a.p, 5, 0, 7);
    expect(a.p.weaponPlus).toBe(7);
    combat.use(a.client, a.p, 'attack');
    const hit = sent.find((s) => s.type === EVENT.COMBAT_HIT)?.payload as { targets: { damage: number }[] } | undefined;
    expect(hit?.targets[0].damage).toBe(28 + 14);
    combat.applyEquipment(a.p, 4, 0, 7);
    expect(a.p.weaponPlus).toBe(0);
  });

  it('갑옷 방어력만큼 받는 데미지가 줄고(최소 1), 최대 HP 가 늘어난다', () => {
    const { add, combat } = setup();
    const a = add('a', ...facing(jelly.x, jelly.z));
    combat.applyEquipment(a.p, 0, 3); // 철 갑옷: +70 / 방어 4
    expect(a.p.maxHp).toBe(170);
    expect(a.p.hp).toBe(170); // 가득 찬 상태에서 늘어난 만큼 더해진다
    combat.monsterAttack(jelly.id, 'a'); // 말랑이 공격력 3 - 4 → 최소 1
    expect(a.p.hp).toBe(169);
    const b = add('b', ...facing(jelly.x, jelly.z));
    combat.monsterAttack(jelly.id, 'b'); // 갑옷 없음 → 3
    expect(b.p.hp).toBe(97);
  });

  it('장비를 가진 채 들어오면 처음부터 최대 HP 가 장비만큼', () => {
    const { combat } = setup();
    const p = new PlayerState({ userId: 'u', name: 'x', species: 'rabbit', colorId: 'snow', x: 0, z: 0, rotY: 0, moving: false, emote: '', lastInputSeq: 0, connected: true, action: '', jumpSeq: 0, space: '' });
    p.weaponTier = 1;
    p.armorTier = 5;
    combat.initPlayer(p);
    expect({ hp: p.hp, maxHp: p.maxHp }).toEqual({ hp: 250, maxHp: 250 });
  });

  it('기절 중에 장비가 바뀌어도 HP 는 0 그대로', () => {
    const { add, combat } = setup();
    const a = add('a', 0, 0);
    a.p.hp = 0;
    combat.applyEquipment(a.p, 0, 1);
    expect(a.p.hp).toBe(0);
    expect(a.p.maxHp).toBe(120);
  });
});

describe('CombatSystem — 업데이트 20-B 숫돌 배율', () => {
  it('공격 배율은 그 사람의 데미지에만 곱해진다 (다른 사람·MP·쿨다운은 그대로)', () => {
    const { add, combat, sent, clock } = setup({ attackMultiplier: (id) => (id === 'a' ? 1.15 : 1) });
    const a = add('a', ...facing(jelly.x, jelly.z));
    const b = add('b', ...facing(jelly.x, jelly.z));
    combat.use(a.client, a.p, 'attack');
    clock.t += 700;
    combat.use(b.client, b.p, 'attack');
    const [ha, hb] = hits(sent);
    // random() = 0.5 → 변동 ×1.0 이라 데미지 = attack × 배율 (반올림)
    expect(hb.targets[0].damage).toBe(Math.round(hb.targets[0].damage));
    expect(ha.targets[0].damage).toBe(Math.round(hb.targets[0].damage * 1.15));
    expect(a.p.mp).toBe(40);
  });

  it('배율이 없으면(숫돌 안 씀) 예전과 똑같다', () => {
    const plain = setup();
    const withMult = setup({ attackMultiplier: () => 1 });
    const x = plain.add('a', ...facing(jelly.x, jelly.z));
    const y = withMult.add('a', ...facing(jelly.x, jelly.z));
    plain.combat.use(x.client, x.p, 'attack');
    withMult.combat.use(y.client, y.p, 'attack');
    expect(hits(withMult.sent)[0].targets[0].damage).toBe(hits(plain.sent)[0].targets[0].damage);
  });
});
