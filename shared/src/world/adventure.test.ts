import { describe, expect, it } from 'vitest';
import { PLAYER_RADIUS } from '../constants';
import { INPUT_DT } from '../net/protocol';
import { stepMovement } from '../movement/stepMovement';
import { GATHER_SPOTS } from '../data/activities';
import { VILLAGERS } from '../data/villagers';
import { BUILDINGS, DECOR, HOME_GATE, PATHS, doorstep } from './layout';
import { distanceToPolyline } from '../math';
import { isCircleBlocked, circleOverlapsCollider, WORLD_COLLIDERS } from './colliders';
import { HOUSE_INTERIORS, isVillagePosition, movementOptionsFor } from './interior';
import { MINE, MINE_ENTRANCE, mineDoorstep, villageOnlyReason } from './mine';
import { HOME_ORIGIN } from './personalHome';
import {
  ADVENTURE,
  ADVENTURE_ENTER_MESSAGE,
  ADVENTURE_GATE,
  ADVENTURE_GATE_COLLIDERS,
  ADVENTURE_ALL_MONSTER_HOMES,
  ADVENTURE_ORIGIN,
  ADVENTURE_PROPS,
  ADVENTURE_PROP_GAP,
  ADVENTURE_SPACE,
  ADVENTURE_SPAWN_OFFSETS,
  adventureDoorstep,
  adventureSpawnFor,
  adventureZoneAt,
  isAdventureSpace,
  isAtAdventureExit,
  isAtAdventureGate,
  isInsideAdventure,
} from './adventure';

const rules = movementOptionsFor(ADVENTURE_SPACE);
const blocked = (x: number, z: number) => rules.colliders!.some((c) => circleOverlapsCollider(x, z, PLAYER_RADIUS, c));

/** 들어온 자리에서 걸어서 갈 수 있는 격자 칸 (0.5 간격 BFS) */
function walkableFrom(start: { x: number; z: number }, isBlocked: (x: number, z: number) => boolean, inside: (x: number, z: number) => boolean) {
  const step = 0.5;
  const key = (x: number, z: number) => `${Math.round(x / step)},${Math.round(z / step)}`;
  const seen = new Set([key(start.x, start.z)]);
  const queue = [start];
  const out = [start];
  while (queue.length) {
    const c = queue.shift()!;
    for (const [dx, dz] of [[step, 0], [-step, 0], [0, step], [0, -step]]) {
      const n = { x: c.x + dx, z: c.z + dz };
      const k = key(n.x, n.z);
      if (seen.has(k) || !inside(n.x, n.z) || isBlocked(n.x, n.z)) continue;
      seen.add(k);
      queue.push(n);
      out.push(n);
    }
  }
  return out;
}

const b = ADVENTURE.bounds;
const insideField = (x: number, z: number) => x > b.minX + PLAYER_RADIUS && x < b.maxX - PLAYER_RADIUS && z > b.minZ + PLAYER_RADIUS && z < b.maxZ - PLAYER_RADIUS;

