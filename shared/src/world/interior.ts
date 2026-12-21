/**
 * 집 내부 공간 (업데이트: 집 입장·퇴장).
 * 클라이언트(그리기·예측 이동)와 서버(입장 검사·최종 이동)가 이 파일 하나를 함께 쓴다.
 *
 * 공간(space)
 *  - ''           : 마을
 *  - '<건물 id>'   : 그 집의 실내 (예: 'house-sky', 'house-peach')
 *  kind === 'house' 인 건물은 모두 실내가 생긴다 → 일반 주택을 layout.ts 에 추가하면 실내도 따라 생긴다.
 *
 * 좌표
 *  - 집마다 마을과 멀리 떨어진 자기 자리(origin)를 쓴다. 마을의 물소리·그림자·주민과 섞이지 않고,
 *    다른 집과 좌표가 겹치지도 않는다.
 *  - 방 로컬 좌표: 현관문(정면) = +z 쪽 벽. 바닥 높이는 0.
 *
 * 가구 (업데이트: 집 내부 가구)
 *  - 집마다 가구 배치(HOUSE_FURNITURE)가 따로 있고, 가구 하나의 크기·위치·회전·충돌이 모두 여기 한 곳에서 정해진다.
 *  - 클라이언트는 같은 값(width·depth·height)으로 모델을 그리고, 서버·예측 이동은 같은 값으로 충돌체를 만든다
 *    → 보이는 가구와 부딪히는 자리가 어긋나지 않는다.
 */
import { WORLD } from '../constants';
import { localToWorld, worldToLocal, type Vec2 } from '../math';
import type { MovementBounds, MovementOptions } from '../movement/stepMovement';
import { circleOverlapsCollider, isCircleBlocked, type Collider } from './colliders';
import { BUILDINGS, doorstep, type Building } from './layout';
import { MINE, isMineSpace } from './mine';
import { ADVENTURE, isAdventureSpace } from './adventure';
import { CAVE, isCaveSpace } from './crystalCave';
import { MINE2, isDeepMineSpace } from './deepMine';
import { HIDE_FIELD_DEF, isHideSeekSpace } from './hideSeek';
import { BALCONY, balconyBounds } from './balcony';
import { SHOP_COUNTER, SHOP_INTERIOR_NAME, SHOP_ORIGIN, SHOP_SPACE } from './shopInterior';

/** 마을 공간 id */
export const VILLAGE_SPACE = '';

/** 방 크기 (안쪽 벽면 기준) */
export const INTERIOR_ROOM = {
  /** 로컬 x 방향 폭 */
  width: 10,
  /** 로컬 z 방향 깊이 */
  depth: 8,
  /** 벽 높이 (캐릭터 키 약 1.6 보다 넉넉하고, 위에서 내려다보는 카메라를 가리지 않을 만큼) */
  wallHeight: 2.4,
  wallThickness: 0.3,
  /** 현관문 폭 */
  doorWidth: 1.1,
} as const;

/** 문(바깥 현관문·실내 현관문) 앞에서 상호작용할 수 있는 거리 */
export const HOUSE_DOOR_RANGE = 1.3;
/** 서버 검사 여유: 내 화면(예측 위치)이 서버보다 조금 앞서 있을 수 있어서 */
export const HOUSE_DOOR_SERVER_SLACK = 0.3;
/** 입장·퇴장 직후 다시 전환할 수 없는 시간 (반복 요청·연타 방지) */
export const HOUSE_TRANSITION_COOLDOWN_MS = 1200;

/** 실내 첫 자리: 현관문에서 이만큼 안쪽 (들어오자마자 "나가기"가 뜨거나 서버가 받아 주지 않도록 문 범위 + 여유보다 멀리) */
export const INTERIOR_SPAWN_INSET = 1.9;
const SPAWN_INSET = INTERIOR_SPAWN_INSET;
/** 실내 현관문에서 이만큼 안쪽 = 나갈 때 서는 자리 (가구로 막히면 안 됨) */
export const INTERIOR_DOOR_INSIDE_INSET = 0.6;
/** 집마다 실내를 놓을 자리: 마을(반지름 약 34) 밖 멀리, 집끼리도 겹치지 않게 */
const ORIGIN_BASE = { x: 100, z: 0 } as const;
const ORIGIN_SPACING = 30;

