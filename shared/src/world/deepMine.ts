/**
 * 업데이트 24-B: 깊은 광산 — 광산 1층 가장 안쪽 포탈(MINE_PORTAL)로만 오는 아래층.
 *  - 공간 id 'mine2'. 광산처럼 별도 공간이라, 깊은 광산 안 사람은 마을·1층에 보이지 않고 마을 활동은 서버가 거절한다.
 *  - 좌표는 광산(-100, 0 · z -15~15)·수정 동굴(-100,-140)·모험의 숲(0,-140)·숨바꼭질 숲(0,140)·집들과 떨어진 (-100, 60) 둘레.
 *  - 서버(최종 이동)와 클라(예측 이동)가 같은 충돌체·범위를 쓴다 (movementOptionsFor('mine2')).
 *  - 몬스터가 없어서 확인창 없이 드나든다.
 * 로컬 좌표: 출구 포탈 = +z 쪽 끝, 안쪽으로 갈수록 -z (다이아는 가장 깊은 쪽).
 * 바위 상태(캐서 사라짐·다시 생기기)는 1층과 같이 서버 메모리, 지급은 기존 채집 DB 함수.
 */
import type { Vec2 } from '../math';
import type { Collider } from './colliders';
import { MINE_ORIGIN, ORE_ROCK_RADIUS, type OreRockKind } from './mine';

export const MINE2_SPACE = 'mine2';
export const MINE2_NAME = '깊은 광산';
/** 들어왔을 때 들어간 사람에게만 보이는 안내 */
export const MINE2_ENTER_MESSAGE = '💎 깊은 광산에 들어왔어요. 다이아 바위가 많아요!';
export const MINE2_ORIGIN: Vec2 = { x: -100, z: 60 };

/** 동굴 크기 (로컬 x = 폭, z = 깊이) — 1층(14×30)보다 조금 작게 */
export const MINE2_ROOM = { width: 12, depth: 22, wallThickness: 0.6, wallHeight: 3.2 } as const;

/** 포탈 앞 거리 (수정 동굴 포탈과 같은 값) */
export const MINE_PORTAL_RANGE = 1.6;
/** 들어왔을 때 출구 포탈에서 이만큼 안쪽에 선다 */
const SPAWN_INSET = 3;
/** 출구 포탈 자리 (로컬, 벽에서 조금 안쪽) */
const EXIT_LOCAL = { x: 0, z: MINE2_ROOM.depth / 2 - 1.2 } as const;

/** 바위 기둥·벽 바위 (로컬 좌표, 반지름). 출구에서 들어오는 길(가운데 폭 6)은 비워 둔다 */
export const MINE2_PILLARS: readonly { x: number; z: number; r: number }[] = [
  // 가운데 기둥
  { x: -3.0, z: 2.5, r: 1.2 },
  { x: 3.2, z: -1.5, r: 1.3 },
  { x: -2.4, z: -6.5, r: 1.1 },
  // 벽 쪽 바위
  { x: -5.4, z: 8.5, r: 0.9 },
  { x: 5.4, z: 5.0, r: 1.0 },
  { x: -5.4, z: -3.0, r: 1.0 },
  { x: 5.4, z: -8.5, r: 1.0 },
];

/**
 * 광석 바위 14곳 (로컬 좌표): 다이아 7 · 금 5 · 철 2 (돌·석탄 없음).
 *  - 입구 쪽(z > 4): 철 2
 *  - 가운데(z -3~4): 금 5
 *  - 가장 깊은 곳(z < -3): 다이아 7
 * 지시서 예시(다이아 6 · 금 4 · 철 4)에서 사용자 요청으로 바꿨다.
 * id 는 'ore2-<번호>' (1층 'ore-<번호>' 와 겹치지 않는다). 다시 생기기는 1층과 같은 표(ORE_ROCK_TABLE).
 */
export const MINE2_ORE_ROCKS: readonly { kind: OreRockKind; x: number; z: number }[] = [
  // 입구 쪽
  { kind: 'ironRock', x: -4.2, z: 5.6 },
  { kind: 'ironRock', x: 3.8, z: 8.6 },
  // 가운데
  { kind: 'goldRock', x: 0.6, z: 3.6 },
  { kind: 'goldRock', x: 4.4, z: 2.0 },
  { kind: 'goldRock', x: -4.6, z: -0.6 },
  { kind: 'goldRock', x: 0.2, z: -0.6 },
  { kind: 'goldRock', x: -2.0, z: -2.8 },
  // 가장 깊은 곳
  { kind: 'diamondRock', x: -0.6, z: -4.2 },
  { kind: 'diamondRock', x: 4.4, z: -5.0 },
  { kind: 'diamondRock', x: 1.8, z: -7.0 },
  { kind: 'diamondRock', x: -4.8, z: -8.6 },
  { kind: 'diamondRock', x: -1.6, z: -9.8 },
  { kind: 'diamondRock', x: 1.6, z: -10.0 },
  { kind: 'diamondRock', x: 4.4, z: -10.2 },
];