describe('모험의 숲 공간 (업데이트 8-3A)', () => {
  it('공간 id·이동 규칙, 다른 공간(마을·광산·집)과 좌표가 겹치지 않는다', () => {
    expect(isAdventureSpace('adventure')).toBe(true);
    expect(isAdventureSpace('mine')).toBe(false);
    expect(rules.colliders).toBe(ADVENTURE.colliders);
    expect(rules.bounds).toBe(ADVENTURE.bounds);
    expect(isInsideAdventure(0, 0)).toBe(false);
    expect(isInsideAdventure(MINE.origin.x, MINE.origin.z)).toBe(false);
    for (const h of HOUSE_INTERIORS) expect(isInsideAdventure(h.origin.x, h.origin.z)).toBe(false);
    expect(isInsideAdventure(HOME_ORIGIN.x, HOME_ORIGIN.z)).toBe(false);
    expect(isVillagePosition(ADVENTURE.spawn.x, ADVENTURE.spawn.z)).toBe(false);
    expect(b.maxX - b.minX).toBe(44);
    expect(b.maxZ - b.minZ).toBe(64);
  });

  it('구역: 입구 쪽 풀밭 → 숲 → 깊은 숲. 깊이 들어갈수록 나무가 빽빽하다', () => {
    expect(adventureZoneAt(ADVENTURE.spawn.x, ADVENTURE.spawn.z)).toBe('meadow');
    expect(adventureZoneAt(ADVENTURE_ORIGIN.x, ADVENTURE_ORIGIN.z)).toBe('forest');
    expect(adventureZoneAt(ADVENTURE_ORIGIN.x, b.minZ + 1)).toBe('deep');
    const count = (zone: string) => ADVENTURE_PROPS.filter((p) => adventureZoneAt(0, ADVENTURE_ORIGIN.z + p.z) === zone).length;
    expect(count('meadow')).toBeLessThan(count('forest'));
    expect(count('forest')).toBeLessThan(count('deep'));
  });

  it('나무·바위 사이는 늘 캐릭터가 지나갈 만큼 벌어져 있고, 몬스터 자리와 겹치지 않는다', () => {
    for (const p of ADVENTURE_PROPS) {
      for (const o of ADVENTURE_PROPS) if (o !== p) expect(Math.hypot(o.x - p.x, o.z - p.z)).toBeGreaterThanOrEqual(o.r + p.r + ADVENTURE_PROP_GAP - 1e-6);
      for (const h of ADVENTURE_ALL_MONSTER_HOMES) expect(Math.hypot(h.x - p.x, h.z - p.z)).toBeGreaterThan(p.r + 1);
    }
  });

  it('들어온 자리(옆자리 포함)와 출구 앞은 막혀 있지 않고, 들어온 자리에서 바로 출구 버튼이 닿지는 않는다', () => {
    for (const dx of ADVENTURE_SPAWN_OFFSETS) expect(blocked(ADVENTURE.spawn.x + dx, ADVENTURE.spawn.z)).toBe(false);
    expect(blocked(ADVENTURE.exit.x, ADVENTURE.exit.z - 0.6)).toBe(false);
    expect(isAtAdventureExit(ADVENTURE.exit.x, ADVENTURE.exit.z - 0.6)).toBe(true);
    expect(isAtAdventureExit(ADVENTURE.spawn.x, ADVENTURE.spawn.z)).toBe(false);
    // 먼저 들어온 사람이 있으면 옆자리에
    const second = adventureSpawnFor([{ x: ADVENTURE.spawn.x, z: ADVENTURE.spawn.z }]);
    expect(second.x).not.toBe(ADVENTURE.spawn.x);
  });

  it('들어온 자리에서 깊은 숲 끝과 모든 몬스터 자리까지 걸어서 갈 수 있다', () => {
    const cells = walkableFrom({ x: ADVENTURE.spawn.x, z: ADVENTURE.spawn.z }, blocked, insideField);
    expect(Math.min(...cells.map((c) => c.z))).toBeLessThan(b.minZ + 2);
    for (const h of ADVENTURE_ALL_MONSTER_HOMES) {
      const x = ADVENTURE_ORIGIN.x + h.x;
      const z = ADVENTURE_ORIGIN.z + h.z;
      expect(cells.some((c) => Math.hypot(c.x - x, c.z - z) < 0.8), `${h.x},${h.z}`).toBe(true);
    }
  });

  it('울타리 밖으로는 나갈 수 없다', () => {
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7]]) {
      let pos = { x: ADVENTURE.spawn.x, z: ADVENTURE.spawn.z };
      for (let i = 0; i < 900; i++) pos = stepMovement(pos, { x: dx, z: dz }, INPUT_DT, rules);
      expect(isInsideAdventure(pos.x, pos.z)).toBe(true);
    }
  });

  it('마을 전용 안내 문구와 입장 안내', () => {
    expect(villageOnlyReason(ADVENTURE_SPACE)).toBe('모험의 숲 안에서는 할 수 없어요. 마을에 나가서 해 주세요.');
    expect(villageOnlyReason(ADVENTURE_SPACE, '거래할 수')).toBe('모험의 숲 안에서는 거래할 수 없어요. 마을에 나가서 해 주세요.');
    expect(ADVENTURE_ENTER_MESSAGE).toBe('⚔️ 모험의 숲에 들어왔어요. 몬스터를 조심하세요!');
  });
});