export interface Pose extends Vec2 {
  rotY: number;
}

/* ───────── 벽에 붙은 것 (창문·액자) ───────── */

export type InteriorWall = 'back' | 'front' | 'left' | 'right';

/** 벽에 붙은 창문·액자 하나 (방 로컬 좌표: 벽 안쪽 면 위의 가운데) */
export interface WallOpening {
  wall: InteriorWall;
  kind: 'window' | 'picture';
  x: number;
  z: number;
  /** 가운데 높이 */
  y: number;
  width: number;
  height: number;
}

const HALF_W = INTERIOR_ROOM.width / 2;
const HALF_D = INTERIOR_ROOM.depth / 2;

/** 모든 집에 공통인 창문·액자 (그리기와 "가구가 창문을 가리지 않는지" 검사가 같은 값을 쓴다) */
export const INTERIOR_OPENINGS: readonly WallOpening[] = [
  { wall: 'back', kind: 'window', x: -2.6, z: -HALF_D, y: 1.35, width: 1.1, height: 0.9 },
  { wall: 'back', kind: 'window', x: 2.6, z: -HALF_D, y: 1.35, width: 1.1, height: 0.9 },
  { wall: 'back', kind: 'picture', x: 0, z: -HALF_D, y: 1.45, width: 0.8, height: 0.6 },
  { wall: 'front', kind: 'window', x: -3, z: HALF_D, y: 1.35, width: 1, height: 0.85 },
  { wall: 'front', kind: 'window', x: 3, z: HALF_D, y: 1.35, width: 1, height: 0.85 },
  { wall: 'left', kind: 'window', x: -HALF_W, z: -0.6, y: 1.35, width: 1.1, height: 0.9 },
  { wall: 'left', kind: 'picture', x: -HALF_W, z: 2, y: 1.5, width: 0.56, height: 0.42 },
  { wall: 'right', kind: 'window', x: HALF_W, z: -0.6, y: 1.35, width: 1.1, height: 0.9 },
  { wall: 'right', kind: 'picture', x: HALF_W, z: 2, y: 1.5, width: 0.56, height: 0.42 },
];

/** 방 로컬 좌표 → 그 벽을 따라가는 좌표 (벽 안쪽에서 바라볼 때 오른쪽이 +) */
export function alongWall(wall: InteriorWall, x: number, z: number): number {
  return wall === 'back' ? x : wall === 'front' ? -x : wall === 'left' ? -z : z;
}

/* ───────── 가구 ───────── */

export type FurnitureKind =
  | 'bed'
  | 'nightstand'
  | 'wardrobe'
  | 'sofa'
  | 'coffeeTable'
  | 'bookshelf'
  | 'desk'
  | 'chair'
  | 'diningTable'
  | 'kitchenShelf'
  | 'plant'
  | 'smallPlant'
  | 'vase'
  | 'tableLamp'
  | 'floorLamp'
  | 'rug'
  | 'wallClock'
  | 'wallShelf';

export type FurnitureShape = 'box' | 'round';

interface FurnitureSpec {
  /** 가구 로컬 x 방향 폭 (정면에서 본 가로) */
  width: number;
  /** 가구 로컬 z 방향 깊이 (정면 = +z) */
  depth: number;
  height: number;
  shape: FurnitureShape;
  /** 캐릭터가 통과하지 못하는 가구인지 (작은 장식·러그는 통과) */
  solid: boolean;
}

