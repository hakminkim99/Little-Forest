/**
 * 업데이트 3: 광산 필드.
 * 3-A: 광산 공간(동굴 크기·벽·바위 기둥·이동 범위·출구·들어온 자리)과 마을 쪽 광산 입구.
 * 3-B: 광석 바위 자리 (MINE_ORE_ROCKS). 바위는 캐서 사라져도 돌무더기가 남으므로 충돌체는 늘 있다.
 *  - 공간 id 'mine'. 집처럼 별도 공간이라, 광산 안 사람은 마을에 보이지 않고 마을 활동은 서버가 거절한다.
 *  - 좌표는 마을·공용 집(100,0)(100,30)·개인 집(100,-40)과 멀리 떨어진 (-100, 0) 둘레.
 *  - 서버(최종 이동)와 클라(예측 이동)가 같은 충돌체·범위를 쓴다 (movementOptionsFor('mine')).
 * 동굴 로컬 좌표: 입구(출구) = +z 쪽 끝, 안쪽으로 갈수록 -z (3-B 에서 깊을수록 귀한 광석).
 */
import { localToWorld, worldToLocal, type Vec2 } from '../math';
import type { Collider } from './colliders';
import { isAdventureSpace } from './adventure';
import { isHideSeekSpace } from './hideSeek';

export const MINE_SPACE = 'mine';
/** 광산에 들어왔을 때 들어간 사람에게만 보이는 안내 (업데이트 3-C) */
export const MINE_ENTER_MESSAGE = '⛏️ 광산에 들어왔어요. 반짝이는 바위를 캐 보세요!';
export const MINE_ORIGIN: Vec2 = { x: -100, z: 0 };

/** 동굴 크기 (로컬 x = 폭, z = 깊이) */
export const MINE_ROOM = { width: 14, depth: 30, wallThickness: 0.6, wallHeight: 3.2 } as const;

/** 드나드는 문 앞 거리 (집 현관과 같은 값) */
export const MINE_DOOR_RANGE = 1.3;
/** 들어왔을 때 출구에서 이만큼 안쪽에 선다 */
const SPAWN_INSET = 2.8;

/**
 * 동굴 안 바위 기둥·벽 바위 (로컬 좌표, 반지름). 굽은 길을 만들고, 입구 앞 공간과 출구 앞은 비워 둔다.
 * 벽에 붙은 바위는 동굴 가장자리를 울퉁불퉁하게 보이게 한다.
 */
export const MINE_PILLARS: readonly { x: number; z: number; r: number }[] = [
  // 가운데 기둥 (지그재그 길)
  { x: -3.2, z: 7.5, r: 1.3 },
  { x: 3.4, z: 2.5, r: 1.5 },
  { x: -2.6, z: -3.5, r: 1.6 },
  { x: 3.0, z: -8.5, r: 1.4 },
  { x: -1.0, z: -12.2, r: 0.9 },
  // 벽 쪽 바위
  { x: -6.8, z: 11.5, r: 1.1 },
  { x: 6.9, z: 9.0, r: 1.2 },
  { x: -6.9, z: 1.0, r: 1.3 },
  { x: 6.8, z: -3.0, r: 1.1 },
  { x: -6.8, z: -9.5, r: 1.2 },
  { x: 6.9, z: -13.5, r: 1.3 },
];

/** 광석 바위 종류 (채집 종류 GatherKind 에 그대로 들어간다) */
export const ORE_ROCK_KINDS = ['stoneRock', 'coalRock', 'copperRock', 'ironRock', 'goldRock', 'diamondRock'] as const;
export type OreRockKind = (typeof ORE_ROCK_KINDS)[number];

/** 광석 바위 충돌 반지름 */
export const ORE_ROCK_RADIUS = 0.55;

/**
 * 광석 바위 27곳 (동굴 로컬 좌표). 깊을수록 귀하다 (입구 = +z, 가장 깊은 곳 = -z):
 *  - 입구 쪽(z 5~14): 돌 5 · 구리 4 · 석탄 3
 *  - 가운데(z -3~5): 철 5 · 돌 2 · 구리 1
 *  - 가장 깊은 곳(z -5 아래): 철 2 · 금 3 · 다이아 2
 * 기둥·벽 바위·랜턴·버팀목·들어온 자리·출구와 떨어져 있고, 모든 바위에 걸어서 닿을 수 있다 (shared 테스트가 확인).
 */
