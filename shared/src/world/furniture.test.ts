import { describe, expect, it } from 'vitest';
import { PLAYER_RADIUS } from '../constants';
import { localToWorld, type Vec2 } from '../math';
import { MovementPredictor } from '../net/prediction';
import { INPUT_DT } from '../net/protocol';
import { resolveCollisions, stepMovement } from '../movement/stepMovement';
import { circleOverlapsCollider, WORLD_COLLIDERS, type Collider } from './colliders';
import {
  FURNITURE_SPECS,
  HOUSE_DOOR_RANGE,
  HOUSE_FURNITURE,
  HOUSE_INTERIORS,
  INTERIOR_OPENINGS,
  INTERIOR_ROOM,
  alongWall,
  furnitureCollider,
  getHouseInterior,
  interiorSpawnFor,
  isAtInteriorDoor,
  movementOptionsFor,
  type FurnitureKind,
  type FurniturePiece,
  type HouseInterior,
  type InteriorWall,
} from './interior';

const HALF_W = INTERIOR_ROOM.width / 2;
const HALF_D = INTERIOR_ROOM.depth / 2;
const WALL_KINDS: readonly FurnitureKind[] = ['wallClock', 'wallShelf'];
/** 큰 가구 (꼭 부딪혀야 하는 것) */
const SOLID_KINDS: readonly FurnitureKind[] = ['bed', 'wardrobe', 'sofa', 'coffeeTable', 'desk', 'chair', 'bookshelf', 'diningTable', 'kitchenShelf'];

/** 허용하는 스침 (5 mm) */
const PENETRATION_TOLERANCE = 0.005;

const sky = getHouseInterior('house-sky')!;
const peach = getHouseInterior('house-peach')!;

/** 가구 바닥 사각형 (방 로컬, 축 정렬 — 가구는 90° 단위로만 돌린다) */
function footprint(p: FurniturePiece) {
  const quarter = Math.round(p.rotY / (Math.PI / 2));
  const swap = Math.abs(quarter) % 2 === 1;
  const hw = (swap ? p.depth : p.width) / 2;
  const hd = (swap ? p.width : p.depth) / 2;
  return { minX: p.x - hw, maxX: p.x + hw, minZ: p.z - hd, maxZ: p.z + hd };
}

/** 이 자리에 캐릭터(반지름 r)가 설 수 있는지 (방 안 + 벽·가구와 겹치지 않음) */
function standable(h: HouseInterior, x: number, z: number, r = PLAYER_RADIUS): boolean {
  const b = h.bounds;
  if (x < b.minX + r || x > b.maxX - r || z < b.minZ + r || z > b.maxZ - r) return false;
  return !h.colliders.some((c) => circleOverlapsCollider(x, z, r, c));
}

/** 서 있을 수 있는 칸을 이어 붙인 덩어리들 (넓이 큰 순, m²) */
function regions(h: HouseInterior, r: number, step = 0.05): number[] {
  const nx = Math.round(INTERIOR_ROOM.width / step);
  const nz = Math.round(INTERIOR_ROOM.depth / step);
  const ok = (i: number, k: number) => standable(h, h.bounds.minX + (i + 0.5) * step, h.bounds.minZ + (k + 0.5) * step, r);
  const seen = new Uint8Array(nx * nz);
  const sizes: number[] = [];
  for (let i = 0; i < nx; i++) {
    for (let k = 0; k < nz; k++) {
      if (seen[i * nz + k] || !ok(i, k)) continue;
      let n = 0;
      const stack = [[i, k]];
      seen[i * nz + k] = 1;
      while (stack.length) {
        const [a, b] = stack.pop()!;
        n++;
        for (const [da, db] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ]) {
          const A = a + da;
          const B = b + db;
          if (A < 0 || B < 0 || A >= nx || B >= nz || seen[A * nz + B] || !ok(A, B)) continue;
          seen[A * nz + B] = 1;
          stack.push([A, B]);
        }
      }
      sizes.push(n * step * step);
    }
  }
  return sizes.sort((a, b) => b - a);
}

