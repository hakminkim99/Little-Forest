import { describe, expect, it } from 'vitest';
import { PLAYER_RADIUS } from '../constants';
import { INPUT_DT } from '../net/protocol';
import { stepMovement } from '../movement/stepMovement';
import { GATHER_SPOTS, ORE_ROCK_REACH, gatherReward, getGatherSpot } from '../data/activities';
import { circleOverlapsCollider, type Collider } from './colliders';
import { HOUSE_INTERIORS, isVillagePosition, movementOptionsFor } from './interior';
import { MINE, MINE_ORE_ROCKS, MINE_PILLARS, MINE_SPACE, ORE_ROCK_RADIUS, isAtMineExit, isInsideMine, villageOnlyReason } from './mine';
import { CAVE } from './crystalCave';
import { ADVENTURE } from './adventure';
import { HIDE_FIELD_DEF } from './hideSeek';
import {
  MINE2,
  MINE2_CRYSTALS,
  MINE2_ENTER_MESSAGE,
  MINE2_ORE_ROCKS,
  MINE2_PILLARS,
  MINE2_ROOM,
  MINE2_SPACE,
  MINE_PORTAL,
  MINE_PORTAL_RANGE,
  deepMineSpawnFor,
  isAtDeepMineExit,
  isAtMinePortal,
  isDeepMineSpace,
  isInsideDeepMine,
  minePortalPoint,
  minePortalReturnPose,
} from './deepMine';

type Bounds = { minX: number; maxX: number; minZ: number; maxZ: number };

/** 들어온 자리에서 걸어서 갈 수 있는 격자 칸들 (0.25 간격 BFS — mine.test.ts 와 같은 방식) */
function walkable(colliders: readonly Collider[], b: Bounds, start: { x: number; z: number }): { x: number; z: number }[] {
  const step = 0.25;
  const blocked = (x: number, z: number) => colliders.some((c) => circleOverlapsCollider(x, z, PLAYER_RADIUS, c));
  const key = (x: number, z: number) => `${x.toFixed(2)},${z.toFixed(2)}`;
  const seen = new Set([key(start.x, start.z)]);
  const queue = [start];
  const out = [start];
  while (queue.length) {
    const c = queue.shift()!;
    for (const [dx, dz] of [[step, 0], [-step, 0], [0, step], [0, -step]]) {
      const n = { x: c.x + dx, z: c.z + dz };
      if (n.x < b.minX + PLAYER_RADIUS || n.x > b.maxX - PLAYER_RADIUS || n.z < b.minZ + PLAYER_RADIUS || n.z > b.maxZ - PLAYER_RADIUS) continue;
      const k = key(n.x, n.z);
      if (seen.has(k) || blocked(n.x, n.z)) continue;
      seen.add(k);
      queue.push(n);
      out.push(n);
    }
  }
  return out;
}

const rules = movementOptionsFor(MINE2_SPACE);
const blocked2 = (x: number, z: number) => rules.colliders!.some((c) => circleOverlapsCollider(x, z, PLAYER_RADIUS, c));
const blocked1 = (x: number, z: number) => MINE.colliders.some((c) => circleOverlapsCollider(x, z, PLAYER_RADIUS, c));
const overlaps = (a: Bounds, b: Bounds) => a.minX < b.maxX && b.minX < a.maxX && a.minZ < b.maxZ && b.minZ < a.maxZ;