/** 가구 종류별 기본 크기. 배치에서 필요한 값만 바꿔 쓴다 */
export const FURNITURE_SPECS: Record<FurnitureKind, FurnitureSpec> = {
  bed: { width: 1.2, depth: 2.0, height: 1.0, shape: 'box', solid: true },
  nightstand: { width: 0.48, depth: 0.42, height: 0.5, shape: 'box', solid: true },
  wardrobe: { width: 1.1, depth: 0.6, height: 1.9, shape: 'box', solid: true },
  sofa: { width: 1.8, depth: 0.8, height: 0.9, shape: 'box', solid: true },
  coffeeTable: { width: 1.0, depth: 0.55, height: 0.42, shape: 'box', solid: true },
  bookshelf: { width: 0.8, depth: 0.4, height: 1.6, shape: 'box', solid: true },
  desk: { width: 1.1, depth: 0.55, height: 0.75, shape: 'box', solid: true },
  chair: { width: 0.46, depth: 0.46, height: 0.9, shape: 'box', solid: true },
  diningTable: { width: 1.0, depth: 0.8, height: 0.75, shape: 'box', solid: true },
  kitchenShelf: { width: 1.6, depth: 0.5, height: 1.6, shape: 'box', solid: true },
  plant: { width: 0.54, depth: 0.54, height: 1.0, shape: 'round', solid: true },
  smallPlant: { width: 0.22, depth: 0.22, height: 0.32, shape: 'round', solid: false },
  vase: { width: 0.18, depth: 0.18, height: 0.42, shape: 'round', solid: false },
  tableLamp: { width: 0.24, depth: 0.24, height: 0.46, shape: 'round', solid: false },
  floorLamp: { width: 0.36, depth: 0.36, height: 1.55, shape: 'round', solid: true },
  rug: { width: 1.4, depth: 1.0, height: 0.02, shape: 'box', solid: false },
  wallClock: { width: 0.5, depth: 0.08, height: 0.5, shape: 'round', solid: false },
  wallShelf: { width: 0.9, depth: 0.22, height: 0.4, shape: 'box', solid: false },
};

/** 배치 한 줄: 종류·자리·회전 (+ 기본 크기와 다른 값) */
export interface FurniturePlacement {
  kind: FurnitureKind;
  /** 방 로컬 좌표 (방 한가운데 = 0,0 / 현관문 = +z) */
  x: number;
  z: number;
  /** 회전 (0 = 정면이 현관 쪽 +z). 벽에 붙이는 가구는 90° 단위로 */
  rotY?: number;
  /** 놓이는 높이 (탁자 위 소품·벽걸이). 기본 0 = 바닥. 벽걸이(wallClock·wallShelf)는 x·z 가 벽 안쪽 면 위의 점 */
  y?: number;
  width?: number;
  depth?: number;
  height?: number;
  shape?: FurnitureShape;
}

/** 크기까지 정해진 가구 하나 (방 로컬 좌표) */
export interface FurniturePiece extends FurnitureSpec {
  /** 집 안에서 고유한 id (예: 'house-sky:bed') */
  id: string;
  kind: FurnitureKind;
  x: number;
  z: number;
  y: number;
  rotY: number;
}

const QUARTER = Math.PI / 2;

/**
 * 집마다 다른 가구 배치 (방 로컬 좌표: x -5~5, z -4(뒤 벽)~4(현관 벽)).
 * 지켜야 할 자리 (테스트로 확인)
 *  - 현관문 ~ 방 가운데 길, 들어온 자리(z≈2.1, x -2.2~2.2) → 비워 둔다
 *  - 큰 가구 사이 통로는 캐릭터 지름(0.9)보다 넉넉하게(≥1.0), 아니면 아예 못 들어갈 만큼 좁게(<0.8)
 *  - 키 큰 가구(옷장·책장·주방 선반)는 창문·액자를 가리지 않는 자리에
 * 벽에 이미 있는 것: 뒤 벽 창문 x=±2.6·액자 x=0, 옆 벽 창문 z≈-0.6·작은 액자 z=2, 앞 벽 창문 x=±3
 */
