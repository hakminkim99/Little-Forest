/**
 * 업데이트 23-A: 발코니 풍경 계산 (순수 함수 — 테스트하기 쉽게).
 * 발코니가 있는 개인 집을 "언덕 위 2층 집"처럼 보이게: 집 아래로 들판·꽃·나무·개울, 비탈 아래 마을 지붕, 그 너머 바다.
 * 좌표는 방 로컬(방 한가운데 = 0,0 · 뒤 벽 = -z · 발코니 = 뒤 벽 바깥 3m). 방 바닥 y = 0, 들판 y = SCENIC_GROUND_Y.
 * 화면만 바꾼다 (이동 범위·충돌·서버는 그대로).
 */
import { BALCONY, BALCONY_ROOM, isHomeSpace } from '@little-forest/shared';

/** 들판 높이 (방 바닥보다 3m 아래 → 2층에서 내려다보는 느낌) */
export const SCENIC_GROUND_Y = -3;
/** 비탈 아래 마을 높이 */
export const SCENIC_LOW_Y = -7;
/** 들판(언덕 위 평지) 반지름 */
export const PLATEAU_R = 22;
/** 비탈이 시작·끝나는 z (방 로컬, 발코니 쪽 = -z) */
export const SLOPE_FROM_Z = -14;
export const SLOPE_TO_Z = -34;
/** 바다가 시작하는 z */
export const SEA_Z = -75;

/** 이 공간에서 바깥 풍경을 그리는가: 발코니를 만든 개인 집(친구 집 포함)만 */
export function showsBalconyView(interior: { id: string; balcony?: unknown } | null | undefined): boolean {
  return !!interior && isHomeSpace(interior.id) && !!interior.balcony;
}

/** 집 + 발코니가 차지하는 자리 (방 로컬, 벽 두께 포함). 나무·꽃은 여기서 pad 만큼 떨어뜨린다 */
export const HOUSE_FOOTPRINT = {
  minX: -BALCONY_ROOM.width / 2 - BALCONY_ROOM.wallThickness,
  maxX: BALCONY_ROOM.width / 2 + BALCONY_ROOM.wallThickness,
  minZ: -BALCONY_ROOM.depth / 2 - BALCONY.depth,
  maxZ: BALCONY_ROOM.depth / 2 + BALCONY_ROOM.wallThickness,
} as const;

export function nearHouse(x: number, z: number, pad: number): boolean {
  const f = HOUSE_FOOTPRINT;
  return x > f.minX - pad && x < f.maxX + pad && z > f.minZ - pad && z < f.maxZ + pad;
}

/** 비·눈이 들어가면 안 되는 방 사각형 (월드 좌표 x·z, 반폭). 발코니는 지붕이 없으니 비가 온다 */
export interface RoomMask {
  x: number;
  z: number;
  halfW: number;
  halfD: number;
}

export function roomMaskFor(origin: { x: number; z: number }): RoomMask {
  return {
    x: origin.x,
    z: origin.z,
    halfW: BALCONY_ROOM.width / 2 + BALCONY_ROOM.wallThickness,
    halfD: BALCONY_ROOM.depth / 2 + BALCONY_ROOM.wallThickness,
  };
}

/** 이 알갱이가 방 안(지붕 아래로 칠 곳)이라 숨겨야 하나. 방 바닥보다 아래로 떨어진 것(집 밖 들판 쪽)은 보이지 않으니 상관없다 */
export function insideRoom(mask: RoomMask | null, x: number, z: number): boolean {
  if (!mask) return false;
  return Math.abs(x - mask.x) < mask.halfW && Math.abs(z - mask.z) < mask.halfD;
}

/** 지형 높이 (방 로컬 x·z → y). 평지 → 비탈 → 마을. 나무·집을 땅에 올릴 때 쓴다 */
export function groundHeight(_x: number, z: number): number {
  if (z >= SLOPE_FROM_Z) return SCENIC_GROUND_Y;
  if (z <= SLOPE_TO_Z) return SCENIC_LOW_Y;
  const t = (SLOPE_FROM_Z - z) / (SLOPE_FROM_Z - SLOPE_TO_Z);
  // 부드러운 비탈 (위·아래가 둥글게)
  const s = t * t * (3 - 2 * t);
  return SCENIC_GROUND_Y + (SCENIC_LOW_Y - SCENIC_GROUND_Y) * s;
}

