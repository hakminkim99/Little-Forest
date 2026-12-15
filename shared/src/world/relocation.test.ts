import { describe, expect, it } from 'vitest';
import { PLAYER_RADIUS, WORLD } from '../constants';
import { GATHER_SPOTS } from '../data/activities';
import { VILLAGERS } from '../data/villagers';
import { distanceToPolyline } from '../math';
import { isCircleBlocked, WORLD_COLLIDERS, circleOverlapsCollider } from './colliders';
import { isVillagePosition } from './interior';
import { COAST_TRAIL, DECOR, PATHS, ROUTE_PATHS, findPlaceAt } from './layout';
import { LEGACY_MINE_ENTRANCE, MINE_ENTRANCE, MINE_ENTRANCE_COLLIDER, isAtMineEntrance, mineDoorstep } from './mine';
import { ADVENTURE_GATE, ADVENTURE_GATE_COLLIDERS, LEGACY_ADVENTURE_GATE, adventureDoorstep, isAtAdventureGate } from './adventure';
import { SMITHY } from './smithy';
import { WORLD_PROPS } from './props';

/** (start)에서 걸어서 갈 수 있는 격자 칸 (0.5 간격 BFS, 마을 충돌 기준) */
function walkableFrom(start: { x: number; z: number }): { x: number; z: number }[] {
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
      if (seen.has(k) || !isVillagePosition(n.x, n.z) || isCircleBlocked(n.x, n.z)) continue;
      seen.add(k);
      queue.push(n);
      out.push(n);
    }
  }
  return out;
}

