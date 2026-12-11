/**
 * 가구 사용 (침대에 눕기 · 소파와 의자에 앉기) — 서버와 클라이언트가 같은 값을 쓴다.
 *
 * - 쓸 수 있는 가구와 자리는 HOUSE_FURNITURE(가구 배치)에서 계산한다. 고정 월드 좌표는 쓰지 않는다:
 *   자리 = 가구의 자리 + 가구 회전에 맞춰 돌린 "가구 안 좌표".
 * - 자리(spot)마다 정해진 것:
 *   · 기준점 (x, z): 서버가 플레이어 위치로 쓰는 점. 이름표·카메라가 여기를 따라간다.
 *   · rotY: 캐릭터가 바라보는 쪽 (앉기 = 가구 정면, 눕기 = 머리가 머리판 쪽)
 *   · y / offset: "보이는 모습"만 올리고(y) 앞뒤로 미는(offset) 값. 실제 이동 좌표(지면 0)와는 따로다.
 *   · stand: 일어날 때 설 자리 (벽·가구와 겹치지 않는 곳, 서버가 이 값만 쓴다)
 * - 클라이언트는 "이 가구의 몇 번 자리"만 보낸다. 위치·방향·높이는 서버가 여기서 꺼내 정한다.
 */
import { PLAYER_RADIUS } from '../constants';
import { localToWorld, worldToLocal, type Vec2 } from '../math';
import { circleOverlapsCollider, isCircleBlocked, WORLD_COLLIDERS } from './colliders';
import { getHouseInterior, VILLAGE_SPACE, type FurnitureKind, type FurniturePiece, type HouseInterior, type Pose } from './interior';
import { DECOR, type Decor } from './layout';

export type FurnitureUse = 'sit' | 'lie';

/** 가구 쪽으로 이 거리(가구 바닥 테두리에서 캐릭터 중심까지) 안이면 앉기·눕기 안내가 뜬다 */
export const FURNITURE_USE_RANGE = 0.85;
/** 서버는 네트워크 지연만큼 조금 더 너그럽게 본다 */
export const FURNITURE_USE_SERVER_SLACK = 0.3;
/** 앉기 ↔ 일어나기를 너무 빨리 되풀이하지 못하게 (서버 시계) */
export const FURNITURE_TOGGLE_COOLDOWN_MS = 400;

/** 가구 종류별 사용 방법 (없으면 쓸 수 없는 가구 — 책상·식탁·탁자 등) */
export const FURNITURE_USE: Partial<Record<FurnitureKind, FurnitureUse>> = {
  bed: 'lie',
  sofa: 'sit',
  chair: 'sit',
};

/**
 * 보이는 모습 수치 (가구 모델과 캐릭터 모델에 맞춘 값, 단위 m).
 * 캐릭터: 발바닥이 원점, 엉덩이(몸통 아래)가 0.126, 머리 중심이 1.1, 등 두께 0.31, 머리 반지름 0.46.
 */
const SIT_HIP = 0.126;
const SEAT = {
  /** 소파 방석 윗면 0.485, 푹신해서 조금 들어간다 */
  sofa: { top: 0.485, sink: 0.05, forward: 0.16 },
  /** 의자 방석 윗면 0.495 */
  chair: { top: 0.495, sink: 0.01, forward: 0.13 },
};
/**
 * 침대: 머리판 = 가구 -z. 이불 윗면 0.48, 베개 중심은 머리판에서 0.32 떨어진 곳.
 * 누운 캐릭터는 등(0.31)이 이불에 닿을 만큼 올리고(살짝 파묻힘 0.04), 머리 중심이 베개 위에 오도록 민다.
 */
const BED = { top: 0.48, sink: 0.04, back: 0.31, pillowFromHead: 0.32, headY: 1.1 };

/** 앉을 수 있는 것: 집 안 가구 + 마을의 야외 벤치 */
export type SeatKind = FurnitureKind | 'bench';

