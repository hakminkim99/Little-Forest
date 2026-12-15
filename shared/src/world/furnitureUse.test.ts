/**
 * 가구 사용 자리 (업데이트 4단계): 침대 눕기·소파와 의자 앉기 자리가 가구 배치(HOUSE_FURNITURE)에서
 * 올바르게 계산되는지, 일어날 자리가 안전한지 확인한다.
 */
import { describe, expect, it } from 'vitest';
import { PLAYER_RADIUS } from '../constants';
import { worldToLocal } from '../math';
import { WORLD_COLLIDERS, circleOverlapsCollider, isCircleBlocked } from './colliders';
import {
  FURNITURE_USE,
  FURNITURE_USE_RANGE,
  OUTDOOR_BENCHES,
  distanceToBench,
  getOutdoorBench,
  nearestOutdoorBench,
  distanceToFurniture,
  findFurnitureSpot,
  furnitureSpotsFor,
  isStandableIndoors,
  nearestUsableFurniture,
  seatCount,
  type FurnitureSpot,
} from './furnitureUse';
import { HOUSE_INTERIORS, INTERIOR_ROOM, getHouseInterior, type FurniturePiece, type HouseInterior } from './interior';

const HOUSES = HOUSE_INTERIORS.map((h) => h.id);
const pieceOf = (s: FurnitureSpot) => getHouseInterior(s.houseId)!.furniture.find((f) => f.id === s.furnitureId)!;
/** 자리의 기준점을 가구 안 좌표로 (가구 정면 = +z) */
const localOf = (s: FurnitureSpot) => {
  const h = getHouseInterior(s.houseId)!;
  const p = pieceOf(s);
  return worldToLocal(h.origin.x + p.x, h.origin.z + p.z, p.rotY, s.x, s.z);
};

/** 캐릭터 모델 치수 (PrimitiveAnimal: 엉덩이 0.126, 머리 중심 1.1, 등 두께 0.31) */
const HIP = 0.126;
const HEAD_Y = 1.1;
const BACK = 0.31;

/** 서 있을 수 있는 칸을 이어서 (x, z)에서 현관 앞까지 걸어갈 수 있는지 (0.1 m 격자) */
function reachesDoor(h: HouseInterior, x: number, z: number): boolean {
  const step = 0.1;
  const nx = Math.round(INTERIOR_ROOM.width / step);
  const nz = Math.round(INTERIOR_ROOM.depth / step);
  const cell = (wx: number, wz: number) => [Math.floor((wx - h.bounds.minX) / step), Math.floor((wz - h.bounds.minZ) / step)];
  const center = (i: number, k: number) => [h.bounds.minX + (i + 0.5) * step, h.bounds.minZ + (k + 0.5) * step];
  const ok = (i: number, k: number) => i >= 0 && k >= 0 && i < nx && k < nz && isStandableIndoors(h, ...(center(i, k) as [number, number]));
  const [si, sk] = cell(x, z);
  const [gi, gk] = cell(h.spawn.x, h.spawn.z);
  // 시작 칸 가운데가 아주 살짝 막혀 있어도 이웃 칸에서 출발
  const starts = [[si, sk], [si + 1, sk], [si - 1, sk], [si, sk + 1], [si, sk - 1]].filter(([i, k]) => ok(i, k));
  const seen = new Uint8Array(nx * nz);
  const queue = [...starts];
  for (const [i, k] of starts) seen[k * nx + i] = 1;
  while (queue.length) {
    const [i, k] = queue.shift()!;
    if (Math.abs(i - gi) <= 1 && Math.abs(k - gk) <= 1) return true;
    for (const [di, dk] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const a = i + di;
      const b = k + dk;
      if (ok(a, b) && !seen[b * nx + a]) {
        seen[b * nx + a] = 1;
        queue.push([a, b]);
      }
    }
  }
  return false;
}