export const HOUSE_FURNITURE: Readonly<Record<string, readonly FurniturePlacement[]>> = {
  // 하늘색 지붕 집: 왼쪽 뒤 침실, 가운데 뒤 거실, 오른쪽 뒤 작업 공간, 오른쪽 주방·식탁
  'house-sky': [
    // 침실
    { kind: 'bed', x: -3.9, z: -3.0 },
    { kind: 'nightstand', x: -4.75, z: -3.73 },
    { kind: 'tableLamp', x: -4.75, z: -3.73, y: 0.5 },
    { kind: 'rug', x: -2.65, z: -3.0, width: 0.9, depth: 1.5 },
    { kind: 'wardrobe', x: -4.7, z: 1.0, rotY: QUARTER },
    // 거실
    { kind: 'rug', x: -0.1, z: -2.75, width: 2.6, depth: 2.0 },
    { kind: 'sofa', x: -0.1, z: -3.55 },
    { kind: 'coffeeTable', x: -0.1, z: -2.6, width: 0.9, depth: 0.5 },
    { kind: 'smallPlant', x: 0.12, z: -2.6, y: 0.42 },
    { kind: 'bookshelf', x: 1.62, z: -3.8 },
    { kind: 'wallClock', x: 1.62, z: -4, y: 2.05 },
    // 작업 공간 (뒤 벽 오른쪽 창문 아래)
    { kind: 'desk', x: 2.75, z: -3.725 },
    { kind: 'chair', x: 2.75, z: -2.95, rotY: Math.PI },
    // 주방·식탁 (오른쪽 뒤 구석은 비워 둔다: 책상 옆 작은 공간)
    { kind: 'kitchenShelf', x: 4.75, z: -2.0, rotY: -QUARTER },
    { kind: 'diningTable', x: 3.3, z: 0.5 },
    { kind: 'chair', x: 3.3, z: -0.35 },
    { kind: 'chair', x: 3.3, z: 1.35, rotY: Math.PI },
    { kind: 'smallPlant', x: 3.3, z: 0.5, y: 0.75 },
    // 현관 양쪽 구석 화분
    { kind: 'plant', x: -4.45, z: 3.45 },
    { kind: 'plant', x: 4.45, z: 3.45 },
  ],
  // 복숭아색 지붕 집: 오른쪽 뒤 침실(침대가 옆 벽에), 왼쪽 뒤 작업 공간, 왼쪽 앞 거실, 가운데 오른쪽 둥근 식탁
  'house-peach': [
    // 침실
    { kind: 'bed', x: 4.0, z: -2.95, rotY: -QUARTER },
    { kind: 'nightstand', x: 4.72, z: -3.78 },
    { kind: 'tableLamp', x: 4.72, z: -3.78, y: 0.5 },
    { kind: 'rug', x: 2.3, z: -2.95, width: 1.3, depth: 1.3, shape: 'round' },
    { kind: 'wallShelf', x: 5, z: -2.95, y: 1.5, rotY: -QUARTER },
    { kind: 'wardrobe', x: 4.7, z: 0.8, rotY: -QUARTER, width: 1.0 },
    // 작업 공간 (뒤 벽 왼쪽 창문 아래) + 책장
    { kind: 'desk', x: -2.6, z: -3.725 },
    { kind: 'chair', x: -2.6, z: -2.95, rotY: Math.PI },
    { kind: 'bookshelf', x: -4.8, z: -2.8, rotY: QUARTER, width: 0.9 },
    { kind: 'plant', x: -4.6, z: -3.62 },
    // 거실 (왼쪽 앞)
    { kind: 'rug', x: -3.5, z: 1.2, width: 2.5, depth: 2.5, shape: 'round' },
    { kind: 'sofa', x: -4.55, z: 1.2, rotY: QUARTER, width: 1.7 },
    { kind: 'coffeeTable', x: -3.25, z: 1.2, width: 0.8, depth: 0.8, shape: 'round' },
    { kind: 'vase', x: -3.25, z: 1.2, y: 0.42 },
    { kind: 'floorLamp', x: -4.62, z: 0.16 },
    { kind: 'plant', x: -4.45, z: 3.45 },
    // 둥근 식탁
    { kind: 'diningTable', x: 2.3, z: -0.6, width: 1.0, depth: 1.0, shape: 'round' },
    { kind: 'chair', x: 1.45, z: -0.6, rotY: QUARTER },
    { kind: 'chair', x: 3.15, z: -0.6, rotY: -QUARTER },
    { kind: 'smallPlant', x: 2.3, z: -0.6, y: 0.75 },
    // 주방 선반 (오른쪽 앞)
    { kind: 'kitchenShelf', x: 4.75, z: 3.2, rotY: -QUARTER, width: 1.3 },
  ],
};


/**
 * 업데이트 25-C: 포근이네 상점 가구 — 가운데 계산대(가구가 아니라 SHOP_COUNTER 충돌체), 양옆 벽에 선반, 오른쪽 앞 옷걸이(옷 탭).
 * 들어온 자리(z≈2.1, x -2.2~2.2)와 현관~계산대 앞 길은 비워 둔다. 공용 집 배치(HOUSE_FURNITURE)와는 따로 둔다.
 */