/** 방 로컬 → 월드 */
const world = (h: HouseInterior, x: number, z: number): Vec2 => ({ x: h.origin.x + x, z: h.origin.z + z });

/** 목표 지점으로 똑바로 걷는다 (서버와 같은 단위). 도착하면 걸음 수, 못 가면 -1 */
function walkTo(h: HouseInterior, from: Vec2, to: Vec2, maxSteps = 400): { at: Vec2; steps: number } {
  let p = { ...from };
  for (let i = 0; i < maxSteps; i++) {
    const dx = to.x - p.x;
    const dz = to.z - p.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.12) return { at: p, steps: i };
    const s = Math.min(1, d / (4.2 * INPUT_DT));
    p = stepMovement(p, { x: (dx / d) * s, z: (dz / d) * s }, INPUT_DT, movementOptionsFor(h.id));
  }
  return { at: p, steps: -1 };
}

describe('가구 배치', () => {
  it('두 집 모두 침대·협탁·옷장·소파·탁자·책장·책상·의자·식탁·주방 선반·화분·조명·러그·벽 장식이 있다', () => {
    const required: FurnitureKind[] = ['bed', 'nightstand', 'wardrobe', 'sofa', 'coffeeTable', 'bookshelf', 'desk', 'chair', 'diningTable', 'kitchenShelf', 'plant', 'smallPlant', 'tableLamp', 'rug'];
    for (const h of [sky, peach]) {
      const kinds = new Set(h.furniture.map((f) => f.kind));
      for (const k of required) expect(kinds.has(k), `${h.id}: ${k}`).toBe(true);
      expect(h.furniture.some((f) => WALL_KINDS.includes(f.kind)), `${h.id}: 벽 장식`).toBe(true);
      // 의자: 책상 1 + 식탁 2
      expect(h.furniture.filter((f) => f.kind === 'chair')).toHaveLength(3);
    }
    // 복숭아색 집: 꽃병·스탠드 조명
    expect(peach.furniture.some((f) => f.kind === 'vase')).toBe(true);
    expect(peach.furniture.some((f) => f.kind === 'floorLamp')).toBe(true);
  });

  for (const h of [sky, peach]) {
    it(`${h.id}: 모든 가구가 방(10×8) 안에 있고, 벽걸이는 벽 안쪽 면에 붙어 있다`, () => {
      for (const f of h.furniture) {
        if (WALL_KINDS.includes(f.kind)) {
          // 벽걸이: 자리 = 벽 안쪽 면 위의 점, 앞(+z)이 방 안쪽을 향한다
          const onWall = Math.abs(Math.abs(f.x) - HALF_W) < 1e-6 || Math.abs(Math.abs(f.z) - HALF_D) < 1e-6;
          expect(onWall, f.id).toBe(true);
          expect(f.y, f.id).toBeGreaterThan(1.2);
          const front = localToWorld(f.x, f.z, f.rotY, 0, f.depth);
          expect(Math.abs(front.x) <= HALF_W && Math.abs(front.z) <= HALF_D, f.id).toBe(true);
          continue;
        }
        const fp = footprint(f);
        expect(fp.minX, f.id).toBeGreaterThanOrEqual(-HALF_W - 1e-6);
        expect(fp.maxX, f.id).toBeLessThanOrEqual(HALF_W + 1e-6);
        expect(fp.minZ, f.id).toBeGreaterThanOrEqual(-HALF_D - 1e-6);
        expect(fp.maxZ, f.id).toBeLessThanOrEqual(HALF_D + 1e-6);
        // 90° 단위로만 돌린다 (벽과 나란히)
        expect(Math.abs(f.rotY / (Math.PI / 2) - Math.round(f.rotY / (Math.PI / 2))), f.id).toBeLessThan(1e-9);
      }
    });

    it(`${h.id}: 부딪히는 가구끼리 서로 파고들지 않는다`, () => {
      const solid = h.furniture.filter((f) => f.solid);
      for (let i = 0; i < solid.length; i++) {
        for (let j = i + 1; j < solid.length; j++) {
          const a = footprint(solid[i]);
          const b = footprint(solid[j]);
          const overlap = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX) > 1e-3 && Math.min(a.maxZ, b.maxZ) - Math.max(a.minZ, b.minZ) > 1e-3;
          // 둥근 탁자는 사각형으로 넉넉히 잡아도 겹치지 않는다
          expect(overlap, `${solid[i].id} ↔ ${solid[j].id}`).toBe(false);
        }
      }
    });

    it(`${h.id}: 키 큰 가구는 창문·액자를 가리지 않는다`, () => {
      for (const f of h.furniture) {
        if (f.y !== 0 || WALL_KINDS.includes(f.kind)) continue;
        const fp = footprint(f);
        for (const o of INTERIOR_OPENINGS) {
          if (f.height <= o.y - o.height / 2) continue; // 창문 아래까지만 오는 낮은 가구는 괜찮다
          const near: Record<InteriorWall, boolean> = {
            back: fp.minZ < -HALF_D + 0.35,
            front: fp.maxZ > HALF_D - 0.35,
            left: fp.minX < -HALF_W + 0.35,
            right: fp.maxX > HALF_W - 0.35,
          };
          if (!near[o.wall]) continue;
          const lo = Math.min(alongWall(o.wall, fp.minX, fp.minZ), alongWall(o.wall, fp.maxX, fp.maxZ));
          const hi = Math.max(alongWall(o.wall, fp.minX, fp.minZ), alongWall(o.wall, fp.maxX, fp.maxZ));
          const c = alongWall(o.wall, o.x, o.z);
          const covers = hi > c - o.width / 2 && lo < c + o.width / 2;
          expect(covers, `${f.id} 가 ${o.wall} 벽 ${o.kind} 를 가림`).toBe(false);
        }
      }
    });

    it(`${h.id}: 현관문 앞·들어온 자리는 비어 있고, 들어온 자리에서 현관까지 막힘없이 걸어간다`, () => {
      // 현관문에서 나가기 범위 + 여유 안에 부딪히는 가구가 없다
      for (const c of h.colliders.filter((c) => c.tag === 'furniture')) {
        expect(circleOverlapsCollider(h.door.x, h.door.z, HOUSE_DOOR_RANGE + 0.6, c)).toBe(false);
      }
      // 여러 명이 들어와 서는 모든 자리
      const taken: Vec2[] = [];
      for (let i = 0; i < 5; i++) {
        const p = interiorSpawnFor(h, taken);
        expect(standable(h, p.x, p.z), `들어온 자리 ${i}`).toBe(true);
        const back = walkTo(h, p, { x: h.door.x, z: h.door.z - 0.6 });
        expect(back.steps, `들어온 자리 ${i} → 현관`).toBeGreaterThanOrEqual(0);
        expect(isAtInteriorDoor(h, back.at.x, back.at.z)).toBe(true);
        taken.push(p);
      }
    });
  }

  it('두 집의 배치·모양이 서로 다르다', () => {
    const key = (h: HouseInterior) => h.furniture.map((f) => `${f.kind}@${f.x},${f.z},${f.rotY.toFixed(2)}`).join(';');
    expect(key(sky)).not.toBe(key(peach));
    const pick = (h: HouseInterior, k: FurnitureKind) => h.furniture.find((f) => f.kind === k)!;
    for (const k of ['bed', 'sofa', 'desk', 'wardrobe', 'bookshelf', 'kitchenShelf', 'diningTable'] as const) {
      const a = pick(sky, k);
      const b = pick(peach, k);
      expect(a.x !== b.x || a.z !== b.z || a.rotY !== b.rotY, `${k} 자리`).toBe(true);
    }
    // 하늘색 집은 네모 탁자, 복숭아색 집은 둥근 탁자
    expect(pick(sky, 'diningTable').shape).toBe('box');
    expect(pick(peach, 'diningTable').shape).toBe('round');
    expect(pick(sky, 'coffeeTable').shape).toBe('box');
    expect(pick(peach, 'coffeeTable').shape).toBe('round');
  });
});

