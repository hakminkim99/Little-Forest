import { describe, expect, it } from 'vitest';
import { distanceToPolyline } from '../math';
import { GATHER_SPOTS } from '../data/activities';
import { VILLAGERS } from '../data/villagers';
import { SMITH_ID, SMITH_RANGE } from '../data/equipment';
import { circleOverlapsCollider, isCircleBlocked, WORLD_COLLIDERS } from './colliders';
import { HOME_GATE, PATHS } from './layout';
import { mineEntrancePoint } from './mine';
import { adventureGatePoint } from './adventure';
import { SPAWN_POINTS } from './spawn';
import { SMITHY, SMITHY_COLLIDERS, smithyFront } from './smithy';

const smith = VILLAGERS.find((v) => v.id === SMITH_ID)!;

describe('뚝딱의 대장간 자리 (업데이트 8-3C)', () => {
  it('뚝딱은 비버, 모루 앞에 선다', () => {
    expect([smith.name, smith.species, smith.emoji]).toEqual(['뚝딱', 'beaver', '🦫']);
    const front = smithyFront();
    expect(Math.hypot(smith.home.x - front.x, smith.home.z - front.z)).toBeLessThan(0.05);
  });
  it('화덕·모루·작업대가 마을 충돌 목록에 있고 서로 다른 것과 겹치지 않는다', () => {
    for (const c of SMITHY_COLLIDERS) expect(WORLD_COLLIDERS).toContain(c);
    const others = WORLD_COLLIDERS.filter((c) => !SMITHY_COLLIDERS.includes(c));
    for (const c of SMITHY_COLLIDERS) {
      const r = c.type === 'circle' ? c.r : Math.hypot(c.hw, c.hd);
      expect(isCircleBlocked(c.x, c.z, r + 0.3, others), JSON.stringify(c)).toBe(false);
    }
  });
  it('뚝딱이 서는 자리·산책 구역은 걸을 수 있고, 마을 가운데에서 걸어서 닿는다', () => {
    expect(isCircleBlocked(smith.home.x, smith.home.z, 0.5)).toBe(false);
    for (const a of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
      expect(isCircleBlocked(smith.home.x + Math.cos(a) * smith.wanderRadius * 0.5, smith.home.z + Math.sin(a) * smith.wanderRadius * 0.5)).toBe(false);
    }
    // 격자 BFS (0.25 간격)
    const s = 0.25;
    const key = (x: number, z: number) => `${Math.round(x / s)},${Math.round(z / s)}`;
    const seen = new Set([key(0, 4)]);
    const q = [{ x: 0, z: 4 }];
    let found = false;
    while (q.length) {
      const c = q.shift()!;
      if (Math.hypot(c.x - smith.home.x, c.z - smith.home.z) < 0.3) {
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
  it('길·광산 굴 입구·모험의 숲 입구·채집 장소·다른 주민·처음 자리와 떨어져 있다', () => {
    for (const c of SMITHY_COLLIDERS) {
      for (const p of PATHS) expect(distanceToPolyline({ x: c.x, z: c.z }, p.points, p.closed), p.id).toBeGreaterThan(p.width / 2 + 0.8);
      for (const g of GATHER_SPOTS.filter((g) => !g.space)) expect(circleOverlapsCollider(g.x, g.z, 1.2, c), g.id).toBe(false);
    }
    const mine = mineEntrancePoint();
    expect(Math.hypot(smith.home.x - mine.x, smith.home.z - mine.z)).toBeGreaterThan(SMITH_RANGE + 1);
    const gate = adventureGatePoint();
    expect(Math.hypot(SMITHY.x - gate.x, SMITHY.z - gate.z)).toBeGreaterThan(8);
    for (const o of VILLAGERS) if (o !== smith) expect(Math.hypot(smith.home.x - o.home.x, smith.home.z - o.home.z), o.id).toBeGreaterThan(smith.wanderRadius + o.wanderRadius);
    expect(Math.hypot(smith.home.x - HOME_GATE.x, smith.home.z - HOME_GATE.z)).toBeGreaterThan(smith.wanderRadius + 3);
    for (const p of SPAWN_POINTS) expect(Math.hypot(smith.home.x - p.x, smith.home.z - p.z)).toBeGreaterThan(1.4);
    const near = GATHER_SPOTS.filter((g) => !g.space && Math.hypot(g.x - smith.home.x, g.z - smith.home.z) < smith.wanderRadius + 1);
    expect(near.length).toBeLessThanOrEqual(3);
  });
});