export const SHOP_FURNITURE: readonly FurniturePlacement[] = [
  // 왼쪽 벽: 과일·씨앗 선반 (옆 창문 z≈-0.6 을 가리지 않게 뒤쪽)
  { kind: 'kitchenShelf', x: -4.75, z: -2.9, rotY: QUARTER },
  { kind: 'floorLamp', x: -4.6, z: 0.9 },
  // 오른쪽 벽: 가구 미니어처 책장 두 칸
  { kind: 'bookshelf', x: 4.8, z: -3.35, rotY: -QUARTER },
  { kind: 'bookshelf', x: 4.8, z: -2.45, rotY: -QUARTER },
  // 오른쪽 앞: 옷걸이 (옷 탭)
  { kind: 'wardrobe', x: 4.7, z: 0.95, rotY: -QUARTER },
  // 손님 자리 러그 · 벽시계 · 현관 양쪽 화분
  { kind: 'rug', x: 0, z: -0.2, width: 2.6, depth: 1.4 },
  { kind: 'wallClock', x: 0, z: -4, y: 2.05 },
  { kind: 'plant', x: -4.45, z: 3.45 },
  { kind: 'plant', x: 4.45, z: 3.45 },
];

/** 배치 데이터 → 크기까지 정해진 가구 목록 */
export function furnitureFor(houseId: string): FurniturePiece[] {
  return piecesFor(houseId, HOUSE_FURNITURE[houseId] ?? []);
}

function piecesFor(houseId: string, placements: readonly FurniturePlacement[]): FurniturePiece[] {
  const count = new Map<string, number>();
  return placements.map((p) => {
    const n = (count.get(p.kind) ?? 0) + 1;
    count.set(p.kind, n);
    const spec = FURNITURE_SPECS[p.kind];
    return {
      ...spec,
      id: `${houseId}:${p.kind}${n > 1 ? `-${n}` : ''}`,
      kind: p.kind,
      x: p.x,
      z: p.z,
      y: p.y ?? 0,
      rotY: p.rotY ?? 0,
      width: p.width ?? spec.width,
      depth: p.depth ?? spec.depth,
      height: p.height ?? spec.height,
      shape: p.shape ?? spec.shape,
    };
  });
}

/** 가구 하나의 충돌체 (월드 좌표, 바닥 크기 그대로) — 통과해도 되는 가구면 null */
export function furnitureCollider(piece: FurniturePiece, origin: Vec2): Collider | null {
  if (!piece.solid) return null;
  const x = origin.x + piece.x;
  const z = origin.z + piece.z;
  if (piece.shape === 'round') return { type: 'circle', x, z, r: Math.max(piece.width, piece.depth) / 2, tag: 'furniture' };
  return { type: 'box', x, z, hw: piece.width / 2, hd: piece.depth / 2, rotY: piece.rotY, tag: 'furniture' };
}

export interface HouseInterior {
  /** 공간 id = 건물 id */
  id: string;
  building: Building;
  /** 방 한가운데 (월드 좌표) */
  origin: Vec2;
  /** 걸어 다닐 수 있는 범위 = 안쪽 벽면 */
  bounds: Extract<MovementBounds, { type: 'rect' }>;
  /** 네 벽(바깥쪽으로 두께만큼) + 가구 */
  colliders: readonly Collider[];
  /** 이 집의 가구 (방 로컬 좌표) */
  furniture: readonly FurniturePiece[];
  /** 실내 현관문 (앞쪽 벽 안쪽 면의 가운데) */
  door: Vec2;
  /** 들어왔을 때 서는 자리 (방 안쪽을 바라봄) */
  spawn: Pose;
  /**
   * 그리기 색 묶음 id (없으면 id). 개인 집은 'home-<템플릿>' — 공용 집 색과 섞이지 않는다.
   * 개인 집 시스템 3단계.
   */
  styleId?: string;
  /** 개인 집 배치 버전 (DB revision). 바뀌면 화면이 가구를 새로 그린다 */
  revision?: number;
  /** 업데이트 20-A: 발코니가 열려 있는지 (개인 집만). 열려 있으면 뒤 벽에 유리문 틈이 있고 이동 범위가 발코니까지 넓어진다 */
  balcony?: boolean;
}

/**
 * 방 하나 만들기: 네 벽 + 가구 충돌체 + 이동 범위 + 현관문·첫 자리.
 * 공용 집(HOUSE_FURNITURE)과 개인 집(DB 배치)이 같은 규칙으로 만들어진다.
 */