describe('가구 사용 자리 — 어떤 가구를 쓸 수 있나', () => {
  it('침대는 눕기, 소파·의자는 앉기. 책상·식탁·탁자·책장·옷장 등은 쓸 수 없다', () => {
    expect(FURNITURE_USE.bed).toBe('lie');
    expect(FURNITURE_USE.sofa).toBe('sit');
    expect(FURNITURE_USE.chair).toBe('sit');
    for (const kind of ['desk', 'diningTable', 'coffeeTable', 'bookshelf', 'wardrobe', 'kitchenShelf', 'nightstand', 'plant', 'rug'] as const) {
      expect(FURNITURE_USE[kind]).toBeUndefined();
    }
    for (const id of HOUSES) {
      for (const s of furnitureSpotsFor(id)) expect(['bed', 'sofa', 'chair']).toContain(s.kind);
    }
  });

  it('두 집 모두: 침대 1자리, 소파 2자리, 의자마다 1자리', () => {
    for (const id of HOUSES) {
      const h = getHouseInterior(id)!;
      const spots = furnitureSpotsFor(id);
      for (const piece of h.furniture) {
        const mine = spots.filter((s) => s.furnitureId === piece.id);
        const expected = piece.kind === 'bed' ? 1 : piece.kind === 'sofa' ? 2 : piece.kind === 'chair' ? 1 : 0;
        expect(mine.length, piece.id).toBe(expected);
        expect(seatCount(piece)).toBe(expected);
        expect(mine.map((s) => s.index)).toEqual([...Array(expected).keys()]);
      }
      expect(spots.filter((s) => s.kind === 'chair').length).toBe(h.furniture.filter((f) => f.kind === 'chair').length);
    }
  });

  it('모르는 공간에는 자리가 없고, 마을에는 광장 벤치 자리만 있다', () => {
    expect(furnitureSpotsFor('house-nowhere')).toEqual([]);
    expect(nearestUsableFurniture('', 0, 0)).toBeNull();
    expect(furnitureSpotsFor('').every((s) => s.kind === 'bench' && s.use === 'sit')).toBe(true);
  });
});

describe('마을 야외 벤치 (광장 + 업데이트 12 바깥 땅)', () => {
  it('광장 벤치 5개 + 바깥 땅 벤치 5개, 벤치마다 2자리', () => {
    expect(OUTDOOR_BENCHES.map((b) => b.id)).toEqual([
      'plaza-bench-0',
      'plaza-bench-1',
      'plaza-bench-2',
      'plaza-bench-3',
      'plaza-bench-4',
      'lighthouse-bench-0',
      'lighthouse-bench-1',
      'meadow-bench-0',
      'pine-bench-0',
      'orchard-bench-0',
    ]);
    expect(furnitureSpotsFor('')).toHaveLength(20);
    expect(findFurnitureSpot('', 'plaza-bench-2', 1)).toMatchObject({ houseId: '', furnitureId: 'plaza-bench-2', index: 1, use: 'sit' });
    expect(findFurnitureSpot('', 'plaza-bench-2', 2)).toBeNull();
    expect(findFurnitureSpot('', 'sign-forest', 0)).toBeNull();
  });

  it('앉는 자리는 벤치 위, 벤치 정면(광장 벤치는 광장, 바깥 벤치는 바다)을 보고, 일어날 자리는 벤치 앞의 막히지 않은 곳', () => {
    for (const s of furnitureSpotsFor('')) {
      const b = getOutdoorBench(s.furnitureId)!;
      expect(distanceToBench(b, s.x, s.z)).toBe(0);
      expect(s.rotY).toBe(b.rotY);
      expect(s.y).toBeGreaterThan(0.3);
      expect(isCircleBlocked(s.stand.x, s.stand.z, PLAYER_RADIUS, WORLD_COLLIDERS)).toBe(false);
      // 벤치 앞 (정면 = 로컬 +z). 광장 벤치는 광장 중심에 더 가까운 쪽, 바깥 벤치는 바다 쪽
      expect(worldToLocal(b.x, b.z, b.rotY, s.stand.x, s.stand.z).z).toBeGreaterThan(0.3);
      if (b.id.startsWith('plaza-')) expect(Math.hypot(s.stand.x, s.stand.z)).toBeLessThan(Math.hypot(b.x, b.z));
      else expect(Math.hypot(s.stand.x, s.stand.z)).toBeGreaterThan(Math.hypot(b.x, b.z));
    }
  });

  it('벤치 가까이에서만 찾아진다', () => {
    const b = OUTDOOR_BENCHES[0];
    const front = findFurnitureSpot('', b.id, 0)!.stand;
    expect(nearestOutdoorBench(front.x, front.z)?.bench.id).toBe(b.id);
    expect(nearestOutdoorBench(0, 0)).toBeNull();
  });
});