// ───────────── 빛 (실내 등불 대신 바깥 하늘빛으로 풍경을 밝힌다) ─────────────
interface Rgb {
  r: number;
  g: number;
  b: number;
}
export interface LookLight {
  sunColor: Rgb;
  sunIntensity: number;
  hemiSky: Rgb;
  hemiIntensity: number;
}

/**
 * 풍경 밝기 색 (선형 rgb, 각 0.12 ~ 1.05). 해·하늘빛 세기로 정한다 → 낮은 밝고 밤은 푸르스름하게 어둡다.
 * 풍경은 조명 영향 없는 재질(MeshBasic)이라 이 색을 곱해 시간대를 낸다 (실내 전등이 밖을 비추지 않게).
 */
export function sceneryLight(look: LookLight, out: Rgb = { r: 0, g: 0, b: 0 }): Rgb {
  const sun = look.sunIntensity * 0.3;
  const sky = look.hemiIntensity * 0.42;
  for (const k of ['r', 'g', 'b'] as const) {
    out[k] = Math.min(1.05, Math.max(0.12, 0.08 + look.sunColor[k] * sun + look.hemiSky[k] * sky));
  }
  return out;
}

/** 계절 틴트 섞기: base 를 tint(rgb, a = 섞는 정도) 쪽으로 */
export function seasonTinted(base: Rgb, tint: { x: number; y: number; z: number; w: number }, out: Rgb = { r: 0, g: 0, b: 0 }): Rgb {
  const a = Math.min(1, Math.max(0, tint.w));
  out.r = base.r + (tint.x - base.r) * a;
  out.g = base.g + (tint.y - base.g) * a;
  out.b = base.b + (tint.z - base.b) * a;
  return out;
}

// ───────────── 놓을 자리 (늘 같은 자리 — 집에 들어갈 때마다 바뀌지 않게) ─────────────
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface SceneryTree {
  x: number;
  y: number;
  z: number;
  scale: number;
  kind: 'round' | 'pine';
  shade: number;
}
export interface SceneryFlower {
  x: number;
  y: number;
  z: number;
  color: number;
}
export interface SceneryHouse {
  x: number;
  y: number;
  z: number;
  rotY: number;
  size: number;
  roof: number;
}

export interface SceneryLayout {
  trees: SceneryTree[];
  flowers: SceneryFlower[];
  houses: SceneryHouse[];
  fireflies: { x: number; y: number; z: number }[];
}

/** 개울 길 (방 로컬 x·z): 집 옆 들판에서 비탈 아래로 */
export const STREAM_PATH: [number, number][] = [
  [-16, 6],
  [-12, -2],
  [-10, -9],
  [-5, -13],
  [-3, -20],
  [-8, -28],
  [-6, -40],
  [2, -55],
  [0, -75],
];

/** 오솔길 (발코니 아래 → 비탈 아래 마을) */
export const PATH_PATH: [number, number][] = [
  [3, -8],
  [5, -13],
  [7, -20],
  [10, -30],
  [12, -42],
];

/** 점에서 꺾은선까지 가장 가까운 거리 */
export function distToPath(x: number, z: number, path: [number, number][]): number {
  let best = Infinity;
  for (let i = 0; i < path.length - 1; i++) {
    const [ax, az] = path[i];
    const [bx, bz] = path[i + 1];
    const dx = bx - ax;
    const dz = bz - az;
    const len2 = dx * dx + dz * dz;
    const t = len2 > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / len2)) : 0;
    best = Math.min(best, Math.hypot(x - (ax + dx * t), z - (az + dz * t)));
  }
  return best;
}