export const MINE_ORE_ROCKS: readonly { kind: OreRockKind; x: number; z: number }[] = [
  // 입구 쪽
  { kind: 'stoneRock', x: -5.6, z: 13.6 },
  { kind: 'stoneRock', x: 5.6, z: 13.4 },
  { kind: 'stoneRock', x: -1.4, z: 9.3 },
  { kind: 'stoneRock', x: 0.6, z: 5.4 },
  { kind: 'stoneRock', x: -2.6, z: 10.8 },
  { kind: 'copperRock', x: -5.5, z: 9.3 },
  { kind: 'copperRock', x: 5.3, z: 6.6 },
  { kind: 'copperRock', x: 2.6, z: 8.8 },
  { kind: 'copperRock', x: 2.4, z: 6.4 },
  { kind: 'coalRock', x: 5.5, z: 11.2 },
  { kind: 'coalRock', x: -4.8, z: 5.0 },
  { kind: 'coalRock', x: -3.6, z: 12.9 },
  // 가운데
  { kind: 'ironRock', x: -4.6, z: -0.6 },
  { kind: 'ironRock', x: 5.6, z: 0.6 },
  { kind: 'ironRock', x: 0.6, z: -2.6 },
  { kind: 'ironRock', x: 4.2, z: -1.4 },
  { kind: 'ironRock', x: -0.8, z: 3.2 },
  { kind: 'stoneRock', x: 5.4, z: 4.8 },
  { kind: 'stoneRock', x: -4.6, z: 2.4 },
  { kind: 'copperRock', x: 0.4, z: 1.0 },
  // 가장 깊은 곳
  { kind: 'ironRock', x: -4.6, z: -6.4 },
  { kind: 'ironRock', x: 5.4, z: -5.8 },
  { kind: 'goldRock', x: -4.2, z: -12.0 },
  { kind: 'goldRock', x: 5.4, z: -11.4 },
  { kind: 'goldRock', x: 0.6, z: -8.2 },
  { kind: 'diamondRock', x: -0.8, z: -14.4 },
  { kind: 'diamondRock', x: 3.0, z: -13.9 },
];

export interface MineCave {
  id: string;
  origin: Vec2;
  bounds: { type: 'rect'; minX: number; maxX: number; minZ: number; maxZ: number };
  colliders: readonly Collider[];
  /** 동굴 안 출구 (+z 쪽 벽 가운데) */
  exit: Vec2;
  /** 들어왔을 때 서는 자리 (동굴 안쪽 = -z 를 바라봄) */
  spawn: { x: number; z: number; rotY: number };
}

function buildMine(): MineCave {
  const { width: w, depth: d, wallThickness: t } = MINE_ROOM;
  const o = MINE_ORIGIN;
  const wall = (x: number, z: number, hw: number, hd: number): Collider => ({ type: 'box', x, z, hw, hd, rotY: 0, tag: 'wall' });
  return {
    id: MINE_SPACE,
    origin: o,
    bounds: { type: 'rect', minX: o.x - w / 2, maxX: o.x + w / 2, minZ: o.z - d / 2, maxZ: o.z + d / 2 },
    colliders: [
      wall(o.x, o.z - d / 2 - t / 2, w / 2 + t, t / 2), // 안쪽 끝
      wall(o.x, o.z + d / 2 + t / 2, w / 2 + t, t / 2), // 입구 쪽
      wall(o.x - w / 2 - t / 2, o.z, t / 2, d / 2 + t),
      wall(o.x + w / 2 + t / 2, o.z, t / 2, d / 2 + t),
      ...MINE_PILLARS.map((p): Collider => ({ type: 'circle', x: o.x + p.x, z: o.z + p.z, r: p.r, tag: 'rock' })),
      // 3-B: 광석 바위 (캐서 사라져도 돌무더기가 남는다)
      ...MINE_ORE_ROCKS.map((r): Collider => ({ type: 'circle', x: o.x + r.x, z: o.z + r.z, r: ORE_ROCK_RADIUS, tag: 'rock' })),
    ],
    exit: { x: o.x, z: o.z + d / 2 },
    spawn: { x: o.x, z: o.z + d / 2 - SPAWN_INSET, rotY: Math.PI },
  };
}

export const MINE: MineCave = buildMine();

export function isMineSpace(space: string): boolean {
  return space === MINE_SPACE;
}

/** (x, z)가 동굴 안 출구 앞 range 안인지 */
export function isAtMineExit(x: number, z: number, range = MINE_DOOR_RANGE): boolean {
  return Math.hypot(x - MINE.exit.x, z - MINE.exit.z) <= range;
}

/** 광산 안 좌표인지 (동굴 범위 안) */
export function isInsideMine(x: number, z: number): boolean {
  const b = MINE.bounds;
  return x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ;
}

// ───────────── 마을 쪽 광산 입구 ─────────────