describe('깊은 광산 공간 (업데이트 24-B)', () => {
  it('이동 규칙은 깊은 광산의 벽·기둥·범위를 쓰고, 다른 공간과 좌표가 겹치지 않는다', () => {
    expect(isDeepMineSpace('mine2')).toBe(true);
    expect(isDeepMineSpace(MINE_SPACE)).toBe(false);
    expect(rules.colliders).toBe(MINE2.colliders);
    expect(rules.bounds).toBe(MINE2.bounds);
    for (const other of [MINE.bounds, CAVE.bounds, ADVENTURE.bounds, HIDE_FIELD_DEF.bounds]) expect(overlaps(MINE2.bounds, other)).toBe(false);
    for (const h of HOUSE_INTERIORS) {
      expect(isInsideDeepMine(h.origin.x, h.origin.z)).toBe(false);
      expect(overlaps(MINE2.bounds, h.bounds)).toBe(false);
    }
    expect(isVillagePosition(MINE2.spawn.x, MINE2.spawn.z)).toBe(false);
    // 1층보다 작다
    expect(MINE2_ROOM.width * MINE2_ROOM.depth).toBeLessThan((MINE.bounds.maxX - MINE.bounds.minX) * (MINE.bounds.maxZ - MINE.bounds.minZ));
  });

  it('들어온 자리(옆자리 포함)·출구 포탈 앞은 막혀 있지 않고, 들어온 자리는 출구 범위 밖이다', () => {
    for (const dx of [0, 1.1, -1.1, 2.2, -2.2]) expect(blocked2(MINE2.spawn.x + dx, MINE2.spawn.z)).toBe(false);
    expect(blocked2(MINE2.exit.x, MINE2.exit.z)).toBe(false);
    expect(isAtDeepMineExit(MINE2.exit.x, MINE2.exit.z - 0.6)).toBe(true);
    expect(isAtDeepMineExit(MINE2.spawn.x, MINE2.spawn.z)).toBe(false);
    const second = deepMineSpawnFor([{ x: MINE2.spawn.x, z: MINE2.spawn.z }]);
    expect(second.x).not.toBe(MINE2.spawn.x);
    expect(deepMineSpawnFor([]).rotY).toBe(Math.PI);
  });

  it('벽 밖으로는 나갈 수 없다', () => {
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7]]) {
      let pos = { x: MINE2.spawn.x, z: MINE2.spawn.z };
      for (let i = 0; i < 600; i++) pos = stepMovement(pos, { x: dx, z: dz }, INPUT_DT, rules);
      expect(isInsideDeepMine(pos.x, pos.z)).toBe(true);
    }
  });

  it('마을 전용 안내·입장 안내 문구', () => {
    expect(villageOnlyReason(MINE2_SPACE)).toBe('깊은 광산 안에서는 할 수 없어요. 마을에 나가서 해 주세요.');
    expect(MINE2_ENTER_MESSAGE).toContain('깊은 광산');
  });
});