describe('마을의 모험의 숲 입구 (업데이트 8-3A)', () => {
  const step = adventureDoorstep();

  it('섬 북쪽, 숲속 산책로 바깥 가장자리의 걸을 수 있는 곳. 아치 아래와 앞은 막혀 있지 않다', () => {
    expect(isVillagePosition(ADVENTURE_GATE.x, ADVENTURE_GATE.z)).toBe(true);
    expect(ADVENTURE_GATE.z).toBeLessThan(-15);
    expect(Math.hypot(ADVENTURE_GATE.x, ADVENTURE_GATE.z)).toBeGreaterThan(22);
    const loop = PATHS.find((p) => p.id === 'forest-loop')!;
    expect(distanceToPolyline(ADVENTURE_GATE, loop.points, true)).toBeGreaterThan(3);
    expect(isCircleBlocked(ADVENTURE_GATE.x, ADVENTURE_GATE.z)).toBe(false);
    expect(isCircleBlocked(step.x, step.z)).toBe(false);
    expect(isAtAdventureGate(ADVENTURE_GATE.x, ADVENTURE_GATE.z)).toBe(true);
    expect(isAtAdventureGate(adventureDoorstep(0.8).x, adventureDoorstep(0.8).z)).toBe(true);
    expect(isAtAdventureGate(step.x, step.z, 0.5)).toBe(false);
    // 아치 뒤(숲 쪽)에서는 입구로 치지 않는다
    const back = adventureDoorstep(-1.2);
    expect(isAtAdventureGate(back.x, back.z)).toBe(false);
    expect(ADVENTURE_GATE.label).toBe('⚔️ 모험의 숲 — 몬스터가 살아요!');
  });

  it('기둥은 마을 충돌 목록에 있고, 길·건물 입구·채집 장소·주민 산책 범위·광산 입구와 떨어져 있다', () => {
    for (const c of ADVENTURE_GATE_COLLIDERS) expect(WORLD_COLLIDERS).toContain(c);
    for (const p of PATHS) expect(distanceToPolyline(step, p.points, p.closed) - p.width / 2).toBeGreaterThan(1);
    for (const bd of [...BUILDINGS, HOME_GATE]) {
      const d = doorstep(bd);
      expect(Math.hypot(d.x - step.x, d.z - step.z)).toBeGreaterThan(5);
    }
    for (const s of GATHER_SPOTS.filter((s) => !s.space)) {
      for (const c of ADVENTURE_GATE_COLLIDERS) expect(circleOverlapsCollider(s.x, s.z, 0.6, c)).toBe(false);
      expect(Math.hypot(s.x - ADVENTURE_GATE.x, s.z - ADVENTURE_GATE.z)).toBeGreaterThan(1.5);
    }
    for (const v of VILLAGERS) expect(Math.hypot(v.home.x - step.x, v.home.z - step.z)).toBeGreaterThan(v.wanderRadius + 1);
    expect(Math.hypot(MINE_ENTRANCE.x - ADVENTURE_GATE.x, MINE_ENTRANCE.z - ADVENTURE_GATE.z)).toBeGreaterThan(10);
    expect(Math.hypot(mineDoorstep().x - step.x, mineDoorstep().z - step.z)).toBeGreaterThan(10);
    for (const d of DECOR) expect(Math.hypot(d.x - ADVENTURE_GATE.x, d.z - ADVENTURE_GATE.z)).toBeGreaterThan(2);
  });

  it('광장 쪽 숲길 끝에서 아치 앞까지 걸어서 갈 수 있다', () => {
    const cells = walkableFrom({ x: 0, z: -14 }, (x, z) => isCircleBlocked(x, z), () => true);
    expect(cells.some((c) => Math.hypot(c.x - step.x, c.z - step.z) < 0.5)).toBe(true);
  });
});