export interface FurnitureSpot {
  /** 집 id (마을 벤치는 VILLAGE_SPACE) */
  houseId: string;
  /** 가구 id (마을 벤치는 소품 id, 예: 'plaza-bench-0') */
  furnitureId: string;
  kind: SeatKind;
  use: FurnitureUse;
  /** 이 가구 안에서 몇 번째 자리인지 (0부터) */
  index: number;
  /** 기준점 (월드 좌표) = 앉거나 누워 있는 동안의 플레이어 위치 */
  x: number;
  z: number;
  /** 바라보는 방향 */
  rotY: number;
  /** 모델을 들어 올리는 높이 (보이는 모습만) */
  y: number;
  /** 모델을 바라보는 방향 앞쪽으로 미는 거리 (보이는 모습만. 눕기: 발끝이 기준점보다 발치 쪽) */
  offset: number;
  /** 일어나서 설 자리 (월드 좌표) */
  stand: Pose;
}

/** 이 가구의 자리 수 (침대 1, 소파는 넓으면 2, 의자 1) */
export function seatCount(piece: Pick<FurniturePiece, 'kind' | 'width'>): number {
  if (!FURNITURE_USE[piece.kind]) return 0;
  return piece.kind === 'sofa' && piece.width >= 1.4 ? 2 : 1;
}

/** 가구 안 좌표 (가구 정면 = +z) → 기준점·방향·높이 */
function spotsOf(h: HouseInterior, piece: FurniturePiece): FurnitureSpot[] {
  const use = FURNITURE_USE[piece.kind];
  if (!use) return [];
  const cx = h.origin.x + piece.x;
  const cz = h.origin.z + piece.z;
  const count = seatCount(piece);
  const spots: FurnitureSpot[] = [];
  for (let index = 0; index < count; index++) {
    let local: Vec2;
    let y: number;
    let offset = 0;
    if (use === 'lie') {
      // 몸 가운데쯤을 기준점으로: 머리 중심이 베개 위, 발끝은 그보다 1.1 발치 쪽
      const headZ = -piece.depth / 2 + BED.pillowFromHead;
      const feetZ = headZ + BED.headY;
      local = { x: 0, z: (headZ + feetZ) / 2 };
      offset = feetZ - local.z;
      y = BED.top + BED.back - BED.sink;
    } else {
      const seat = piece.kind === 'sofa' ? SEAT.sofa : SEAT.chair;
      const sx = count === 2 ? (index === 0 ? -1 : 1) * piece.width * 0.2 : 0;
      local = { x: sx, z: seat.forward };
      y = seat.top - SIT_HIP - seat.sink;
    }
    const p = localToWorld(cx, cz, piece.rotY, local.x, local.z);
    // 눕기: 캐릭터 머리가 캐릭터 기준 -z 로 가므로, 가구와 같은 방향을 보면 머리가 머리판 쪽에 온다
    spots.push({
      houseId: h.id,
      furnitureId: piece.id,
      kind: piece.kind,
      use,
      index,
      x: p.x,
      z: p.z,
      rotY: piece.rotY,
      y,
      offset,
      stand: standPose(h, piece, local),
    });
  }
  return spots;
}

/** 반지름 r 캐릭터가 이 실내의 (x, z)에 설 수 있는지 (방 안 + 벽·가구와 겹치지 않음) */
export function isStandableIndoors(h: HouseInterior, x: number, z: number, r = PLAYER_RADIUS): boolean {
  const b = h.bounds;
  if (x < b.minX + r || x > b.maxX - r || z < b.minZ + r || z > b.maxZ - r) return false;
  return !h.colliders.some((c) => circleOverlapsCollider(x, z, r, c));
}

/**
 * 일어날 자리: 가구 바깥에서 가장 자연스러운 곳부터 차례로 시험해 처음으로 비어 있는 곳.
 * - 소파: 앉은 자리 바로 앞 → 옆
 * - 의자: 등 뒤(식탁·책상 반대쪽) → 옆 → 앞
 * - 침대: 몸 옆(벽이 아닌 쪽) → 발치
 * 바라보는 방향 = 가구에서 멀어지는 쪽 (걸어 나가기 좋게).
 */
