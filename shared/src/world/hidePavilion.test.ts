import { describe, expect, it } from 'vitest';
import { distanceToPolyline } from '../math';
import { GATHER_SPOTS } from '../data/activities';
import { VILLAGERS } from '../data/villagers';
import { circleOverlapsCollider, isCircleBlocked, WORLD_COLLIDERS } from './colliders';
import { BUILDINGS, HOME_GATE, PATHS, PLACES } from './layout';
import { mineEntrancePoint } from './mine';
import { adventureGatePoint } from './adventure';
import { SPAWN_POINTS } from './spawn';
import { SMITHY_COLLIDERS } from './smithy';
import { HIDE_GATE_RANGE, HIDE_PAVILION, HIDE_PAVILION_COLLIDERS, hideDoorstep, hidePavilionGatePoint, isAtHideGate } from './hidePavilion';

const duri = VILLAGERS.find((v) => v.id === 'duri')!;

describe('숨바꼭질 정자 자리 (업데이트 20-C)', () => {
  it('기둥 네 개가 마을 충돌 목록에 있고 다른 것과 겹치지 않는다', () => {
    expect(HIDE_PAVILION_COLLIDERS).toHaveLength(4);
    for (const c of HIDE_PAVILION_COLLIDERS) expect(WORLD_COLLIDERS).toContain(c);
    const others = WORLD_COLLIDERS.filter((c) => !HIDE_PAVILION_COLLIDERS.includes(c));
    for (const c of HIDE_PAVILION_COLLIDERS) {
      const r = c.type === 'circle' ? c.r : Math.hypot(c.hw, c.hd);
      expect(isCircleBlocked(c.x, c.z, r + 0.3, others), JSON.stringify(c)).toBe(false);
    }
  });

  it('정자 안·문 앞은 걸을 수 있고, 기둥 사이로 드나들 수 있다', () => {
    const g = hidePavilionGatePoint();
    expect(isCircleBlocked(g.x, g.z, 0.5)).toBe(false);
    const step = hideDoorstep();
    expect(isCircleBlocked(step.x, step.z, 0.5)).toBe(false);
    expect(isAtHideGate(g.x, g.z)).toBe(true);
    expect(isAtHideGate(step.x, step.z, HIDE_GATE_RANGE + 1)).toBe(true);
    expect(isAtHideGate(g.x + 6, g.z)).toBe(false);
  });

  it('마을 가운데(광장)에서 정자까지 걸어서 닿는다', () => {
    const s = 0.25;
    const key = (x: number, z: number) => `${Math.round(x / s)},${Math.round(z / s)}`;
    const target = hidePavilionGatePoint();
    const seen = new Set([key(0, 4)]);
    const q = [{ x: 0, z: 4 }];
    let found = false;
    while (q.length) {
      const c = q.shift()!;
      if (Math.hypot(c.x - target.x, c.z - target.z) < 0.3) {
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

  it('길·건물·채집 장소·다른 주민·입구·처음 자리와 떨어져 있다', () => {
    const p = { x: HIDE_PAVILION.x, z: HIDE_PAVILION.z };
    for (const path of PATHS) expect(distanceToPolyline(p, path.points, path.closed), path.id).toBeGreaterThan(path.width / 2 + 2);
    for (const g of GATHER_SPOTS.filter((g) => !g.space)) expect(Math.hypot(g.x - p.x, g.z - p.z), g.id).toBeGreaterThan(3.5);
    for (const b of BUILDINGS) expect(Math.hypot(b.x - p.x, b.z - p.z), b.id).toBeGreaterThan(8);
    expect(Math.hypot(HOME_GATE.x - p.x, HOME_GATE.z - p.z)).toBeGreaterThan(8);
    for (const c of SMITHY_COLLIDERS) expect(circleOverlapsCollider(p.x, p.z, 3, c)).toBe(false);
    const mine = mineEntrancePoint();
    const adv = adventureGatePoint();
    expect(Math.hypot(mine.x - p.x, mine.z - p.z)).toBeGreaterThan(8);
    expect(Math.hypot(adv.x - p.x, adv.z - p.z)).toBeGreaterThan(8);
    for (const s of SPAWN_POINTS) expect(Math.hypot(s.x - p.x, s.z - p.z)).toBeGreaterThan(4);
    for (const pl of PLACES.filter((pl) => pl.id !== 'hidePavilion')) expect(Math.hypot(pl.x - p.x, pl.z - p.z), pl.id).toBeGreaterThan(pl.radius + 2);
    expect(PLACES.some((pl) => pl.id === 'hidePavilion')).toBe(true);
  });

  it('두리는 정자 앞에 서 있고, 정자 문·문 앞을 막지 않는다', () => {
    expect([duri.name, duri.species, duri.scale]).toEqual(['두리', 'raccoon', 0.8]);
    const g = hidePavilionGatePoint();
    const step = hideDoorstep();
    expect(Math.hypot(duri.home.x - g.x, duri.home.z - g.z)).toBeGreaterThan(duri.wanderRadius + 1.2);
    expect(Math.hypot(duri.home.x - step.x, duri.home.z - step.z)).toBeGreaterThan(duri.wanderRadius + 0.9);
    expect(Math.hypot(duri.home.x - g.x, duri.home.z - g.z)).toBeLessThan(5);
    expect(isCircleBlocked(duri.home.x, duri.home.z, 0.5)).toBe(false);
    for (const a of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
      expect(isCircleBlocked(duri.home.x + Math.cos(a) * duri.wanderRadius, duri.home.z + Math.sin(a) * duri.wanderRadius, 0.4)).toBe(false);
    }
    for (const o of VILLAGERS) if (o !== duri) expect(Math.hypot(duri.home.x - o.home.x, duri.home.z - o.home.z), o.id).toBeGreaterThan(duri.wanderRadius + o.wanderRadius);
  });
});