describe('깊은 광산 광석 바위 (업데이트 24-B)', () => {
  const spots = MINE2_ORE_ROCKS.map((_, i) => getGatherSpot(`ore2-${i}`)!);
  const count = (k: string) => MINE2_ORE_ROCKS.filter((r) => r.kind === k).length;

  it('14곳: 다이아 7 · 금 5 · 철 2 (돌·석탄·구리 없음), 모두 공간이 mine2', () => {
    expect(spots).toHaveLength(14);
    expect(count('diamondRock')).toBe(7);
    expect(count('goldRock')).toBe(5);
    expect(count('ironRock')).toBe(2);
    expect(count('stoneRock') + count('coalRock') + count('copperRock')).toBe(0);
    // 1층보다 다이아가 많다
    expect(count('diamondRock')).toBeGreaterThan(MINE_ORE_ROCKS.filter((r) => r.kind === 'diamondRock').length);
    for (const s of spots) {
      expect(s.space).toBe(MINE2_SPACE);
      expect(isInsideDeepMine(s.x, s.z)).toBe(true);
    }
    const diamond = spots.find((s) => s.kind === 'diamondRock')!;
    expect(gatherReward(diamond, () => 0.999).items).toEqual([{ itemId: 'diamond', quantity: 1 }]);
  });

  it('id 는 ore2- 로 1층과 겹치지 않고, 1층 27곳은 그대로 ore-0 ~ ore-26', () => {
    const ids = GATHER_SPOTS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(GATHER_SPOTS.filter((s) => s.space === MINE_SPACE).map((s) => s.id)).toEqual(MINE_ORE_ROCKS.map((_, i) => `ore-${i}`));
    expect(GATHER_SPOTS.slice(-14).map((s) => s.id)).toEqual(MINE2_ORE_ROCKS.map((_, i) => `ore2-${i}`));
  });

  it('다이아는 가장 깊은 쪽(z < -3)에만', () => {
    for (const r of MINE2_ORE_ROCKS) if (r.kind === 'diamondRock') expect(r.z).toBeLessThan(-3);
  });

  it('기둥·벽·서로와 겹치지 않고, 모든 바위에 걸어서 손이 닿는다', () => {
    const { width: w, depth: d } = MINE2_ROOM;
    for (const r of MINE2_ORE_ROCKS) {
      expect(Math.abs(r.x) + ORE_ROCK_RADIUS).toBeLessThan(w / 2);
      expect(Math.abs(r.z) + ORE_ROCK_RADIUS).toBeLessThan(d / 2);
      for (const p of MINE2_PILLARS) expect(Math.hypot(p.x - r.x, p.z - r.z)).toBeGreaterThan(p.r + ORE_ROCK_RADIUS + 0.3);
      for (const o of MINE2_ORE_ROCKS) if (o !== r) expect(Math.hypot(o.x - r.x, o.z - r.z)).toBeGreaterThan(ORE_ROCK_RADIUS * 2 + 0.6);
    }
    const cells = walkable(MINE2.colliders, MINE2.bounds, MINE2.spawn);
    for (const s of spots) expect(cells.some((c) => Math.hypot(c.x - s.x, c.z - s.z) <= ORE_ROCK_REACH - 0.1), s.id).toBe(true);
    // 출구 포탈에도 걸어서 간다
    expect(cells.some((c) => isAtDeepMineExit(c.x, c.z))).toBe(true);
  });

  it('수정 장식은 동굴 안, 바위·기둥과 겹치지 않는다', () => {
    for (const c of MINE2_CRYSTALS) {
      expect(Math.abs(c.x)).toBeLessThan(MINE2_ROOM.width / 2);
      for (const r of MINE2_ORE_ROCKS) expect(Math.hypot(r.x - c.x, r.z - c.z)).toBeGreaterThan(ORE_ROCK_RADIUS + 0.5);
      for (const p of MINE2_PILLARS) expect(Math.hypot(p.x - c.x, p.z - c.z)).toBeGreaterThan(p.r + 0.2);
    }
  });
});

describe('광산 1층 포탈 (업데이트 24-B)', () => {
  const p = minePortalPoint();

  it('1층 가장 깊은 곳에 있고, 기둥·광석 바위와 떨어져 있다', () => {
    expect(isInsideMine(p.x, p.z)).toBe(true);
    expect(MINE_PORTAL.z).toBeLessThan(-12);
    for (const pl of MINE_PILLARS) expect(Math.hypot(pl.x - MINE_PORTAL.x, pl.z - MINE_PORTAL.z)).toBeGreaterThan(pl.r + 1.2);
    for (const r of MINE_ORE_ROCKS) expect(Math.hypot(r.x - MINE_PORTAL.x, r.z - MINE_PORTAL.z)).toBeGreaterThan(ORE_ROCK_RADIUS + 1.2);
    expect(isAtMineExit(p.x, p.z)).toBe(false);
  });

  it('1층 들어온 자리에서 걸어서 포탈 범위에 닿는다', () => {
    const cells = walkable(MINE.colliders, MINE.bounds, MINE.spawn);
    expect(cells.some((c) => isAtMinePortal(c.x, c.z))).toBe(true);
  });

  it('돌아왔을 때 서는 자리는 막혀 있지 않고, 포탈 범위 밖이며 1층 안이다', () => {
    const back = minePortalReturnPose();
    expect(isInsideMine(back.x, back.z)).toBe(true);
    expect(blocked1(back.x, back.z)).toBe(false);
    expect(isAtMinePortal(back.x, back.z)).toBe(false);
    expect(Math.hypot(back.x - p.x, back.z - p.z)).toBeLessThan(MINE_PORTAL_RANGE + 1);
  });
});
