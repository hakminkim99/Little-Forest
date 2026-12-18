import { describe, expect, it } from 'vitest';
import { PLAYER_RADIUS } from '../constants';
import { isCircleBlocked, circleOverlapsCollider, type Collider } from './colliders';
import {
  HIDE_FIELD,
  HIDE_FIELD_DEF,
  HIDE_LOBBY,
  HIDE_NEUTRAL,
  HIDE_ORIGIN,
  HIDE_PROPS,
  HIDE_PROP_GAP,
  HIDE_SPACE,
  HIDE_SPOTS,
  HIDE_SPOT_RANGE,
  getHideSpot,
  hideLocalToWorld,
  hideNeutralFor,
  hideSeekSpawnFor,
  hideSpotHidePoint,
  hideSpotSearchPoint,
  hideSpotWorld,
  isAtHideExit,
  isHideSeekSpace,
  isHideSpotId,
  isInHideLobby,
  isInsideHideForest,
  nearestHideSpot,
} from './hideSeek';
import { MINE, MINE_ORIGIN } from './mine';
import { ADVENTURE, ADVENTURE_ORIGIN } from './adventure';
import { HOUSE_INTERIORS, movementOptionsFor } from './interior';
import { WORLD } from '../constants';
import { resolveCollisions } from '../movement/stepMovement';

const blockedBy = (x: number, z: number, r: number): boolean => HIDE_FIELD_DEF.colliders.some((c: Collider) => circleOverlapsCollider(x, z, r, c));
const inBounds = (x: number, z: number) => isInsideHideForest(x, z);

/** 격자 BFS: 시작에서 (0.25 간격) 닿을 수 있는 칸 집합 */
function reachable(from: { x: number; z: number }) {
  const s = 0.25;
  const key = (x: number, z: number) => `${Math.round(x / s)},${Math.round(z / s)}`;
  const seen = new Set([key(from.x, from.z)]);
  const q = [from];
  while (q.length) {
    const c = q.pop()!;
    for (const [dx, dz] of [[s, 0], [-s, 0], [0, s], [0, -s]]) {
      const n = { x: c.x + dx, z: c.z + dz };
      const k = key(n.x, n.z);
      if (seen.has(k) || !inBounds(n.x, n.z) || blockedBy(n.x, n.z, PLAYER_RADIUS)) continue;
      seen.add(k);
      q.push(n);
    }
  }
  // 격자 점에서 반 칸 안이면 닿는 것으로 본다
  const has = (x: number, z: number) => {
    const gx = Math.round(x / s);
    const gz = Math.round(z / s);
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) if (seen.has(`${gx + dx},${gz + dz}`)) return true;
    return false;
  };
  return { has, size: seen.size, key };
}