function standPose(h: HouseInterior, piece: FurniturePiece, seat: Vec2): Pose {
  const gap = PLAYER_RADIUS + 0.08;
  const hw = piece.width / 2;
  const hd = piece.depth / 2;
  // 소파 앞에 탁자가 있으면 바로 앞이 막힌다 → 내 자리 쪽으로 비스듬히 한 걸음 (두 자리가 서로 다른 쪽으로 일어난다)
  const side = Math.sign(seat.x) || 1;
  const candidates: Vec2[] =
    piece.kind === 'sofa'
      ? [
          { x: seat.x, z: hd + gap },
          { x: seat.x + side * 0.65, z: hd + gap },
          { x: side * (hw + gap), z: 0 },
          { x: -side * (hw + gap), z: 0 },
          { x: 0, z: hd + gap },
        ]
      : piece.kind === 'chair'
        ? [{ x: 0, z: -hd - gap }, { x: hw + gap, z: 0 }, { x: -hw - gap, z: 0 }, { x: 0, z: hd + gap }]
        : [
            { x: hw + gap, z: seat.z },
            { x: -hw - gap, z: seat.z },
            { x: hw + gap, z: hd - 0.4 },
            { x: -hw - gap, z: hd - 0.4 },
            { x: 0, z: hd + gap },
          ];
  const cx = h.origin.x + piece.x;
  const cz = h.origin.z + piece.z;
  // 조금씩 더 멀리도 시험한다 (옆 가구가 가까운 경우)
  for (const extra of [0, 0.15, 0.3, 0.5]) {
    for (const c of candidates) {
      const len = Math.hypot(c.x, c.z) || 1;
      const p = localToWorld(cx, cz, piece.rotY, c.x + (c.x / len) * extra, c.z + (c.z / len) * extra);
      if (!isStandableIndoors(h, p.x, p.z)) continue;
      const away = localToWorld(0, 0, piece.rotY, c.x, c.z);
      return { x: p.x, z: p.z, rotY: Math.atan2(away.x, away.z) };
    }
  }
  // 배치 테스트가 막아 주므로 여기까지 오지 않는다. 그래도 안전하게 실내 입장 자리로
  return h.spawn;
}

/** 실내 객체별로 한 번만 계산 (개인 집 배치가 다시 등록되면 새 객체 → 새로 계산, 지난 값은 자동으로 버려진다) */
const cache = new WeakMap<HouseInterior, readonly FurnitureSpot[]>();
const NO_SPOTS: readonly FurnitureSpot[] = [];

// ───────────── 마을 야외 벤치 (광장) ─────────────

/**
 * 벤치 모델(Decor.tsx 의 Bench)에 맞춘 값. 정면(+z) = 광장 중심 쪽.
 * 방석 판 윗면 0.49, 판 가운데 z ≈ 0.01. 폭 1.6 → 두 사람이 나란히 앉는다.
 */
const BENCH = { top: 0.49, sink: 0.01, forward: 0.1, seatX: 0.4, hw: 0.8, hd: 0.3 };

function benchSpots(d: Decor): FurnitureSpot[] {
  const gap = PLAYER_RADIUS + 0.12;
  return [-1, 1].map((side, index) => {
    const local = { x: side * BENCH.seatX, z: BENCH.forward };
    const p = localToWorld(d.x, d.z, d.rotY, local.x, local.z);
    // 일어나면 앉았던 자리 바로 앞 (광장 쪽)에 선다. 막혀 있으면 조금 더 앞으로
    let stand: Pose = { x: p.x, z: p.z, rotY: d.rotY };
    for (const extra of [0, 0.2, 0.4, 0.7]) {
      const s = localToWorld(d.x, d.z, d.rotY, local.x, BENCH.hd + gap + extra);
      if (!isCircleBlocked(s.x, s.z, PLAYER_RADIUS, WORLD_COLLIDERS)) {
        stand = { x: s.x, z: s.z, rotY: d.rotY };
        break;
      }
    }
    return {
      houseId: VILLAGE_SPACE,
      furnitureId: d.id,
      kind: 'bench' as const,
      use: 'sit' as const,
      index,
      x: p.x,
      z: p.z,
      rotY: d.rotY,
      y: BENCH.top - SIT_HIP - BENCH.sink,
      offset: 0,
      stand,
    };
  });
}