describe('광산·모험의 숲 입구 옮기기 (업데이트 14)', () => {
  const cells = walkableFrom({ x: 0, z: 7 });
  const reachable = (p: { x: number; z: number }) => cells.some((c) => Math.hypot(c.x - p.x, c.z - p.z) < 0.5);

  it('두 입구 모두 넓어진 바깥 땅(예전 섬 가장자리 바깥)에 있다', () => {
    expect(Math.hypot(MINE_ENTRANCE.x, MINE_ENTRANCE.z)).toBeGreaterThan(WORLD.CORE_RADIUS);
    expect(Math.hypot(ADVENTURE_GATE.x, ADVENTURE_GATE.z)).toBeGreaterThan(WORLD.CORE_RADIUS);
    // 광산은 서쪽, 모험의 숲은 북서쪽
    expect(MINE_ENTRANCE.x).toBeLessThan(-30);
    expect(ADVENTURE_GATE.x).toBeLessThan(-20);
    expect(ADVENTURE_GATE.z).toBeLessThan(-20);
  });

  it('광장에서 광산 굴 앞과 모험의 숲 아치 앞까지 걸어서 갈 수 있다', () => {
    expect(reachable(mineDoorstep())).toBe(true);
    expect(reachable(adventureDoorstep())).toBe(true);
  });

  it('광산 길은 주민 마을 길에서 갈라져 굴 앞까지, 한 갈래는 섬 둘레길에 닿는다', () => {
    const toVillagers = PATHS.find((p) => p.id === 'to-villagers')!;
    const road = ROUTE_PATHS.find((p) => p.id === 'to-mine')!;
    const branch = ROUTE_PATHS.find((p) => p.id === 'mine-to-coast')!;
    expect(distanceToPolyline(road.points[0], toVillagers.points)).toBeLessThan(0.05);
    expect(Math.hypot(branch.points.at(-1)!.x, branch.points.at(-1)!.z)).toBeCloseTo(COAST_TRAIL.radius, 1);
    expect(distanceToPolyline(branch.points[0], road.points)).toBeLessThan(0.1);
    // 새 길 위에는 충돌체(나무·바위·건물·소품)가 없다
    for (const p of ROUTE_PATHS) {
      for (let i = 0; i <= 40; i++) {
        const t = i / 40;
        const seg = Math.min(p.points.length - 2, Math.floor(t * (p.points.length - 1)));
        const f = t * (p.points.length - 1) - seg;
        const a = p.points[seg];
        const b = p.points[seg + 1];
        const x = a.x + (b.x - a.x) * f;
        const z = a.z + (b.z - a.z) * f;
        expect(isCircleBlocked(x, z, PLAYER_RADIUS), `${p.id} ${x.toFixed(2)},${z.toFixed(2)}`).toBe(false);
      }
    }
  });

  it('대장간은 광산 길 가까이 (광석 캐고 바로 장비 만들러 갈 수 있다)', () => {
    const road = ROUTE_PATHS.find((p) => p.id === 'to-mine')!;
    expect(distanceToPolyline(SMITHY, road.points)).toBeLessThan(10);
  });

  it('입구 근처에는 채집 장소·주민 산책 범위·다른 소품이 겹치지 않는다', () => {
    for (const s of GATHER_SPOTS.filter((g) => !g.space)) {
      expect(circleOverlapsCollider(s.x, s.z, 0.6, MINE_ENTRANCE_COLLIDER)).toBe(false);
      expect(Math.hypot(s.x - mineDoorstep().x, s.z - mineDoorstep().z)).toBeGreaterThan(1.5);
      for (const c of ADVENTURE_GATE_COLLIDERS) expect(circleOverlapsCollider(s.x, s.z, 0.6, c)).toBe(false);
    }
    for (const v of VILLAGERS) {
      expect(Math.hypot(v.home.x - mineDoorstep().x, v.home.z - mineDoorstep().z)).toBeGreaterThan(v.wanderRadius + 2);
      expect(Math.hypot(v.home.x - ADVENTURE_GATE.x, v.home.z - ADVENTURE_GATE.z)).toBeGreaterThan(v.wanderRadius + 2);
    }
    for (const d of DECOR) {
      expect(circleOverlapsCollider(d.x, d.z, 0.3, MINE_ENTRANCE_COLLIDER), d.id).toBe(false);
      expect(Math.hypot(d.x - ADVENTURE_GATE.x, d.z - ADVENTURE_GATE.z), d.id).toBeGreaterThan(2);
    }
    // 아치 앞에서 둘레길까지 막힌 곳이 없다
    for (let g = 0; g <= 2.4; g += 0.3) {
      const p = adventureDoorstep(g);
      expect(isCircleBlocked(p.x, p.z), `${g}`).toBe(false);
    }
  });

  it('예전 입구 자리는 이제 그냥 빈 땅: 그 근처에 저장된 위치로 들어와도 막히지 않고, 입구 버튼도 뜨지 않는다', () => {
    for (const old of [LEGACY_MINE_ENTRANCE, LEGACY_ADVENTURE_GATE]) {
      expect(isVillagePosition(old.x, old.z)).toBe(true);
      expect(isCircleBlocked(old.x, old.z)).toBe(false);
      expect(isAtMineEntrance(old.x, old.z)).toBe(false);
      expect(isAtAdventureGate(old.x, old.z)).toBe(false);
    }
    // 예전 광산 앞(나왔을 때 서던 자리)도 마찬가지
    expect(isCircleBlocked(-21.7, -4.3)).toBe(false);
  });

  it('지금 있는 곳 이름: 새 입구는 기존 장소 이름과 겹치지 않는다 (주민 마을·대장간으로 잘못 뜨지 않는다)', () => {
    expect(findPlaceAt(mineDoorstep().x, mineDoorstep().z)?.id ?? null).toBe(null);
    expect(findPlaceAt(adventureDoorstep().x, adventureDoorstep().z)?.id ?? 'pineHill').toBe('pineHill');
  });

  it('나무는 빼기만 했다: 새 길·입구에 걸리던 3그루만 빠지고 나머지는 예전 id 그대로', () => {
    expect(WORLD_PROPS.props.length).toBe(256);
    for (const id of ['pineTree-156', 'pineTree-165', 'pineTree-202']) expect(WORLD_PROPS.props.some((p) => p.id === id)).toBe(false);
    // 마지막 소품 id 는 예전과 같다 (뒤에 새로 생긴 것이 없음)
    expect(WORLD_PROPS.props.at(-1)!.id).toBe('bush-258');
    expect(WORLD_COLLIDERS).toContain(MINE_ENTRANCE_COLLIDER);
  });
});
