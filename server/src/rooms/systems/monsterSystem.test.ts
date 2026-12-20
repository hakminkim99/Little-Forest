/**
 * 업데이트 8-3A — 모험의 숲 몬스터 AI. 시계(now)·난수를 주입해서 실제 시간을 기다리지 않고 시험한다.
 */
import { describe, expect, it } from 'vitest';
import { MapSchema } from '@colyseus/schema';
import {
  ADVENTURE,
  MONSTERS,
  MONSTER_ATTACK_COOLDOWN_MS,
  MONSTER_ATTACK_RANGE,
  MONSTER_AGGRO_RANGE,
  MONSTER_LEASH_RANGE,
  MONSTER_MAX,
  MONSTER_SPAWNS,
  CAVE_MONSTER_SPAWNS,
  circleOverlapsCollider,
  type Vec2,
} from '@little-forest/shared';
import { MonsterState } from '../schema/VillageState';
import { MonsterSystem } from './monsterSystem';

const DT = 1 / 30;

function setup(random = () => 0.5) {
  const map = new MapSchema<MonsterState>();
  const sys = new MonsterSystem(map, random);
  const clock = { t: 1_000_000 };
  sys.init(clock.t);
  /** seconds 초 동안 서버 틱을 돌린다. players 는 매 틱 다시 읽는다 */
  const run = (seconds: number, players: () => readonly Vec2[]) => {
    const n = Math.round(seconds / DT);
    for (let i = 0; i < n; i++) {
      clock.t += DT * 1000;
      sys.step(DT, clock.t, players());
    }
  };
  return { map, sys, clock, run };
}

const jellySpawn = MONSTER_SPAWNS.find((s) => s.kind === 'jelly')!;
const pos = (m: MonsterState) => ({ x: m.x, z: m.z });
const dist = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.z - b.z);