export function makeInterior(id: string, building: Building, origin: Vec2, furniture: readonly FurniturePiece[], balcony = false): HouseInterior {
  const { width: w, depth: d, wallThickness: t } = INTERIOR_ROOM;
  const wall = (x: number, z: number, hw: number, hd: number): Collider => ({ type: 'box', x, z, hw, hd, rotY: 0, tag: 'wall' });
  const furnitureColliders = furniture.map((f) => furnitureCollider(f, origin)).filter((c): c is Collider => c !== null);
  // 업데이트 20-A: 발코니가 열린 집은 뒤 벽 가운데에 유리문 틈이 생기고, 이동 범위가 발코니까지 넓어진다
  const gap = BALCONY.doorWidth / 2;
  const backZ = origin.z - d / 2 - t / 2;
  const backWall = balcony
    ? [
        wall(origin.x - (w / 2 + t + gap) / 2, backZ, (w / 2 + t - gap) / 2, t / 2),
        wall(origin.x + (w / 2 + t + gap) / 2, backZ, (w / 2 + t - gap) / 2, t / 2),
      ]
    : [wall(origin.x, backZ, w / 2 + t, t / 2)];
  const bb = balconyBounds(origin);
  return {
    id,
    building,
    origin,
    bounds: { type: 'rect', minX: origin.x - w / 2, maxX: origin.x + w / 2, minZ: balcony ? bb.minZ : origin.z - d / 2, maxZ: origin.z + d / 2 },
    ...(balcony ? { balcony: true } : {}),
    colliders: [
      ...backWall, // 뒤
      wall(origin.x, origin.z + d / 2 + t / 2, w / 2 + t, t / 2), // 앞 (현관문이 있는 벽)
      wall(origin.x - w / 2 - t / 2, origin.z, t / 2, d / 2 + t), // 왼쪽
      wall(origin.x + w / 2 + t / 2, origin.z, t / 2, d / 2 + t), // 오른쪽
      ...furnitureColliders,
    ],
    furniture,
    door: { x: origin.x, z: origin.z + d / 2 },
    // rotY = π → -z(방 안쪽)를 바라본다
    spawn: { x: origin.x, z: origin.z + d / 2 - SPAWN_INSET, rotY: Math.PI },
  };
}

function buildInterior(building: Building, index: number): HouseInterior {
  const origin = { x: ORIGIN_BASE.x, z: ORIGIN_BASE.z + index * ORIGIN_SPACING };
  return makeInterior(building.id, building, origin, furnitureFor(building.id));
}

/** 들어갈 수 있는 집 (kind === 'house') 의 실내 */
export const HOUSE_INTERIORS: readonly HouseInterior[] = BUILDINGS.filter((b) => b.kind === 'house').map(buildInterior);

/**
 * 업데이트 25-C: 포근이네 상점 실내 (마을 "작은 상점" 건물 문으로 드나든다).
 * 집 목록(HOUSE_INTERIORS)에는 넣지 않는다 — 집 개수·집 문 목록은 그대로, getHouseInterior('shop') 로만 찾는다.
 * 이름은 실내에서 보이는 "포근이네 상점" (문 위치·방향은 마을 건물 그대로).
 */
function buildShopInterior(): HouseInterior {
  const building = BUILDINGS.find((b) => b.id === SHOP_SPACE);
  if (!building) throw new Error('작은 상점 건물이 없어요.');
  const base = makeInterior(SHOP_SPACE, { ...building, name: SHOP_INTERIOR_NAME }, SHOP_ORIGIN, piecesFor(SHOP_SPACE, SHOP_FURNITURE));
  const counter: Collider = { type: 'box', x: SHOP_ORIGIN.x + SHOP_COUNTER.x, z: SHOP_ORIGIN.z + SHOP_COUNTER.z, hw: SHOP_COUNTER.hw, hd: SHOP_COUNTER.hd, rotY: 0, tag: 'furniture' };
  return { ...base, colliders: [...base.colliders, counter] };
}

export const SHOP_INTERIOR: HouseInterior = buildShopInterior();