/** 앉을 수 있는 마을 벤치 (지금은 광장 벤치 5개) */
export const OUTDOOR_BENCHES: readonly Decor[] = DECOR.filter((d) => d.kind === 'bench' && d.id.startsWith('plaza-bench-'));
const BENCH_SPOTS: readonly FurnitureSpot[] = OUTDOOR_BENCHES.flatMap(benchSpots);

/** 캐릭터 중심(x, z)에서 벤치 바닥 테두리까지 거리 (안에 있으면 0) */
export function distanceToBench(d: Decor, x: number, z: number): number {
  const l = worldToLocal(d.x, d.z, d.rotY, x, z);
  return Math.hypot(Math.max(0, Math.abs(l.x) - BENCH.hw), Math.max(0, Math.abs(l.z) - BENCH.hd));
}

/** (x, z)에서 손이 닿는 가장 가까운 마을 벤치와 그 거리 */
export function nearestOutdoorBench(x: number, z: number, range = FURNITURE_USE_RANGE): { bench: Decor; dist: number } | null {
  let best: { bench: Decor; dist: number } | null = null;
  for (const bench of OUTDOOR_BENCHES) {
    const dist = distanceToBench(bench, x, z);
    if (dist <= range && (!best || dist < best.dist)) best = { bench, dist };
  }
  return best;
}

export function getOutdoorBench(id: string): Decor | undefined {
  return OUTDOOR_BENCHES.find((d) => d.id === id);
}

/** 이 집의 모든 앉기·눕기 자리 (마을이면 야외 벤치 자리, 모르는 공간이면 빈 목록) */
export function furnitureSpotsFor(houseId: string): readonly FurnitureSpot[] {
  if (houseId === VILLAGE_SPACE) return BENCH_SPOTS;
  const h = getHouseInterior(houseId);
  if (!h) return NO_SPOTS;
  const hit = cache.get(h);
  if (hit) return hit;
  const spots = h.furniture.flatMap((piece) => spotsOf(h, piece));
  cache.set(h, spots);
  return spots;
}

/** 이 집에 있는 그 가구의 그 자리 (없으면 null — 다른 집 가구, 쓸 수 없는 가구, 없는 자리 번호) */
export function findFurnitureSpot(houseId: string, furnitureId: string, index: number): FurnitureSpot | null {
  return furnitureSpotsFor(houseId).find((s) => s.furnitureId === furnitureId && s.index === index) ?? null;
}

/** 캐릭터 중심(x, z)에서 가구 바닥 테두리까지 거리 (안에 있으면 0) */
export function distanceToFurniture(h: HouseInterior, piece: FurniturePiece, x: number, z: number): number {
  const cx = h.origin.x + piece.x;
  const cz = h.origin.z + piece.z;
  if (piece.shape === 'round') return Math.max(0, Math.hypot(x - cx, z - cz) - Math.max(piece.width, piece.depth) / 2);
  const l = worldToLocal(cx, cz, piece.rotY, x, z);
  const dx = Math.max(0, Math.abs(l.x) - piece.width / 2);
  const dz = Math.max(0, Math.abs(l.z) - piece.depth / 2);
  return Math.hypot(dx, dz);
}

/** (x, z)에서 손이 닿는 가장 가까운 "쓸 수 있는" 가구와 그 거리 */
export function nearestUsableFurniture(houseId: string, x: number, z: number, range = FURNITURE_USE_RANGE): { piece: FurniturePiece; dist: number } | null {
  const h = getHouseInterior(houseId);
  if (!h) return null;
  let best: { piece: FurniturePiece; dist: number } | null = null;
  for (const piece of h.furniture) {
    if (!FURNITURE_USE[piece.kind]) continue;
    const dist = distanceToFurniture(h, piece, x, z);
    if (dist <= range && (!best || dist < best.dist)) best = { piece, dist };
  }
  return best;
}