describe('가구 충돌체 = 보이는 가구', () => {
  for (const h of [sky, peach]) {
    it(`${h.id}: 부딪히는 가구마다 바닥 크기 그대로의 충돌체가 하나씩, 장식·러그는 없음`, () => {
      const furnitureColliders = h.colliders.filter((c) => c.tag === 'furniture');
      const solid = h.furniture.filter((f) => f.solid);
      expect(furnitureColliders).toHaveLength(solid.length);
      expect(h.colliders.filter((c) => c.tag === 'wall')).toHaveLength(4);
      for (const k of SOLID_KINDS) expect(FURNITURE_SPECS[k].solid, k).toBe(true);
      for (const k of ['smallPlant', 'vase', 'tableLamp', 'rug', 'wallClock', 'wallShelf'] as const) expect(FURNITURE_SPECS[k].solid, k).toBe(false);
      solid.forEach((f, i) => {
        const c = furnitureColliders[i];
        expect(c).toEqual(furnitureCollider(f, h.origin));
        expect(c.x).toBeCloseTo(h.origin.x + f.x, 9);
        expect(c.z).toBeCloseTo(h.origin.z + f.z, 9);
        if (c.type === 'box') {
          expect(c.hw).toBeCloseTo(f.width / 2, 9);
          expect(c.hd).toBeCloseTo(f.depth / 2, 9);
          expect(c.rotY).toBe(f.rotY);
        } else {
          expect(f.shape).toBe('round');
          expect(c.r).toBeCloseTo(f.width / 2, 9);
        }
      });
    });
  }

  it('같은 데이터를 쓰므로 서버 이동 규칙에 가구가 들어 있고, 마을 충돌체에는 섞이지 않는다', () => {
    for (const h of HOUSE_INTERIORS) expect(movementOptionsFor(h.id).colliders).toBe(h.colliders);
    expect(WORLD_COLLIDERS.some((c) => c.tag === 'furniture')).toBe(false);
    expect(movementOptionsFor('')).toEqual({});
    expect(Object.keys(HOUSE_FURNITURE).sort()).toEqual(HOUSE_INTERIORS.map((h) => h.id).sort());
  });
});