/* ───────── 개인 집 실내 등록 (개인 집 시스템 3단계) ─────────
 * 개인 집은 DB 배치로 실내가 정해져서 공용 집처럼 고정 목록에 둘 수 없다.
 * 검증을 마친 실내를 여기에 등록하면 getHouseInterior(space) 가 찾아 주고,
 * 이동 규칙·가구 사용·그리기가 공용 집과 같은 코드를 그대로 쓴다.
 *  - 서버: 집에 들어간 사람(holder)이 있는 동안만 등록 → 모두 나가면 지운다
 *  - 클라: 내 집 정보를 받으면 등록, 로그아웃·마을 이동 때 지운다
 * 'home:' 으로 시작하는 공간만 등록할 수 있다 (공용 집 id 를 덮어쓰지 못하게).
 */
const DYNAMIC_PREFIX = 'home:';
const dynamicInteriors = new Map<string, { interior: HouseInterior; holders: Set<string> }>();

/** 실내 등록 (같은 id 가 있으면 새 값으로 바꾸고 holder 를 더한다) */
export function registerDynamicInterior(interior: HouseInterior, holder: string): void {
  if (!interior.id.startsWith(DYNAMIC_PREFIX)) throw new Error(`개인 집 공간만 등록할 수 있어요: ${interior.id}`);
  const entry = dynamicInteriors.get(interior.id);
  if (entry) {
    entry.interior = interior;
    entry.holders.add(holder);
  } else {
    dynamicInteriors.set(interior.id, { interior, holders: new Set([holder]) });
  }
}

/** holder 하나를 뺀다. 남은 holder 가 없으면 실내를 지운다 */
export function releaseDynamicInterior(id: string, holder: string): void {
  const entry = dynamicInteriors.get(id);
  if (!entry) return;
  entry.holders.delete(holder);
  if (entry.holders.size === 0) dynamicInteriors.delete(id);
}

/** 지금 등록된 개인 집 실내 수 (테스트·정리 확인용) */
export function dynamicInteriorCount(): number {
  return dynamicInteriors.size;
}

/** 공간 id → 실내 (마을이거나 모르는 id 면 null) */
export function getHouseInterior(space: string): HouseInterior | null {
  if (!space) return null;
  if (space.startsWith(DYNAMIC_PREFIX)) return dynamicInteriors.get(space)?.interior ?? null;
  if (space === SHOP_SPACE) return SHOP_INTERIOR;
  return HOUSE_INTERIORS.find((h) => h.id === space) ?? null;
}

/** 들어온 자리 후보: 가운데 → 양옆. 같은 집에 먼저 들어온 사람과 겹치지 않는 첫 자리 */
const SPAWN_OFFSETS = [0, -1.1, 1.1, -2.2, 2.2] as const;
/** 들어온 자리 후보의 x 간격 (배치 검사가 같은 값을 쓴다) */
export const INTERIOR_SPAWN_OFFSETS: readonly number[] = SPAWN_OFFSETS;
/** 이보다 가까우면 "겹친다"고 본다 (캐릭터 두 명의 몸 반지름 합 정도) */
const SPAWN_CLEARANCE = 0.95;

/** 이 집에 들어올 때 설 자리 — occupied: 이미 그 집 안에 있는 사람들의 위치 */
export function interiorSpawnFor(interior: HouseInterior, occupied: readonly Vec2[] = []): Pose {
  return findInteriorSpawn(interior, occupied) ?? { ...interior.spawn };
}

/**
 * 들어온 자리 후보 중 아무도 서 있지 않은 첫 자리. 모두 막혀 있으면 null (개인 집 손님 입장 — 4-7단계:
 * 빈자리가 없으면 겹쳐 세우지 않고 입장을 거절한다). 후보 자리가 가구로 막히지 않는 것은 배치 검사가 보장한다.
 */
export function findInteriorSpawn(interior: HouseInterior, occupied: readonly Vec2[] = []): Pose | null {
  for (const dx of SPAWN_OFFSETS) {
    const x = interior.spawn.x + dx;
    const z = interior.spawn.z;
    if (occupied.every((o) => Math.hypot(o.x - x, o.z - z) >= SPAWN_CLEARANCE)) return { x, z, rotY: interior.spawn.rotY };
  }
  return null;
}

/** 두 캐릭터가 겹친다고 보는 거리 (입장 자리·마을로 돌아갈 자리 검사에 같이 쓴다) */
export const CHARACTER_CLEARANCE = SPAWN_CLEARANCE;