/** 나무·꽃·마을 집·반딧불이 자리. lite = 느린 기기 (꽃·반딧불이를 줄인다) */
export function buildSceneryLayout(lite = false, seed = 23): SceneryLayout {
  const r = rng(seed);
  const clear = (x: number, z: number, pad: number) =>
    !nearHouse(x, z, pad) && distToPath(x, z, STREAM_PATH) > 1.6 && distToPath(x, z, PATH_PATH) > 1.4;

  const trees: SceneryTree[] = [];
  // 언덕 위: 집 둘레 고리 (가까운 쪽은 비워 시야를 연다)
  for (let tries = 0; trees.length < 34 && tries < 600; tries++) {
    const a = r() * Math.PI * 2;
    const d = 9 + r() * 34;
    const x = Math.cos(a) * d;
    const z = Math.sin(a) * d;
    if (!clear(x, z, 3)) continue;
    // 발코니 바로 앞(뒤쪽 -z, 가까운 곳)은 비탈 아래가 보이게 비운다
    if (z < -8 && z > -30 && Math.abs(x) < 16) continue;
    if (trees.some((t) => Math.hypot(t.x - x, t.z - z) < 3.2)) continue;
    trees.push({ x, y: groundHeight(x, z), z, scale: 0.8 + r() * 0.7, kind: r() < 0.4 ? 'pine' : 'round', shade: 0.82 + r() * 0.3 });
  }
  // 비탈 아래 마을 둘레 작은 숲
  for (let tries = 0; trees.length < 58 && tries < 600; tries++) {
    const x = -60 + r() * 120;
    const z = SLOPE_TO_Z - 2 - r() * 36;
    if (!clear(x, z, 0)) continue;
    if (Math.abs(x - 6) < 22 && z > -62) continue; // 마을 자리
    if (trees.some((t) => Math.hypot(t.x - x, t.z - z) < 4)) continue;
    trees.push({ x, y: groundHeight(x, z), z, scale: 1 + r() * 0.8, kind: r() < 0.5 ? 'pine' : 'round', shade: 0.8 + r() * 0.3 });
  }

  const flowers: SceneryFlower[] = [];
  const flowerCount = lite ? 60 : 160;
  // 들판의 꽃 무더기 (무더기 가운데를 몇 개 정하고 그 둘레에)
  const clumps = Array.from({ length: 14 }, () => {
    const a = r() * Math.PI * 2;
    const d = 8 + r() * 13;
    return { x: Math.cos(a) * d, z: Math.sin(a) * d, color: Math.floor(r() * 4) };
  });
  for (let tries = 0; flowers.length < flowerCount && tries < flowerCount * 8; tries++) {
    const c = clumps[Math.floor(r() * clumps.length)];
    const x = c.x + (r() - 0.5) * 4;
    const z = c.z + (r() - 0.5) * 4;
    if (!clear(x, z, 0.6) || Math.hypot(x, z) > PLATEAU_R - 1 || z < SLOPE_FROM_Z) continue;
    flowers.push({ x, y: SCENIC_GROUND_Y + 0.12, z, color: r() < 0.75 ? c.color : Math.floor(r() * 4) });
  }

  // 비탈 아래 마을: 집 8채 (오솔길 끝 둘레)
  const houses: SceneryHouse[] = [];
  for (let tries = 0; houses.length < 8 && tries < 400; tries++) {
    const x = -10 + r() * 34;
    const z = -40 - r() * 22;
    if (distToPath(x, z, STREAM_PATH) < 3.5) continue;
    if (houses.some((h) => Math.hypot(h.x - x, h.z - z) < 6)) continue;
    houses.push({ x, y: SCENIC_LOW_Y, z, rotY: (r() - 0.5) * 0.8, size: 2.2 + r() * 1.2, roof: Math.floor(r() * 4) });
  }

  const fireflies = Array.from({ length: lite ? 0 : 26 }, () => {
    const a = r() * Math.PI * 2;
    const d = 7 + r() * 14;
    return { x: Math.cos(a) * d, y: SCENIC_GROUND_Y + 0.5 + r() * 1.6, z: Math.sin(a) * d };
  }).filter((f) => !nearHouse(f.x, f.z, 1));

  return { trees, flowers, houses, fireflies };
}