/** 부딪히지 않는 반짝이 수정 장식 (로컬, 벽 가까이) */
export const MINE2_CRYSTALS: readonly { x: number; z: number; scale: number; hue: number }[] = [
  { x: -5.6, z: 3.8, scale: 0.9, hue: 1 },
  { x: 5.6, z: 8.2, scale: 0.8, hue: 0 },
  { x: 5.6, z: -2.6, scale: 1.0, hue: 2 },
  { x: -5.6, z: -6.0, scale: 1.1, hue: 1 },
  { x: -5.6, z: -10.4, scale: 0.9, hue: 0 },
  { x: 0, z: -10.6, scale: 1.2, hue: 1 },
  { x: 5.6, z: -6.4, scale: 0.8, hue: 2 },
];

export interface DeepMineDef {
  id: string;
  origin: Vec2;
  bounds: { type: 'rect'; minX: number; maxX: number; minZ: number; maxZ: number };
  colliders: readonly Collider[];
  /** 출구 포탈 (월드 좌표) */
  exit: Vec2;
  /** 들어왔을 때 서는 자리 (안쪽 = -z 를 바라봄) */
  spawn: { x: number; z: number; rotY: number };
}

function buildDeepMine(): DeepMineDef {
  const { width: w, depth: d, wallThickness: t } = MINE2_ROOM;
  const o = MINE2_ORIGIN;
  const wall = (x: number, z: number, hw: number, hd: number): Collider => ({ type: 'box', x, z, hw, hd, rotY: 0, tag: 'wall' });
  return {
    id: MINE2_SPACE,
    origin: o,
    bounds: { type: 'rect', minX: o.x - w / 2, maxX: o.x + w / 2, minZ: o.z - d / 2, maxZ: o.z + d / 2 },
    colliders: [
      wall(o.x, o.z - d / 2 - t / 2, w / 2 + t, t / 2),
      wall(o.x, o.z + d / 2 + t / 2, w / 2 + t, t / 2),
      wall(o.x - w / 2 - t / 2, o.z, t / 2, d / 2 + t),
      wall(o.x + w / 2 + t / 2, o.z, t / 2, d / 2 + t),
      ...MINE2_PILLARS.map((p): Collider => ({ type: 'circle', x: o.x + p.x, z: o.z + p.z, r: p.r, tag: 'rock' })),
      // 광석 바위 (캐서 사라져도 돌무더기가 남는다 — 1층과 같음)
      ...MINE2_ORE_ROCKS.map((r): Collider => ({ type: 'circle', x: o.x + r.x, z: o.z + r.z, r: ORE_ROCK_RADIUS, tag: 'rock' })),
    ],
    exit: { x: o.x + EXIT_LOCAL.x, z: o.z + EXIT_LOCAL.z },
    spawn: { x: o.x + EXIT_LOCAL.x, z: o.z + EXIT_LOCAL.z - SPAWN_INSET, rotY: Math.PI },
  };
}

export const MINE2: DeepMineDef = buildDeepMine();

export function isDeepMineSpace(space: string): boolean {
  return space === MINE2_SPACE;
}

/** (x, z)가 깊은 광산 출구 포탈 앞인지 */
export function isAtDeepMineExit(x: number, z: number, range = MINE_PORTAL_RANGE): boolean {
  return Math.hypot(x - MINE2.exit.x, z - MINE2.exit.z) <= range;
}

/** 깊은 광산 안 좌표인지 */
export function isInsideDeepMine(x: number, z: number): boolean {
  const b = MINE2.bounds;
  return x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ;
}

const SPAWN_OFFSETS: readonly number[] = [0, 1.1, -1.1, 2.2, -2.2];
const SPAWN_CLEARANCE = 0.95;

/** 들어올 때 설 자리 — occupied: 깊은 광산 안에 이미 있는 사람들의 위치 */
export function deepMineSpawnFor(occupied: readonly Vec2[]): { x: number; z: number; rotY: number } {
  const base = MINE2.spawn;
  for (const dx of SPAWN_OFFSETS) {
    const x = base.x + dx;
    if (occupied.every((p) => Math.hypot(p.x - x, p.z - base.z) >= SPAWN_CLEARANCE)) return { x, z: base.z, rotY: base.rotY };
  }
  return { ...base };
}

// ───────────── 광산 1층의 포탈 ─────────────

/**
 * 광산 1층 가장 깊은 곳 왼쪽 구석의 포탈 (1층 로컬 좌표). 금 바위(-4.2,-12)·다이아 바위(-0.8,-14.4)·기둥과 떨어져 있다.
 * 1층 광석 바위 27곳의 id·자리는 바꾸지 않았다. 포탈은 부딪히지 않는다 (안에 서서 E).
 */
export const MINE_PORTAL = { x: -4.2, z: -14.2 } as const;

/** 포탈 가운데 (월드 좌표) */
export function minePortalPoint(): Vec2 {
  return { x: MINE_ORIGIN.x + MINE_PORTAL.x, z: MINE_ORIGIN.z + MINE_PORTAL.z };
}

/** (x, z)가 1층 포탈 앞(안)인지 */
export function isAtMinePortal(x: number, z: number, range = MINE_PORTAL_RANGE): boolean {
  const p = minePortalPoint();
  return Math.hypot(x - p.x, z - p.z) <= range;
}

/** 깊은 광산에서 돌아왔을 때 서는 자리: 포탈 오른쪽(+x, 동굴 가운데 쪽)으로 2.2, +x 를 바라봄 */
export function minePortalReturnPose(): { x: number; z: number; rotY: number } {
  const p = minePortalPoint();
  return { x: p.x + 2.2, z: p.z, rotY: Math.PI / 2 };
}