describe('MonsterSystem (업데이트 8-3A)', () => {
  it('처음에 자리마다 몬스터가 최대 수만큼, 가득 찬 체력으로 있다', () => {
    const { map } = setup();
    // 업데이트 17: + 보스 하나 (bossSystem.test.ts) · 업데이트 23-C: + 수정 동굴 14 + 골렘왕
    expect(map.size).toBe(MONSTER_MAX + 1 + CAVE_MONSTER_SPAWNS.length + 1);
    for (const s of MONSTER_SPAWNS) {
      const m = map.get(s.id)!;
      expect(m).toMatchObject({ kind: s.kind, x: s.x, z: s.z, hp: MONSTERS[s.kind].hp, maxHp: MONSTERS[s.kind].hp, state: 'idle', seq: 0 });
    }
  });

  it('모험의 숲에 아무도 없으면 멈춰 있고, 누군가 들어오면 다시 움직인다', () => {
    const { map, sys, run } = setup(() => 0.9);
    const before = [...map.values()].map(pos);
    run(20, () => []);
    expect(sys.active).toBe(false);
    expect([...map.values()].map(pos)).toEqual(before);
    // 멀리 떨어진 출구 쪽에 한 명 → 어슬렁거리기 시작
    run(20, () => [{ x: ADVENTURE.spawn.x, z: ADVENTURE.spawn.z }]);
    expect(sys.active).toBe(true);
    expect([...map.values()].some((m, i) => dist(pos(m), before[i]) > 0.1)).toBe(true);
  });

  it('어슬렁거려도 자리 둘레를 벗어나지 않고 나무를 뚫지 않는다', () => {
    const { map, run } = setup(() => Math.random());
    const far = { x: ADVENTURE.spawn.x, z: ADVENTURE.spawn.z };
    for (let i = 0; i < 6; i++) {
      run(10, () => [far]);
      for (const s of MONSTER_SPAWNS) {
        const m = map.get(s.id)!;
        expect(dist(pos(m), s)).toBeLessThan(5);
        expect(ADVENTURE.colliders.some((c) => circleOverlapsCollider(m.x, m.z, MONSTERS[s.kind].radius - 0.05, c)), s.id).toBe(false);
      }
    }
  });

  it('AGGRO 안에 플레이어가 오면 쫓아가고, 공격 거리에서 공격 몸짓(seq)을 쿨다운마다 한다', () => {
    const { map, run } = setup();
    const m = map.get(jellySpawn.id)!;
    const player = { x: jellySpawn.x + MONSTER_AGGRO_RANGE - 1, z: jellySpawn.z };
    run(0.2, () => [player]);
    expect(m.state).toBe('chase');
    run(4, () => [player]);
    expect(dist(pos(m), player)).toBeLessThanOrEqual(MONSTER_ATTACK_RANGE);
    expect(m.state).toBe('attack');
    const seq = m.seq;
    expect(seq).toBeGreaterThan(0);
    // 쿨다운(1.5초)보다 자주 하지 않는다: 1.4초 동안 많아야 한 번, 4.6초 동안 3~4번
    run(MONSTER_ATTACK_COOLDOWN_MS / 1000 - 0.1, () => [player]);
    expect(m.seq - seq).toBeLessThanOrEqual(1);
    const seq2 = m.seq;
    run((MONSTER_ATTACK_COOLDOWN_MS / 1000) * 3 + 0.1, () => [player]);
    expect(m.seq - seq2).toBeGreaterThanOrEqual(3);
    expect(m.seq - seq2).toBeLessThanOrEqual(4);
    // 3-A: 데미지 없음 — 몬스터 체력도 그대로
    expect(m.hp).toBe(m.maxHp);
  });

  it('AGGRO 밖의 플레이어는 쫓지 않는다', () => {
    const { map, run } = setup();
    const m = map.get(jellySpawn.id)!;
    run(1, () => [{ x: jellySpawn.x + MONSTER_AGGRO_RANGE + 3.5, z: jellySpawn.z }]);
    expect(m.state).not.toBe('chase');
    expect(m.seq).toBe(0);
  });

  it('자리에서 LEASH 를 넘게 끌려가면 포기하고 돌아가며, 돌아가면 체력이 가득 찬다', () => {
    const { map, run } = setup();
    const m = map.get(jellySpawn.id)!;
    // 플레이어가 계속 멀어지며 끌고 간다 (몬스터 바로 앞에 있다가 출구 쪽으로)
    m.hp = 5;
    run(0.2, () => [{ x: m.x + 2, z: m.z }]);
    expect(m.state).toBe('chase');
    // LEASH 밖으로 몬스터를 옮겨 둔다 (끌려간 상황)
    m.x = jellySpawn.x + MONSTER_LEASH_RANGE + 0.5;
    m.z = jellySpawn.z;
    const decoy = { x: m.x + 1, z: m.z };
    run(0.2, () => [decoy]);
    expect(m.state).toBe('wander'); // 돌아가는 중 (플레이어를 보지 않는다)
    run(15, () => [decoy]);
    expect(dist(pos(m), jellySpawn)).toBeLessThan(3.5);
    expect(m.hp).toBe(m.maxHp);
    expect(m.state).not.toBe('attack');
  });

  it('두 사람 중 더 가까운 사람을 쫓는다', () => {
    const { map, run } = setup();
    const m = map.get(jellySpawn.id)!;
    const near = { x: jellySpawn.x + 2.5, z: jellySpawn.z };
    const far = { x: jellySpawn.x - 4.5, z: jellySpawn.z };
    run(0.5, () => [far, near]);
    expect(m.x).toBeGreaterThan(jellySpawn.x);
  });

  it('8-3B: 공격 몸짓 순간 맞을 사람(id)을 알려 준다', () => {
    const { map, sys, run } = setup();
    const m = map.get(jellySpawn.id)!;
    const hits: [string, string][] = [];
    sys.onAttack = (monsterId, preyId) => hits.push([monsterId, preyId]);
    const p = { x: jellySpawn.x + 1, z: jellySpawn.z, id: 'sess-a' };
    run(3, () => [p]);
    expect(m.seq).toBeGreaterThan(0);
    expect(hits.length).toBe(m.seq);
    expect(hits.every(([mid, pid]) => mid === jellySpawn.id && pid === 'sess-a')).toBe(true);
  });

  it('8-3B: 맞으면 움찔하고 때린 사람을 쫓는다 (AGGRO 밖에서 맞아도)', () => {
    const { map, sys, clock, run } = setup();
    const m = map.get(jellySpawn.id)!;
    const far = { x: jellySpawn.x + MONSTER_AGGRO_RANGE + 2, z: jellySpawn.z, id: 'sess-a' };
    run(1, () => [far]);
    expect(m.state === 'chase').toBe(false);
    const r = sys.hit(jellySpawn.id, 5, 'sess-a', clock.t);
    expect(r).toEqual({ killed: false, kind: 'jelly' });
    expect(m.hp).toBe(MONSTERS.jelly.hp - 5);
    expect(m.state).toBe('hurt');
    const before = pos(m);
    run(0.2, () => [far]);
    expect(pos(m)).toEqual(before);
    run(1.5, () => [far]);
    expect(m.state).toBe('chase');
    expect(dist(pos(m), far)).toBeLessThan(dist(before, far));
  });

  it('8-3B: HP 가 0 이 되면 사라지고(dead), 시간이 지나면 자리에서 가득 찬 체력으로 다시 나타난다', () => {
    const { map, sys, clock, run } = setup(() => 0);
    const m = map.get(jellySpawn.id)!;
    const p = { x: jellySpawn.x + 1, z: jellySpawn.z, id: 'sess-a' };
    expect(sys.hit(jellySpawn.id, 999, 'sess-a', clock.t)).toEqual({ killed: true, kind: 'jelly' });
    expect(m).toMatchObject({ hp: 0, state: 'dead' });
    expect(sys.hit(jellySpawn.id, 1, 'sess-a', clock.t)).toBeNull();
    expect(sys.targets().find((t) => t.id === jellySpawn.id)!.hp).toBe(0);
    const attacks: string[] = [];
    sys.onAttack = (id) => attacks.push(id);
    // 더 자주 나오게: random 0 → 12초 뒤
    run(11, () => [p]);
    expect(m.state).toBe('dead');
    expect(attacks).not.toContain(jellySpawn.id);
    run(1.5, () => [p]);
    expect(m.state).not.toBe('dead');
    expect(m.hp).toBe(MONSTERS.jelly.hp);
  });

  it('강한 몬스터: 다시 나타나기까지 1분 넘게 걸리고, 큰 몸만큼 조금 먼 곳에서도 공격한다', () => {
    const { map, sys, clock, run } = setup(() => 0);
    const giant = MONSTER_SPAWNS.find((s) => s.kind === 'mossgiant')!;
    const g = map.get(giant.id)!;
    const far = { x: giant.x + 30, z: giant.z, id: 'sess-far' };
    expect(sys.hit(giant.id, 9999, 'sess-a', clock.t)).toEqual({ killed: true, kind: 'mossgiant' });
    run(50, () => [far]);
    expect(g.state).toBe('dead');
    run(11, () => [far]);
    expect(g.state).not.toBe('dead');
    expect(g.hp).toBe(MONSTERS.mossgiant.hp);

    // 공격 거리 1.75: 1.6 떨어진 곳에 서 있어도 공격 몸짓을 한다
    const attacks: string[] = [];
    sys.onAttack = (id, prey) => attacks.push(`${id}:${prey}`);
    const near = { x: g.x + 1.6, z: g.z, id: 'sess-near' };
    run(3, () => [near]);
    expect(attacks).toContain(`${giant.id}:sess-near`);
  });
});