/** 이 공간에서 쓰는 이동 규칙 — 서버(최종 이동)와 클라(예측 이동)가 똑같이 쓴다 */
export function movementOptionsFor(space: string): MovementOptions {
  // 업데이트 3-A: 광산 동굴 (벽 + 바위 기둥 + 동굴 범위)
  if (isMineSpace(space)) return { colliders: MINE.colliders, bounds: MINE.bounds };
  // 업데이트 24-B: 깊은 광산 (벽 + 바위 기둥 + 광석 바위 + 범위)
  if (isDeepMineSpace(space)) return { colliders: MINE2.colliders, bounds: MINE2.bounds };
  // 업데이트 8-3A: 모험의 숲 (울타리 + 나무·바위 + 숲 범위)
  if (isAdventureSpace(space)) return { colliders: ADVENTURE.colliders, bounds: ADVENTURE.bounds };
  // 업데이트 23-C: 수정 동굴 (바위벽 + 수정 기둥·바위 + 동굴 범위)
  if (isCaveSpace(space)) return { colliders: CAVE.colliders, bounds: CAVE.bounds };
  // 업데이트 20-C: 숨바꼭질 숲 (울타리 + 나무·숨는 자리 + 숲 범위)
  if (isHideSeekSpace(space)) return { colliders: HIDE_FIELD_DEF.colliders, bounds: HIDE_FIELD_DEF.bounds };
  const interior = getHouseInterior(space);
  // 마을은 옵션 없이 = 기존 이동 규칙 그대로
  return interior ? { colliders: interior.colliders, bounds: interior.bounds } : {};
}

/**
 * 업데이트 25-C: 이 공간에서 (x, z) 반지름 r 원이 막혔는지 (마을 = isCircleBlocked 그대로).
 * 다른 공간은 그 공간의 이동 범위(사각형) 밖이거나 충돌체와 겹치면 막힘. 공간에 사는 주민(포근이)의 산책 자리 검사에 쓴다.
 */
export function isCircleBlockedIn(space: string, x: number, z: number, r: number): boolean {
  if (!space) return isCircleBlocked(x, z, r);
  const { colliders = [], bounds } = movementOptionsFor(space);
  if (bounds && bounds.type === 'rect' && (x - r < bounds.minX || x + r > bounds.maxX || z - r < bounds.minZ || z + r > bounds.maxZ)) return true;
  return colliders.some((c) => circleOverlapsCollider(x, z, r, c));
}

/** 바깥 현관문 위치 (건물 정면 벽 가운데). 건물 위치·방향이 바뀌면 같이 바뀐다 */
export function houseDoorPoint(b: Building): Vec2 {
  return localToWorld(b.x, b.z, b.rotY, 0, b.depth / 2);
}

/** (x, z)가 이 집 현관문 앞 range 안인지 — 문 "앞쪽"(정면 바깥)에 있을 때만 */
export function isAtHouseDoor(b: Building, x: number, z: number, range = HOUSE_DOOR_RANGE): boolean {
  const local = worldToLocal(b.x, b.z, b.rotY, x, z);
  if (local.z < b.depth / 2) return false;
  return Math.hypot(local.x, local.z - b.depth / 2) <= range;
}

/** (x, z)가 실내 현관문 앞 range 안인지 */
export function isAtInteriorDoor(interior: HouseInterior, x: number, z: number, range = HOUSE_DOOR_RANGE): boolean {
  return Math.hypot(x - interior.door.x, z - interior.door.z) <= range;
}

/** 마을 안 좌표인지 (실내 좌표가 마을 위치로 쓰이는 것을 막는 검사) */
export function isVillagePosition(x: number, z: number): boolean {
  return Number.isFinite(x) && Number.isFinite(z) && Math.hypot(x, z) <= WORLD.WALKABLE_RADIUS + 0.5;
}

/**
 * 집에서 나와 설 자리.
 * 들어가기 전 마을 위치가 안전하면(마을 안 + 아무것과도 겹치지 않음) 그 자리·방향 그대로,
 * 아니면 문 앞 길 끝(doorstep)에서 마을 쪽을 바라보게.
 */
export function houseExitPose(b: Building, saved: Pose | null | undefined): Pose {
  if (saved && isVillagePosition(saved.x, saved.z) && !isCircleBlocked(saved.x, saved.z)) {
    return { x: saved.x, z: saved.z, rotY: saved.rotY };
  }
  const step = doorstep(b);
  return { x: step.x, z: step.z, rotY: b.rotY };
}