describe('숨바꼭질 숲 (업데이트 20-C)', () => {
  it('공간 id·크기·원점이 다른 공간과 겹치지 않는다', () => {
    expect(HIDE_SPACE).toBe('hideseek');
    expect(isHideSeekSpace('hideseek')).toBe(true);
    expect(isHideSeekSpace('')).toBe(false);
    expect(isHideSeekSpace('adventure')).toBe(false);
    expect(HIDE_FIELD.width).toBe(36);
    const b = HIDE_FIELD_DEF.bounds;
    const apart = (o: { minX: number; maxX: number; minZ: number; maxZ: number }) => b.maxX < o.minX || b.minX > o.maxX || b.maxZ < o.minZ || b.minZ > o.maxZ;
    expect(apart(MINE.bounds)).toBe(true);
    expect(apart(ADVENTURE.bounds)).toBe(true);
    for (const h of HOUSE_INTERIORS) expect(apart(h.bounds)).toBe(true);
    // 마을 밖
    expect(Math.hypot(HIDE_ORIGIN.x, HIDE_ORIGIN.z) - HIDE_FIELD.depth / 2).toBeGreaterThan(WORLD.WALKABLE_RADIUS + 5);
    expect(MINE_ORIGIN.z).not.toBe(HIDE_ORIGIN.z);
    expect(ADVENTURE_ORIGIN.z).not.toBe(HIDE_ORIGIN.z);
  });

  it('이동 규칙(movementOptionsFor)이 숲 충돌체·범위를 쓴다', () => {
    const o = movementOptionsFor(HIDE_SPACE);
    expect(o.colliders).toBe(HIDE_FIELD_DEF.colliders);
    expect(o.bounds).toBe(HIDE_FIELD_DEF.bounds);
  });

  it('숨는 자리 12곳: id·종류, 서로·벽·나무와 겹치지 않고 모두 걸어서 닿는다', () => {
    expect(HIDE_SPOTS).toHaveLength(12);
    expect(new Set(HIDE_SPOTS.map((s) => s.id)).size).toBe(12);
    expect(new Set(HIDE_SPOTS.map((s) => s.kind))).toEqual(new Set(['bush', 'log', 'rock', 'hollowTree', 'haystack', 'crate']));
    for (const s of HIDE_SPOTS) {
      expect(isHideSpotId(s.id)).toBe(true);
      expect(getHideSpot(s.id)).toBe(s);
    }
    expect(isHideSpotId('spot-99')).toBe(false);
    for (const a of HIDE_SPOTS) {
      for (const b of HIDE_SPOTS) if (a !== b) expect(Math.hypot(a.x - b.x, a.z - b.z), `${a.id}/${b.id}`).toBeGreaterThanOrEqual(a.r + b.r + HIDE_PROP_GAP);
      for (const p of HIDE_PROPS) expect(Math.hypot(a.x - p.x, a.z - p.z), `${a.id}/${p.id}`).toBeGreaterThanOrEqual(a.r + p.r + HIDE_PROP_GAP);
      // 대기 정자·울타리 안쪽
      expect(a.x - a.r).toBeGreaterThan(-HIDE_FIELD.width / 2 + 1);
      expect(a.x + a.r).toBeLessThan(HIDE_FIELD.width / 2 - 1);
      expect(a.z - a.r).toBeGreaterThan(-HIDE_FIELD.depth / 2 + 1);
      expect(a.z + a.r).toBeLessThan(HIDE_LOBBY.minZ - 2);
    }
    const spawn = hideSeekSpawnFor([]);
    const reach = reachable(spawn);
    expect(reach.size).toBeGreaterThan(2000);
    for (const s of HIDE_SPOTS) {
      const sp = hideSpotSearchPoint(s);
      expect(blockedBy(sp.x, sp.z, PLAYER_RADIUS), `${s.id} 찾는 자리`).toBe(false);
      expect(reach.has(sp.x, sp.z), `${s.id} 찾는 자리에 걸어서 닿음`).toBe(true);
      // 숨는 지점은 자리 뒤쪽, 벽·나무·다른 자리와 안 겹침
      const hp = hideSpotHidePoint(s);
      expect(blockedBy(hp.x, hp.z, PLAYER_RADIUS), `${s.id} 숨는 자리`).toBe(false);
      expect(inBounds(hp.x, hp.z)).toBe(true);
      const c = hideSpotWorld(s);
      expect(Math.hypot(hp.x - c.x, hp.z - c.z)).toBeLessThan(HIDE_SPOT_RANGE);
      expect(Math.hypot(sp.x - c.x, sp.z - c.z)).toBeLessThan(HIDE_SPOT_RANGE);
      // 자리 앞(찾는 자리)에서 그 자리가 가장 가까운 자리로 잡힌다
      expect(nearestHideSpot(sp.x, sp.z)?.id).toBe(s.id);
    }
  });

  it('나무는 서로·울타리와 충분히 떨어져 있어 숲 어디든 걸어갈 수 있다', () => {
    expect(HIDE_PROPS.length).toBeGreaterThan(25);
    for (const a of HIDE_PROPS) {
      for (const b of HIDE_PROPS) if (a !== b) expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThanOrEqual(a.r + b.r + HIDE_PROP_GAP - 0.01);
      expect(Math.abs(a.x)).toBeLessThan(HIDE_FIELD.width / 2 - a.r);
      expect(Math.abs(a.z)).toBeLessThan(HIDE_FIELD.depth / 2 - a.r);
    }
  });

  it('대기 정자·출구·들어오는 자리가 막히지 않고 서로 이어진다', () => {
    const spawn = hideSeekSpawnFor([]);
    expect(isInHideLobby(spawn.x, spawn.z)).toBe(true);
    expect(blockedBy(spawn.x, spawn.z, PLAYER_RADIUS)).toBe(false);
    const n = hideLocalToWorld(HIDE_NEUTRAL);
    expect(isInHideLobby(n.x, n.z)).toBe(true);
    expect(blockedBy(n.x, n.z, PLAYER_RADIUS)).toBe(false);
    const reach = reachable(spawn);
    const exit = HIDE_FIELD_DEF.exit;
    expect(isAtHideExit(exit.x, exit.z)).toBe(true);
    expect(isAtHideExit(spawn.x, spawn.z)).toBe(false);
    expect(reach.has(exit.x, exit.z - 0.5)).toBe(true);
  });

  it('들어올 자리·중립 지점 자리는 이미 서 있는 사람과 겹치지 않고 8명이 모두 정자 안에 선다', () => {
    const occupied: { x: number; z: number }[] = [];
    for (let i = 0; i < 8; i++) {
      const p = hideSeekSpawnFor(occupied);
      expect(isInHideLobby(p.x, p.z)).toBe(true);
      expect(blockedBy(p.x, p.z, PLAYER_RADIUS), `자리 ${i}`).toBe(false);
      for (const o of occupied) expect(Math.hypot(o.x - p.x, o.z - p.z)).toBeGreaterThanOrEqual(0.95);
      occupied.push(p);
    }
    const occ2: { x: number; z: number }[] = [];
    for (let i = 0; i < 8; i++) {
      const p = hideNeutralFor(occ2);
      expect(isInHideLobby(p.x, p.z)).toBe(true);
      expect(blockedBy(p.x, p.z, PLAYER_RADIUS)).toBe(false);
      occ2.push(p);
    }
  });

  it('충돌 해결이 숲 밖으로 못 나가게 막는다', () => {
    const o = movementOptionsFor(HIDE_SPACE);
    const p = resolveCollisions({ x: HIDE_ORIGIN.x + 40, z: HIDE_ORIGIN.z }, undefined, o.colliders, o.bounds);
    expect(inBounds(p.x, p.z)).toBe(true);
  });
});