/**
 * 업데이트 14: 섬이 넓어져(업데이트 12) 광산 입구를 섬 서쪽 바깥 땅으로 옮겼다.
 * - 예전 자리(-22.2, -5.95)는 주민 마을 바로 옆이라 주민·텃밭·표지판과 붙어 있었고, 가는 길도 없었다.
 * - 지금은 주민 마을에서 서쪽으로 뻗은 "광산 길" 끝(둘레길 바로 안쪽)의 바위 언덕. 대장간(뚝딱)이 길 남쪽 가까이에 있어
 *   광석 캐기 → 대장간 → 둘레길 북쪽의 모험의 숲 입구로 한 방향 동선이 된다.
 * 각도 190°(서쪽에서 조금 북쪽), 섬 가운데에서 32m. 정면(+z)이 섬 가운데(광장)를 바라본다.
 * width·depth 는 언덕(충돌체) 크기. 굴 입구는 언덕 정면 가운데.
 */
const ENTRANCE_ANGLE = (190 * Math.PI) / 180;
const ENTRANCE_RADIUS = 32;
const ENTRANCE_X = Math.round(Math.cos(ENTRANCE_ANGLE) * ENTRANCE_RADIUS * 100) / 100;
const ENTRANCE_Z = Math.round(Math.sin(ENTRANCE_ANGLE) * ENTRANCE_RADIUS * 100) / 100;
export const MINE_ENTRANCE = {
  id: 'mine-entrance',
  name: '광산',
  x: ENTRANCE_X,
  z: ENTRANCE_Z,
  rotY: Math.atan2(0 - ENTRANCE_X, 0 - ENTRANCE_Z),
  width: 4.4,
  depth: 2.4,
} as const;

/** 업데이트 14 이전의 광산 입구 자리 (옮기기 전 자리 — 그 근처에 저장된 위치를 다루거나 테스트할 때만 쓴다) */
export const LEGACY_MINE_ENTRANCE: Vec2 = { x: -22.2, z: -5.95 };

/** 언덕 충돌체 (마을 충돌 목록에 들어간다) */
export const MINE_ENTRANCE_COLLIDER: Collider = {
  type: 'box',
  x: MINE_ENTRANCE.x,
  z: MINE_ENTRANCE.z,
  hw: MINE_ENTRANCE.width / 2,
  hd: MINE_ENTRANCE.depth / 2,
  rotY: MINE_ENTRANCE.rotY,
  tag: 'rock',
};

/** 굴 입구 (언덕 정면 가운데) */
export function mineEntrancePoint(): Vec2 {
  return localToWorld(MINE_ENTRANCE.x, MINE_ENTRANCE.z, MINE_ENTRANCE.rotY, 0, MINE_ENTRANCE.depth / 2);
}

/** 굴 앞 (나왔을 때 서는 자리) */
export function mineDoorstep(gap = 0.9): Vec2 {
  return localToWorld(MINE_ENTRANCE.x, MINE_ENTRANCE.z, MINE_ENTRANCE.rotY, 0, MINE_ENTRANCE.depth / 2 + gap);
}

/** (x, z)가 마을의 광산 입구 앞 range 안인지 — 언덕 "앞쪽"(정면 바깥)에 있을 때만 */
export function isAtMineEntrance(x: number, z: number, range = MINE_DOOR_RANGE): boolean {
  const local = worldToLocal(MINE_ENTRANCE.x, MINE_ENTRANCE.z, MINE_ENTRANCE.rotY, x, z);
  if (local.z < MINE_ENTRANCE.depth / 2) return false;
  return Math.hypot(local.x, local.z - MINE_ENTRANCE.depth / 2) <= range;
}

/** 마을 밖 공간의 이름 (안내 문구용) — 광산·모험의 숲(업데이트 8-3A)·집 */
function spacePlaceName(space: string): string {
  if (isMineSpace(space)) return '광산';
  if (isAdventureSpace(space)) return '모험의 숲';
  // 업데이트 23-C (crystalCave.ts 와 순환 참조를 피하려고 id 를 그대로 쓴다)
  if (space === 'cave') return '수정 동굴';
  // 업데이트 24-B (deepMine.ts 와 순환 참조를 피하려고 id 를 그대로 쓴다)
  if (space === 'mine2') return '깊은 광산';
  if (isHideSeekSpace(space)) return '숨바꼭질 숲';
  // 업데이트 25-C (shopInterior.ts 는 값만 있어 순환은 없지만 다른 공간과 같은 모양으로)
  if (space === 'shop') return '포근이네 상점';
  return '집';
}

/** 마을에서만 할 수 있는 일을 집·광산·모험의 숲 안에서 하려 할 때의 안내 (what: '할 수', '거래할 수' 등) */
export function villageOnlyReason(space: string, what = '할 수'): string {
  return `${spacePlaceName(space)} 안에서는 ${what} 없어요. 마을에 나가서 해 주세요.`;
}