describe('가구 사용 자리 — 위치·방향·높이', () => {
  it('자리 기준점은 그 가구의 바닥 위, 방향은 가구 정면과 같다 (가구 회전을 따른다)', () => {
    for (const id of HOUSES) {
      for (const s of furnitureSpotsFor(id)) {
        const p = pieceOf(s);
        const l = localOf(s);
        expect(Math.abs(l.x), s.furnitureId).toBeLessThan(p.width / 2);
        expect(Math.abs(l.z), s.furnitureId).toBeLessThan(p.depth / 2);
        expect(s.rotY).toBeCloseTo(p.rotY, 6);
        expect(s.houseId).toBe(id);
      }
    }
  });

  it('침대: 머리는 베개(머리판 쪽) 위, 발은 발치 판 안쪽. 등은 이불 위에 닿고 파묻히지 않는다', () => {
    for (const id of HOUSES) {
      const s = furnitureSpotsFor(id).find((x) => x.use === 'lie')!;
      const p = pieceOf(s);
      const l = localOf(s);
      const feetZ = l.z + s.offset;
      const headZ = feetZ - HEAD_Y;
      // 베개 중심 = 머리판(-depth/2)에서 0.32
      expect(headZ).toBeCloseTo(-p.depth / 2 + 0.32, 2);
      expect(feetZ).toBeLessThan(p.depth / 2 - 0.08); // 발치 판(두께 0.08) 안쪽
      const backY = s.y - BACK;
      expect(backY).toBeGreaterThan(0.48 - 0.06); // 이불 윗면 0.48 — 살짝만 눌림
      expect(backY).toBeLessThan(0.48 + 0.02); // 떠 있지 않음
    }
  });

  it('소파·의자: 엉덩이가 방석 윗면에 놓이고, 등은 등받이 앞에 온다', () => {
    for (const id of HOUSES) {
      for (const s of furnitureSpotsFor(id).filter((x) => x.use === 'sit')) {
        const top = s.kind === 'sofa' ? 0.485 : 0.495;
        const hipY = s.y + HIP;
        expect(hipY, s.furnitureId).toBeGreaterThan(top - 0.07);
        expect(hipY, s.furnitureId).toBeLessThanOrEqual(top + 0.001);
        // 등받이 앞면: 소파 -0.17, 의자 -0.175 (가구 안 좌표)
        const backrest = s.kind === 'sofa' ? -0.17 : -0.175;
        expect(localOf(s).z - BACK, s.furnitureId).toBeGreaterThanOrEqual(backrest - 0.04);
        expect(s.offset).toBe(0);
      }
    }
  });

  it('소파 두 자리는 서로 겹치지 않을 만큼 떨어져 있다', () => {
    for (const id of HOUSES) {
      const [a, b] = furnitureSpotsFor(id).filter((x) => x.kind === 'sofa');
      expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThanOrEqual(0.6);
    }
  });

  it('두 집의 침대·소파는 방향이 달라 자리도 다르다 (고정 좌표가 아니라 배치를 따른다)', () => {
    const lie = HOUSES.map((id) => furnitureSpotsFor(id).find((s) => s.use === 'lie')!);
    expect(lie[0].rotY).not.toBeCloseTo(lie[1].rotY, 2);
    const sofa = HOUSES.map((id) => furnitureSpotsFor(id).find((s) => s.kind === 'sofa')!);
    expect(sofa[0].rotY).not.toBeCloseTo(sofa[1].rotY, 2);
  });
});

describe('가구 사용 자리 — 일어날 자리', () => {
  it('모든 자리: 벽·가구와 겹치지 않는 방 안, 그 가구 바깥, 현관까지 걸어갈 수 있다', () => {
    for (const id of HOUSES) {
      const h = getHouseInterior(id)!;
      for (const s of furnitureSpotsFor(id)) {
        const { stand } = s;
        expect(stand, s.furnitureId).not.toBe(h.spawn); // 예비 자리(입장 지점)로 떨어지지 않음
        expect(isStandableIndoors(h, stand.x, stand.z), s.furnitureId).toBe(true);
        expect(h.colliders.some((c) => circleOverlapsCollider(stand.x, stand.z, PLAYER_RADIUS, c))).toBe(false);
        const piece = pieceOf(s);
        expect(distanceToFurniture(h, piece, stand.x, stand.z)).toBeGreaterThanOrEqual(PLAYER_RADIUS);
        // 일어난 자리에서 다시 앉을 수 있을 만큼 가깝다
        expect(distanceToFurniture(h, piece, stand.x, stand.z)).toBeLessThanOrEqual(FURNITURE_USE_RANGE + 0.6);
        expect(reachesDoor(h, stand.x, stand.z), s.furnitureId).toBe(true);
      }
    }
  });

  it('일어나면 가구에서 멀어지는 쪽을 바라본다', () => {
    for (const id of HOUSES) {
      const h = getHouseInterior(id)!;
      for (const s of furnitureSpotsFor(id)) {
        const p = pieceOf(s);
        const toStand = { x: s.stand.x - (h.origin.x + p.x), z: s.stand.z - (h.origin.z + p.z) };
        const facing = { x: Math.sin(s.stand.rotY), z: Math.cos(s.stand.rotY) };
        expect(toStand.x * facing.x + toStand.z * facing.z, s.furnitureId).toBeGreaterThan(0);
      }
    }
  });

  it('소파 두 자리는 서로 다른 곳에서 일어난다 (나란히 앉았다 일어나도 겹치지 않음)', () => {
    for (const id of HOUSES) {
      const [a, b] = furnitureSpotsFor(id).filter((x) => x.kind === 'sofa');
      expect(Math.hypot(a.stand.x - b.stand.x, a.stand.z - b.stand.z)).toBeGreaterThan(PLAYER_RADIUS * 2);
    }
  });

  it('의자: 식탁·책상 반대쪽(등 뒤)으로 일어난다', () => {
    for (const id of HOUSES) {
      for (const s of furnitureSpotsFor(id).filter((x) => x.kind === 'chair')) {
        const h = getHouseInterior(id)!;
        const p = pieceOf(s);
        const l = worldToLocal(h.origin.x + p.x, h.origin.z + p.z, p.rotY, s.stand.x, s.stand.z);
        expect(l.z, s.furnitureId).toBeLessThan(0);
      }
    }
  });
});

