import { describe, expect, it } from 'vitest';
import { distanceToPolyline } from '../math';
import { GATHER_SPOTS } from '../data/activities';
import { VILLAGERS } from '../data/villagers';
import { circleOverlapsCollider, isCircleBlocked, WORLD_COLLIDERS } from './colliders';
import { HOME_GATE, PATHS, findPlaceAt } from './layout';
import { SPAWN_POINTS } from './spawn';
import { COOK_RANGE, KITCHEN, KITCHEN_COLLIDERS, isNearKitchen, kitchenFront, kitchenPotPoint } from './kitchen';

describe('업데이트 10: 모닥불 부엌 자리', () => {
  it('손질대·솥·장작더미가 마을 충돌 목록에 있고 다른 것과 겹치지 않는다', () => {
    for (const c of KITCHEN_COLLIDERS) expect(WORLD_COLLIDERS).toContain(c);
    const others = WORLD_COLLIDERS.filter((c) => !KITCHEN_COLLIDERS.includes(c));
    for (const c of KITCHEN_COLLIDERS) {
      const r = c.type === 'circle' ? c.r : Math.hypot(c.hw, c.hd);
      expect(isCircleBlocked(c.x, c.z, r + 0.3, others), JSON.stringify(c)).toBe(false);
    }
  });

  it('솥 앞은 걸어갈 수 있고 요리 거리 안이다. 마을 가운데에서 걸어서 닿는다', () => {
    const front = kitchenFront();
    expect(isCircleBlocked(front.x, front.z, 0.4)).toBe(false);
    expect(isNearKitchen(front.x, front.z)).toBe(true);
    const pot = kitchenPotPoint();
    expect(isNearKitchen(pot.x + COOK_RANGE + 0.1, pot.z)).toBe(false);
    const s = 0.25;
    const key = (x: number, z: number) => `${Math.round(x / s)},${Math.round(z / s)}`;
    const seen = new Set([key(0, 4)]);
    const q = [{ x: 0, z: 4 }];
    let found = false;
    while (q.length) {
      const c = q.shift()!;
      if (Math.hypot(c.x - front.x, c.z - front.z) < 0.3) {
        found = true;
        break;
      }
      for (const [dx, dz] of [[s, 0], [-s, 0], [0, s], [0, -s]]) {
        const n = { x: c.x + dx, z: c.z + dz };
        const k = key(n.x, n.z);
        if (seen.has(k) || isCircleBlocked(n.x, n.z)) continue;
        seen.add(k);
        q.push(n);
      }
    }
    expect(found).toBe(true);
  });

  it('길·채집 장소·주민 산책 구역·처음 자리·집 입구와 떨어져 있고, 장소 이름이 "모닥불 부엌"', () => {
    for (const c of KITCHEN_COLLIDERS) {
      for (const p of PATHS) expect(distanceToPolyline({ x: c.x, z: c.z }, p.points, p.closed), p.id).toBeGreaterThan(p.width / 2 + 0.8);
      for (const g of GATHER_SPOTS.filter((g) => !g.space)) expect(circleOverlapsCollider(g.x, g.z, 1.2, c), g.id).toBe(false);
    }
    for (const v of VILLAGERS) expect(Math.hypot(KITCHEN.x - v.home.x, KITCHEN.z - v.home.z), v.id).toBeGreaterThan(v.wanderRadius + 1);
    for (const p of SPAWN_POINTS) expect(Math.hypot(KITCHEN.x - p.x, KITCHEN.z - p.z)).toBeGreaterThan(3);
    expect(Math.hypot(KITCHEN.x - HOME_GATE.x, KITCHEN.z - HOME_GATE.z)).toBeGreaterThan(4);
    expect(findPlaceAt(KITCHEN.x, KITCHEN.z)?.name).toBe('모닥불 부엌');
  });
});
