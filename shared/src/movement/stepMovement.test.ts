import { describe, expect, it } from 'vitest';
import { MOVE_SPEED, PLAYER_RADIUS, WORLD } from '../constants';
import { getBuilding, POND } from '../world/layout';
import { isCircleBlocked } from '../world/colliders';
import { SPAWN_POINTS } from '../world/spawn';
import { sanitizeDirection, stepMovement } from './stepMovement';

/** dt 간격으로 seconds 동안 걷기 */
function walk(start: { x: number; z: number }, dir: { x: number; z: number }, seconds: number, dt = 1 / 60) {
  let p = start;
  for (let t = 0; t < seconds; t += dt) p = stepMovement(p, dir, dt);
  return p;
}

const spawn = SPAWN_POINTS[0];

describe('stepMovement', () => {
  it('moves at most MOVE_SPEED per second', () => {
    const p = walk(spawn, { x: 0, z: 1 }, 1);
    const moved = Math.hypot(p.x - spawn.x, p.z - spawn.z);
    expect(moved).toBeGreaterThan(MOVE_SPEED * 0.95);
    expect(moved).toBeLessThanOrEqual(MOVE_SPEED + 1e-6);
  });

  it('ignores over-long or invalid direction input', () => {
    expect(sanitizeDirection(10, 0)).toEqual({ x: 1, z: 0 });
    expect(sanitizeDirection(Number.NaN, 1)).toEqual({ x: 0, z: 0 });
    const p = stepMovement(spawn, { x: 100, z: 0 }, 1);
    expect(Math.hypot(p.x - spawn.x, p.z - spawn.z)).toBeLessThanOrEqual(MOVE_SPEED * 0.25 + 1e-6); // dt 는 0.25초로 제한
    expect(stepMovement(spawn, { x: 0, z: 1 }, Number.POSITIVE_INFINITY)).toEqual(spawn);
  });

  it('cannot walk through a house', () => {
    const house = getBuilding('house-sky');
    // 집 정면 앞에서 집 중심을 향해 5초간 걷기
    const start = { x: house.x + Math.sin(house.rotY) * 4, z: house.z + Math.cos(house.rotY) * 4 };
    const p = walk(start, { x: -Math.sin(house.rotY), z: -Math.cos(house.rotY) }, 5);
    expect(isCircleBlocked(p.x, p.z, PLAYER_RADIUS - 0.01)).toBe(false);
    expect(Math.hypot(p.x - house.x, p.z - house.z)).toBeGreaterThan(house.depth / 2);
  });

  it('slides along a wall when walking diagonally into it', () => {
    const house = getBuilding('house-sky');
    const start = { x: house.x + Math.sin(house.rotY) * 3.2, z: house.z + Math.cos(house.rotY) * 3.2 };
    // 집 방향 + 옆 방향을 섞어 비스듬히 걷기
    const inward = { x: -Math.sin(house.rotY), z: -Math.cos(house.rotY) };
    // 왼쪽(로컬 -x)으로 미끄러지기: 오른쪽엔 우체통이 있다
    const side = { x: -Math.cos(house.rotY), z: Math.sin(house.rotY) };
    const p = walk(start, { x: (inward.x + side.x) / Math.SQRT2, z: (inward.z + side.z) / Math.SQRT2 }, 1);
    const sideways = (p.x - start.x) * side.x + (p.z - start.z) * side.z;
    expect(sideways).toBeGreaterThan(1.5); // 멈추지 않고 벽을 따라 미끄러짐
  });

  it('cannot walk into the pond', () => {
    const p = walk({ x: POND.x + 7, z: POND.z }, { x: -1, z: 0 }, 4);
    expect(Math.hypot(p.x - POND.x, p.z - POND.z)).toBeGreaterThanOrEqual(POND.waterRadius + PLAYER_RADIUS - 1e-6);
  });

  it('cannot leave the island', () => {
    const p = walk({ x: 0, z: 3 }, { x: -1, z: 0 }, 12);
    expect(Math.hypot(p.x, p.z)).toBeLessThanOrEqual(WORLD.WALKABLE_RADIUS - PLAYER_RADIUS + 1e-6);
  });

  it('can cross the river on the bridge but not by wading', () => {
    const onBridge = walk({ x: 2.05, z: 12 }, { x: 0.04, z: 1 }, 2.4);
    expect(onBridge.z).toBeGreaterThan(19);
    const wading = walk({ x: 10, z: 12.5 }, { x: 0, z: 1 }, 3);
    expect(wading.z).toBeLessThan(15);
  });
});