describe('가구 충돌', () => {
  const checks: [HouseInterior, FurnitureKind][] = [];
  for (const h of [sky, peach]) for (const k of ['bed', 'sofa', 'wardrobe', 'desk', 'bookshelf', 'diningTable', 'chair', 'coffeeTable', 'kitchenShelf'] as const) checks.push([h, k]);

  for (const [h, kind] of checks) {
    it(`${h.id}: ${kind} — 어느 쪽에서 다가가도 통과하지 못하고, 앞에 멈춰 선다`, () => {
      const pieces = h.furniture.filter((f) => f.kind === kind && f.solid);
      expect(pieces.length).toBeGreaterThan(0);
      const furnitureColliders = h.colliders.filter((o) => o.tag === 'furniture');
      for (const piece of pieces) {
        const c = furnitureCollider(piece, h.origin)!;
        const fp = footprint(piece);
        let tried = 0;
        let touched = 0;
        // 가구 둘레의 설 수 있는 자리마다, 가구의 가장 가까운 점을 향해 똑바로 걷는다
        for (let x = fp.minX - 1.4; x <= fp.maxX + 1.4; x += 0.2) {
          for (let z = fp.minZ - 1.4; z <= fp.maxZ + 1.4; z += 0.2) {
            const start = world(h, x, z);
            if (!standable(h, start.x, start.z)) continue;
            const nx = Math.max(fp.minX, Math.min(fp.maxX, x));
            const nz = Math.max(fp.minZ, Math.min(fp.maxZ, z));
            const len = Math.hypot(nx - x, nz - z);
            if (len > 1.4) continue;
            tried++;
            let p = start;
            for (let i = 0; i < 20; i++) {
              p = stepMovement(p, { x: (nx - x) / len, z: (nz - z) / len }, INPUT_DT, movementOptionsFor(h.id));
              // 한 걸음도 가구 안으로 들어가지 않는다 (이 가구도, 옆 가구에 밀려 다른 가구로도).
              // 밀어내기는 기존 이동 규칙(4번 반복) 그대로라, 좁은 틈 모서리에서 몇 mm 스치는 것까지만 허용
              for (const o of furnitureColliders) {
                expect(circleOverlapsCollider(p.x, p.z, PLAYER_RADIUS - PENETRATION_TOLERANCE, o), `${piece.id} 쪽으로 걷다 통과 (${x.toFixed(1)},${z.toFixed(1)})`).toBe(false);
              }
            }
            // 이 가구에 닿아서 멈췄다 (다른 가구가 먼저 막은 경우는 세지 않음)
            if (circleOverlapsCollider(p.x, p.z, PLAYER_RADIUS + 0.02, c)) touched++;
          }
        }
        expect(tried, `${piece.id}: 다가가 본 자리 수`).toBeGreaterThan(5);
        expect(touched, `${piece.id}: 닿아서 멈춘 수`).toBeGreaterThan(0);
        // 가구 안쪽은 어디에도 설 수 없다
        expect(standable(h, h.origin.x + piece.x, h.origin.z + piece.z)).toBe(false);
      }
    });
  }

  for (const h of [sky, peach]) {
    it(`${h.id}: 가구 사이 통로 — 서 있을 수 있는 곳이 한 덩어리 (갇히는 곳 없음), 몸이 조금 커도(+0.1) 한 덩어리 (빠듯한 틈 없음)`, () => {
      const normal = regions(h, PLAYER_RADIUS);
      expect(normal).toHaveLength(1);
      // 방(10×8) 안에서 걸어 다닐 수 있는 넓이가 넉넉하다
      expect(normal[0]).toBeGreaterThan(40);
      const wider = regions(h, PLAYER_RADIUS + 0.1);
      expect(wider).toHaveLength(1);
    });

    it(`${h.id}: 가구 모서리를 스치며 지나가도 끼지 않고 미끄러져 지나간다`, () => {
      let tried = 0;
      const solids = h.colliders.filter((c): c is Extract<Collider, { type: 'box' }> => c.tag === 'furniture' && c.type === 'box');
      for (const c of solids) {
        for (const sx of [-1, 1]) {
          for (const sz of [-1, 1]) {
            // 모서리 (월드)
            const corner = localToWorld(c.x, c.z, c.rotY, sx * c.hw, sz * c.hd);
            const along = [
              { n: localToWorld(0, 0, c.rotY, sx, 0), t: localToWorld(0, 0, c.rotY, 0, sz) },
              { n: localToWorld(0, 0, c.rotY, 0, sz), t: localToWorld(0, 0, c.rotY, sx, 0) },
            ];
            for (const { n, t } of along) {
              // 면에서 반지름보다 0.1 덜 떨어진 채(살짝 걸치게) 모서리 쪽으로 걸어 모서리를 지나친다
              const off = PLAYER_RADIUS - 0.1;
              const start = { x: corner.x + n.x * off - t.x * 1.2, z: corner.z + n.z * off - t.z * 1.2 };
              const goal = { x: corner.x + n.x * off + t.x * 1.2, z: corner.z + n.z * off + t.z * 1.2 };
              // 이 가구만 없으면 막힘없는 길에서만 확인 (다른 가구·벽이 있는 곳은 건너뜀)
              const others = h.colliders.filter((o) => o !== c);
              const clear = Array.from({ length: 25 }, (_, i) => i / 24).every((s) => {
                const x = start.x + (goal.x - start.x) * s;
                const z = start.z + (goal.z - start.z) * s;
                const b = h.bounds;
                return x > b.minX + PLAYER_RADIUS + 0.15 && x < b.maxX - PLAYER_RADIUS - 0.15 && z > b.minZ + PLAYER_RADIUS + 0.15 && z < b.maxZ - PLAYER_RADIUS - 0.15 && !others.some((o) => circleOverlapsCollider(x, z, PLAYER_RADIUS + 0.15, o));
              });
              if (!clear) continue;
              tried++;
              let p = resolveCollisions(start, PLAYER_RADIUS, h.colliders, h.bounds);
              for (let i = 0; i < 40; i++) p = stepMovement(p, { x: t.x, z: t.z }, INPUT_DT, movementOptionsFor(h.id));
              // 모서리를 지나 반대편까지 갔다 (40걸음 = 5.6 만큼 걸을 시간)
              const passed = (p.x - corner.x) * t.x + (p.z - corner.z) * t.z;
              expect(passed, `${c.x.toFixed(2)},${c.z.toFixed(2)} 모서리`).toBeGreaterThan(1);
            }
          }
        }
      }
      expect(tried).toBeGreaterThan(4);
    });
  }

  const ROUTES: Record<string, [string, number, number][]> = {
    // 들어온 자리 → 침대 옆 → 소파·탁자 앞 → 책장·책상 앞 → 주방 → 식탁 옆 → 옷장 앞 → 현관
    'house-sky': [
      ['침대 옆', -2.6, -1.2],
      ['침대 옆 러그', -2.6, -3.3],
      ['소파 앞 (탁자 왼쪽)', -1.2, -2.3],
      ['탁자 앞', -0.1, -1.6],
      ['책장 앞', 1.4, -2.6],
      ['책상 의자 옆', 1.9, -2.2],
      ['책상 옆 구석', 4.3, -3.4],
      ['주방 선반 앞', 3.7, -2.2],
      ['식탁 뒤 창가', 4.4, 0.3],
      ['식탁 앞', 4.4, 2.2],
      ['식탁 앞 의자 옆', 2.2, 2.2],
      ['식탁 옆', 2.1, 0.5],
      ['옷장 앞', -3.6, 1.0],
      ['현관', 0, 3.4],
    ],
    'house-peach': [
      ['식탁 왼쪽', 0.6, -0.6],
      ['침대 발치', 2.2, -1.8],
      ['침대 옆 러그', 2.3, -3.3],
      ['뒤 벽 가운데', 0, -3.4],
      ['책상 의자 옆', -1.6, -2.7],
      ['책장 앞', -3.8, -2.0],
      ['소파·탁자 사이 위쪽', -2.4, -0.3],
      ['커피 테이블 앞', -2.2, 1.2],
      ['주방 선반 앞', 3.8, 3.1],
      ['옷장 앞', 3.6, 0.9],
      ['현관', 0, 3.4],
    ],
  };

  for (const h of [sky, peach]) {
    it(`${h.id}: 침대 옆·소파·책상·책장·주방·식탁·옷장을 돌아 현관까지 실제로 걸어간다`, () => {
      let p: Vec2 = { x: h.spawn.x, z: h.spawn.z };
      for (const [name, x, z] of ROUTES[h.id]) {
        const target = world(h, x, z);
        expect(standable(h, target.x, target.z), `${name}: 설 수 있는 자리`).toBe(true);
        const r = walkTo(h, p, target);
        expect(r.steps, `${name} 까지`).toBeGreaterThanOrEqual(0);
        p = r.at;
      }
      expect(isAtInteriorDoor(h, p.x, p.z)).toBe(true);
    });

    it(`${h.id}: 클라 예측 이동과 서버 이동이 가구에 부딪혀도 똑같다`, () => {
      const predictor = new MovementPredictor(h.spawn);
      predictor.setOptions(movementOptionsFor(h.id));
      let server = { x: h.spawn.x, z: h.spawn.z };
      let lastSeq = 0;
      for (let i = 0; i < 600; i++) {
        const dx = Math.cos(i * 0.031) * (i % 90 < 45 ? 1 : -0.4);
        const dz = Math.sin(i * 0.047) - 0.3;
        lastSeq = predictor.applyInput(dx, dz).seq;
        server = stepMovement(server, { x: dx, z: dz }, INPUT_DT, movementOptionsFor(h.id));
      }
      expect(predictor.position.x).toBeCloseTo(server.x, 9);
      expect(predictor.position.z).toBeCloseTo(server.z, 9);
      expect(predictor.reconcile(server, lastSeq)).toBeCloseTo(0, 9);
    });
  }
});