describe('가구 사용 자리 — 찾기·거리', () => {
  it('findFurnitureSpot: 이 집의 쓸 수 있는 가구 + 있는 자리 번호만', () => {
    expect(findFurnitureSpot('house-sky', 'house-sky:bed', 0)?.use).toBe('lie');
    expect(findFurnitureSpot('house-sky', 'house-sky:sofa', 1)?.use).toBe('sit');
    expect(findFurnitureSpot('house-sky', 'house-sky:sofa', 2)).toBeNull();
    expect(findFurnitureSpot('house-sky', 'house-sky:bed', 1)).toBeNull();
    expect(findFurnitureSpot('house-sky', 'house-sky:desk', 0)).toBeNull();
    expect(findFurnitureSpot('house-sky', 'house-sky:diningTable', 0)).toBeNull();
    // 다른 집 가구
    expect(findFurnitureSpot('house-sky', 'house-peach:bed', 0)).toBeNull();
    expect(findFurnitureSpot('', 'house-sky:bed', 0)).toBeNull();
  });

  it('distanceToFurniture: 가구 바닥 테두리까지 거리 (회전·둥근 가구 포함)', () => {
    const h = getHouseInterior('house-peach')!;
    const bed = h.furniture.find((f) => f.kind === 'bed')!; // -90° 회전: 길이 2.0 이 x 쪽, 폭 1.2 가 z 쪽
    const cx = h.origin.x + bed.x;
    const cz = h.origin.z + bed.z;
    expect(distanceToFurniture(h, bed, cx, cz)).toBe(0);
    expect(distanceToFurniture(h, bed, cx, cz + bed.width / 2 + 0.5)).toBeCloseTo(0.5, 6);
    expect(distanceToFurniture(h, bed, cx - bed.depth / 2 - 0.3, cz)).toBeCloseTo(0.3, 6);
    const table: FurniturePiece = h.furniture.find((f) => f.kind === 'diningTable')!; // 둥근 식탁 지름 1.0
    expect(distanceToFurniture(h, table, h.origin.x + table.x + 0.8, h.origin.z + table.z)).toBeCloseTo(0.3, 6);
  });

  it('nearestUsableFurniture: 책상 바로 앞에서는 책상이 아니라 의자, 아무것도 없는 곳에서는 null', () => {
    const h = getHouseInterior('house-sky')!;
    const desk = h.furniture.find((f) => f.kind === 'desk')!;
    const near = nearestUsableFurniture('house-sky', h.origin.x + desk.x + 0.9, h.origin.z + desk.z + 0.6);
    expect(near?.piece.kind).toBe('chair');
    expect(nearestUsableFurniture('house-sky', h.spawn.x, h.spawn.z)).toBeNull();
    // 범위 밖
    const bed = h.furniture.find((f) => f.kind === 'bed')!;
    expect(nearestUsableFurniture('house-sky', h.origin.x + bed.x + bed.width / 2 + FURNITURE_USE_RANGE + 0.2, h.origin.z + bed.z)).toBeNull();
    expect(nearestUsableFurniture('house-sky', h.origin.x + bed.x + bed.width / 2 + FURNITURE_USE_RANGE - 0.1, h.origin.z + bed.z)?.piece.kind).toBe('bed');
  });

  it('가구를 쓸 수 있는 거리 안의 서 있을 수 있는 곳이 가구마다 있다 (다가가면 안내가 뜬다)', () => {
    for (const id of HOUSES) {
      const h = getHouseInterior(id)!;
      for (const piece of h.furniture.filter((f) => FURNITURE_USE[f.kind])) {
        let found = false;
        for (let a = 0; a < 64 && !found; a++) {
          const ang = (a / 64) * Math.PI * 2;
          for (let r = 0.3; r <= 2 && !found; r += 0.05) {
            const x = h.origin.x + piece.x + Math.cos(ang) * r;
            const z = h.origin.z + piece.z + Math.sin(ang) * r;
            if (isStandableIndoors(h, x, z) && nearestUsableFurniture(id, x, z)?.piece.id === piece.id) found = true;
          }
        }
        expect(found, piece.id).toBe(true);
      }
    }
  });
});
