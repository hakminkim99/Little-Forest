/**
 * 실내 가구 배치 검사 (개인 집 시스템 4-2단계).
 *
 * 서버(편집 요청 검사)·클라이언트(미리보기)·테스트가 이 파일 하나를 함께 쓴다 → 같은 배치면 언제나 같은 결과.
 * 모두 순수 함수다: 브라우저·DOM·three.js 를 쓰지 않고, 입력 배열·객체를 바꾸지 않고, 캐시도 두지 않는다.
 *
 * 좌표는 방 로컬 (방 한가운데 = 0,0 · x −5~5 · z −4(뒤 벽)~4(현관 벽)), 크기는 언제나 FURNITURE_SPECS
 * (공용 집은 배치 한 줄에 크기를 따로 줄 수 있어서 FurniturePiece 의 width·depth·height 를 그대로 쓴다).
 *
 * 검사 순서 (먼저 걸린 것 하나를 돌려준다)
 *  1. 개수 (집당 40개)              → layout_limit
 *  2. 한 줄씩: id·종류              → invalid_furniture
 *              숫자·방 안           → invalid_position
 *              90° 단위 회전        → invalid_rotation
 *  3. 가구끼리 겹침                  → overlap
 *  4. 키 큰 가구가 창문·액자를 가림   → window_blocked
 *  5. 현관문 앞 (나가기 범위 + 여유)  → door_blocked
 *  6. 들어온 자리 5곳                → spawn_blocked
 *  7. 걸을 수 있는 바닥이 한 덩어리   → walkway_blocked
 */
import { PLAYER_RADIUS } from '../constants';
import { circleOverlapsCollider, type Collider } from './colliders';
import {
  HOME_MAX_FURNITURE,
  checkHomeFurniture,
  homeFurniturePiece,
  homeRotStepOf,
  homeRotYOfStep,
  isHomeFurnitureKind,
  isHomeRotStep,
  type HomeEditCode,
  type HomeFurniture,
  type HomeFurnitureKind,
  type HomeRotStep,
} from './homeFurniture';
import {
  FURNITURE_SPECS,
  HOUSE_DOOR_RANGE,
  INTERIOR_DOOR_INSIDE_INSET,
  INTERIOR_OPENINGS,
  INTERIOR_ROOM,
  INTERIOR_SPAWN_INSET,
  INTERIOR_SPAWN_OFFSETS,
  alongWall,
  furnitureCollider,
  type FurnitureKind,
  type FurniturePiece,
  type InteriorWall,
  type WallOpening,
} from './interior';

const HALF_W = INTERIOR_ROOM.width / 2;
const HALF_D = INTERIOR_ROOM.depth / 2;
const ORIGIN = { x: 0, z: 0 } as const;

/**
 * 겹침·경계 판정 여유. 딱 맞닿은 가구(경계가 같은 선)는 겹침이 아니다.
 * DB 가 좌표를 real(float32)로 저장해 생기는 오차(5 m 에서 약 2e-7)보다 크게 잡아,
 * 저장 전·후 같은 배치의 판정이 바뀌지 않게 한다.
 */
export const LAYOUT_EPSILON = 1e-5;

/** 편집 좌표 격자 (m). 새로 놓거나 옮기는 자리는 이 격자에 맞춘다 */
export const HOME_GRID = 0.05;
/** 1 m 안의 격자 칸 수 (정수로 곱하고 나눠 0.05 의 2진 오차를 줄인다) */
const GRID_PER_METER = 20;

/** 걸을 수 있는 바닥을 셀 때 쓰는 칸 크기 (m) — 방 10×8 → 200×160 칸 */
export const WALKABLE_CELL = 0.05;

/* ───────── 가구 분류 (예외는 종류별로 이름을 적어 둔다) ───────── */

/** 벽에 거는 것: 바닥 규칙(겹침·창문·통로)에서 빠진다. 공용 집에만 있다 (개인 집 종류가 아님) */
export const WALL_MOUNTED_KINDS: readonly FurnitureKind[] = ['wallClock', 'wallShelf'];
/** 탁자·협탁 위에 올리는 소품: 바닥을 차지하지 않는다. 공용 집에만 있다 */
export const TABLETOP_KINDS: readonly FurnitureKind[] = ['smallPlant', 'vase', 'tableLamp'];
/**
 * 다른 가구 밑에 깔려도 되는 것: 러그 (높이 2 cm, 충돌체 없음 — 그 위에 소파·탁자를 놓는다).
 * 러그끼리는 겹치면 안 된다 (같은 높이라 화면에서 깜빡인다).
 */
export const UNDERLAY_KINDS: readonly FurnitureKind[] = ['rug'];

/** 바닥에 놓여 바닥 규칙을 받는 가구인지 */
export function isFloorPiece(p: Pick<FurniturePiece, 'kind'>): boolean {
  return !WALL_MOUNTED_KINDS.includes(p.kind) && !TABLETOP_KINDS.includes(p.kind);
}

/** 두 가구가 서로 겹쳐도 되는지 (한쪽이 러그이고 다른 쪽이 러그가 아닐 때만) */
export function mayOverlap(a: Pick<FurniturePiece, 'kind'>, b: Pick<FurniturePiece, 'kind'>): boolean {
  const ua = UNDERLAY_KINDS.includes(a.kind);
  const ub = UNDERLAY_KINDS.includes(b.kind);
  return ua !== ub;
}

/* ───────── 결과 ───────── */

/** 배치 검사가 돌려주는 코드 (HomeEditCode 의 일부) */
export type HomeLayoutCode = Extract<
  HomeEditCode,
  | 'layout_limit'
  | 'invalid_furniture'
  | 'invalid_position'
  | 'invalid_rotation'
  | 'overlap'
  | 'window_blocked'
  | 'door_blocked'
  | 'spawn_blocked'
  | 'walkway_blocked'
>;

export type LayoutCheck = { ok: true } | { ok: false; code: HomeLayoutCode; reason: string; furnitureIds: string[] };

const REASONS: Record<HomeLayoutCode, string> = {
  layout_limit: `가구는 ${HOME_MAX_FURNITURE}개까지 놓을 수 있어요.`,
  invalid_furniture: '놓을 수 없는 가구예요.',
  invalid_position: '방 안에 놓아 주세요.',
  invalid_rotation: '가구는 90도씩만 돌릴 수 있어요.',
  overlap: '다른 가구와 겹쳐요.',
  window_blocked: '키 큰 가구가 창문을 가려요.',
  door_blocked: '현관 앞은 비워 두어야 해요.',
  spawn_blocked: '집에 들어오는 자리를 비워 두어야 해요.',
  walkway_blocked: '가구 때문에 지나갈 수 없는 곳이 생겨요.',
};

function fail(code: HomeLayoutCode, furnitureIds: string[] = []): LayoutCheck {
  return { ok: false, code, reason: REASONS[code], furnitureIds };
}

/* ───────── 바닥 사각형 ───────── */

export interface Footprint {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/**
 * 가구 바닥 사각형 (방 로컬, 축 정렬). 90° 단위로만 돌리므로 홀수 단계면 폭·깊이가 서로 바뀐다.
 * 각도에서 cos·sin 을 계산하지 않고 단계로 정한다 → DB(float32) 의 π/2 오차가 크기에 섞이지 않는다.
 * 둥근 가구(화분·둥근 탁자)도 사각형으로 넉넉히 잡는다. 90° 단위가 아니면 null.
 */
export function layoutFootprint(p: Pick<FurniturePiece, 'x' | 'z' | 'rotY' | 'width' | 'depth'>): Footprint | null {
  const step = homeRotStepOf(p.rotY);
  if (step === null) return null;
  const swap = step % 2 === 1;
  const hx = (swap ? p.depth : p.width) / 2;
  const hz = (swap ? p.width : p.depth) / 2;
  return { minX: p.x - hx, maxX: p.x + hx, minZ: p.z - hz, maxZ: p.z + hz };
}

function overlaps(a: Footprint, b: Footprint): boolean {
  return Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX) > LAYOUT_EPSILON && Math.min(a.maxZ, b.maxZ) - Math.max(a.minZ, b.minZ) > LAYOUT_EPSILON;
}

function insideRoom(f: Footprint): boolean {
  return f.minX >= -HALF_W - LAYOUT_EPSILON && f.maxX <= HALF_W + LAYOUT_EPSILON && f.minZ >= -HALF_D - LAYOUT_EPSILON && f.maxZ <= HALF_D + LAYOUT_EPSILON;
}

/* ───────── 부분 검사 (테스트·미리보기에서 따로 쓸 수 있게 공개) ───────── */

/** 서로 겹치는 바닥 가구 쌍 (러그 밑 깔기는 예외). 40개면 최대 780쌍 — 모든 쌍을 그대로 본다 */
export function findFurnitureOverlaps(pieces: readonly FurniturePiece[]): [FurniturePiece, FurniturePiece][] {
  const floor = pieces.filter(isFloorPiece).map((p) => ({ p, f: layoutFootprint(p) }));
  const out: [FurniturePiece, FurniturePiece][] = [];
  for (let i = 0; i < floor.length; i++) {
    for (let j = i + 1; j < floor.length; j++) {
      const a = floor[i];
      const b = floor[j];
      if (!a.f || !b.f || mayOverlap(a.p, b.p)) continue;
      if (overlaps(a.f, b.f)) out.push([a.p, b.p]);
    }
  }
  return out;
}

/** 벽에서 이만큼 안쪽까지 붙은 가구가 그 벽의 창문·액자를 가릴 수 있다 */
const WALL_NEAR = 0.35;

/**
 * 창문·액자를 가리는 가구. 기준 (공용 집·기본 템플릿을 만들 때 쓰던 테스트 규칙 그대로):
 * 바닥 가구가 그 벽에 0.35 m 안으로 붙어 있고, 가구 높이가 창문 아래쪽 끝보다 높고,
 * 벽을 따라 본 가구 폭이 창문 폭과 겹치면 가린다. 러그·낮은 탁자처럼 창문 아래까지만 오는 가구는 괜찮다.
 */
export function findBlockedOpenings(pieces: readonly FurniturePiece[]): { piece: FurniturePiece; opening: WallOpening }[] {
  const out: { piece: FurniturePiece; opening: WallOpening }[] = [];
  for (const p of pieces) {
    if (!isFloorPiece(p) || p.y !== 0) continue;
    const fp = layoutFootprint(p);
    if (!fp) continue;
    const near: Record<InteriorWall, boolean> = {
      back: fp.minZ < -HALF_D + WALL_NEAR,
      front: fp.maxZ > HALF_D - WALL_NEAR,
      left: fp.minX < -HALF_W + WALL_NEAR,
      right: fp.maxX > HALF_W - WALL_NEAR,
    };
    for (const o of INTERIOR_OPENINGS) {
      if (p.height <= o.y - o.height / 2) continue;
      if (!near[o.wall]) continue;
      const a = alongWall(o.wall, fp.minX, fp.minZ);
      const b = alongWall(o.wall, fp.maxX, fp.maxZ);
      const c = alongWall(o.wall, o.x, o.z);
      if (Math.max(a, b) > c - o.width / 2 + LAYOUT_EPSILON && Math.min(a, b) < c + o.width / 2 - LAYOUT_EPSILON) out.push({ piece: p, opening: o });
    }
  }
  return out;
}

/** 부딪히는 가구의 충돌체 (방 로컬). 이동·서버와 같은 furnitureCollider 를 쓴다 */
function solidColliders(pieces: readonly FurniturePiece[]): { piece: FurniturePiece; c: Collider }[] {
  const out: { piece: FurniturePiece; c: Collider }[] = [];
  for (const p of pieces) {
    const c = furnitureCollider(p, ORIGIN);
    if (c) out.push({ piece: p, c });
  }
  return out;
}

/** 실내 현관문 (방 로컬) */
export const LAYOUT_DOOR = { x: 0, z: HALF_D } as const;

/** 현관문 앞 나가기 범위 + 여유(0.6) 안에 들어온 부딪히는 가구 */
export function findDoorBlockers(pieces: readonly FurniturePiece[]): FurniturePiece[] {
  return solidColliders(pieces)
    .filter(({ c }) => circleOverlapsCollider(LAYOUT_DOOR.x, LAYOUT_DOOR.z, HOUSE_DOOR_RANGE + 0.6, c))
    .map(({ piece }) => piece);
}

/** 반드시 서 있을 수 있어야 하는 자리: 들어온 자리 5곳 + 나갈 때 서는 현관 안쪽 */
export function layoutSpawnPoints(): { x: number; z: number }[] {
  return INTERIOR_SPAWN_OFFSETS.map((dx) => ({ x: dx, z: HALF_D - INTERIOR_SPAWN_INSET }));
}
export const LAYOUT_DOOR_INSIDE = { x: 0, z: HALF_D - INTERIOR_DOOR_INSIDE_INSET } as const;

/** 반지름 r 인 캐릭터가 (x, z) 에 설 수 있는지 (방 로컬: 벽 안 + 부딪히는 가구와 안 겹침) */
export function isLayoutStandable(pieces: readonly FurniturePiece[], x: number, z: number, r = PLAYER_RADIUS): boolean {
  if (x < -HALF_W + r || x > HALF_W - r || z < -HALF_D + r || z > HALF_D - r) return false;
  return !solidColliders(pieces).some(({ c }) => circleOverlapsCollider(x, z, r, c));
}

/** 들어온 자리·현관 안쪽 가운데 가구에 막힌 곳과 막은 가구 */
export function findBlockedSpawns(pieces: readonly FurniturePiece[], r = PLAYER_RADIUS): { point: { x: number; z: number }; blockers: FurniturePiece[] }[] {
  const solid = solidColliders(pieces);
  const out: { point: { x: number; z: number }; blockers: FurniturePiece[] }[] = [];
  for (const point of [...layoutSpawnPoints(), LAYOUT_DOOR_INSIDE]) {
    const blockers = solid.filter(({ c }) => circleOverlapsCollider(point.x, point.z, r, c)).map(({ piece }) => piece);
    if (blockers.length) out.push({ point, blockers });
  }
  return out;
}

/**
 * 반지름 r 인 캐릭터가 서 있을 수 있는 바닥 칸 덩어리들의 넓이 (m², 큰 순).
 * 방을 0.05 m 칸으로 나누고 칸 가운데에 캐릭터 원을 놓아 본다 (가구 중심점이 아니라 실제 충돌체·몸 반지름으로).
 * 빠르게: 칸마다 모든 가구를 보지 않고, 가구마다 (충돌체 + r) 를 덮는 칸만 정확히 검사해 막힌 칸을 표시한다.
 * 그다음 위·아래·옆으로 이어진 칸을 한 덩어리로 센다. 몸보다 좁은 틈은 칸이 비지 않아 통로가 되지 않는다.
 */
export function walkableRegions(pieces: readonly FurniturePiece[], r = PLAYER_RADIUS): number[] {
  const step = WALKABLE_CELL;
  const nx = Math.round(INTERIOR_ROOM.width / step);
  const nz = Math.round(INTERIOR_ROOM.depth / step);
  const cx = (i: number) => -HALF_W + (i + 0.5) * step;
  const cz = (k: number) => -HALF_D + (k + 0.5) * step;
  const blocked = new Uint8Array(nx * nz);
  for (let i = 0; i < nx; i++) {
    for (let k = 0; k < nz; k++) {
      const x = cx(i);
      const z = cz(k);
      if (x < -HALF_W + r || x > HALF_W - r || z < -HALF_D + r || z > HALF_D - r) blocked[i * nz + k] = 1;
    }
  }
  for (const { c } of solidColliders(pieces)) {
    let ex: number;
    let ez: number;
    if (c.type === 'circle') {
      ex = c.r;
      ez = c.r;
    } else {
      const cos = Math.abs(Math.cos(c.rotY));
      const sin = Math.abs(Math.sin(c.rotY));
      ex = c.hw * cos + c.hd * sin;
      ez = c.hw * sin + c.hd * cos;
    }
    const i0 = Math.max(0, Math.floor((c.x - ex - r + HALF_W) / step) - 1);
    const i1 = Math.min(nx - 1, Math.ceil((c.x + ex + r + HALF_W) / step) + 1);
    const k0 = Math.max(0, Math.floor((c.z - ez - r + HALF_D) / step) - 1);
    const k1 = Math.min(nz - 1, Math.ceil((c.z + ez + r + HALF_D) / step) + 1);
    for (let i = i0; i <= i1; i++) {
      for (let k = k0; k <= k1; k++) {
        const idx = i * nz + k;
        if (!blocked[idx] && circleOverlapsCollider(cx(i), cz(k), r, c)) blocked[idx] = 1;
      }
    }
  }
  const seen = new Uint8Array(nx * nz);
  const sizes: number[] = [];
  const stack: number[] = [];
  for (let start = 0; start < nx * nz; start++) {
    if (seen[start] || blocked[start]) continue;
    let n = 0;
    seen[start] = 1;
    stack.push(start);
    while (stack.length) {
      const idx = stack.pop()!;
      n++;
      const i = Math.floor(idx / nz);
      const k = idx - i * nz;
      if (i > 0) visit(idx - nz);
      if (i < nx - 1) visit(idx + nz);
      if (k > 0) visit(idx - 1);
      if (k < nz - 1) visit(idx + 1);
    }
    sizes.push(n * step * step);
  }
  return sizes.sort((a, b) => b - a);

  function visit(j: number) {
    if (seen[j] || blocked[j]) return;
    seen[j] = 1;
    stack.push(j);
  }
}

/* ───────── 전체 검사 ───────── */

export interface InteriorLayoutOptions {
  /** 가구 수 상한 (개인 집 = 40). 없으면 세지 않는다 (공용 집) */
  maxPieces?: number;
}

/**
 * 크기까지 정해진 가구 목록(공용 집·개인 집 공통) 전체 검사.
 * 바닥 가구는 방 안·90° 단위여야 하고, 벽걸이·탁자 위 소품은 자리(가운데)만 방 안이면 된다.
 */
export function checkInteriorLayout(pieces: readonly FurniturePiece[], options: InteriorLayoutOptions = {}): LayoutCheck {
  if (!Array.isArray(pieces)) return fail('invalid_furniture');
  if (options.maxPieces !== undefined && pieces.length > options.maxPieces) return fail('layout_limit');
  const ids = new Set<string>();
  for (const p of pieces) {
    if (!p || typeof p.id !== 'string' || !p.id || ids.has(p.id)) return fail('invalid_furniture', p && typeof p.id === 'string' ? [p.id] : []);
    ids.add(p.id);
    if (!Object.prototype.hasOwnProperty.call(FURNITURE_SPECS, p.kind)) return fail('invalid_furniture', [p.id]);
    if (![p.x, p.z, p.y, p.width, p.depth, p.height].every((v) => typeof v === 'number' && Number.isFinite(v))) return fail('invalid_position', [p.id]);
    if (p.width <= 0 || p.depth <= 0 || p.height < 0 || p.y < 0) return fail('invalid_position', [p.id]);
    if (typeof p.rotY !== 'number' || homeRotStepOf(p.rotY) === null) return fail('invalid_rotation', [p.id]);
    if (isFloorPiece(p)) {
      if (!insideRoom(layoutFootprint(p)!)) return fail('invalid_position', [p.id]);
    } else if (Math.abs(p.x) > HALF_W + LAYOUT_EPSILON || Math.abs(p.z) > HALF_D + LAYOUT_EPSILON) {
      return fail('invalid_position', [p.id]);
    }
  }
  const pair = findFurnitureOverlaps(pieces)[0];
  if (pair) return fail('overlap', [pair[0].id, pair[1].id]);
  const covered = findBlockedOpenings(pieces)[0];
  if (covered) return fail('window_blocked', [covered.piece.id]);
  const door = findDoorBlockers(pieces);
  if (door.length) return fail('door_blocked', door.map((p) => p.id));
  const spawn = findBlockedSpawns(pieces)[0];
  if (spawn) return fail(spawn.point === LAYOUT_DOOR_INSIDE ? 'door_blocked' : 'spawn_blocked', spawn.blockers.map((p) => p.id));
  if (walkableRegions(pieces).length !== 1) return fail('walkway_blocked');
  return { ok: true };
}

/**
 * 개인 집 배치 전체 검사 (DB 행 모양). 종류는 개인 집 허용 목록만, 크기는 FURNITURE_SPECS 에서만.
 * 저장된 배치는 0.05 m 격자가 아닐 수 있다 (기본 템플릿 4.725 등) → 격자는 편집할 때 새 자리에만 맞춘다.
 */
export function checkHomeLayout(furniture: readonly HomeFurniture[]): LayoutCheck {
  if (!Array.isArray(furniture)) return fail('invalid_furniture');
  if (furniture.length > HOME_MAX_FURNITURE) return fail('layout_limit');
  const pieces: FurniturePiece[] = [];
  for (const row of furniture) {
    const id = row && typeof row.id === 'string' ? row.id : '';
    if (!row || !id || !isHomeFurnitureKind(row.kind)) return fail('invalid_furniture', id ? [id] : []);
    if (![row.x, row.z].every((v) => typeof v === 'number' && Number.isFinite(v))) return fail('invalid_position', [id]);
    if (typeof row.rotY !== 'number' || homeRotStepOf(row.rotY) === null) return fail('invalid_rotation', [id]);
    const one = checkHomeFurniture(row);
    if (!one.ok) return fail(one.reason === 'variant' ? 'invalid_furniture' : one.reason === 'rotation' ? 'invalid_rotation' : 'invalid_position', [id]);
    pieces.push(homeFurniturePiece(row));
  }
  return checkInteriorLayout(pieces, { maxPieces: HOME_MAX_FURNITURE });
}

/* ───────── 편집 입력 정규화 ───────── */

/** 좌표 하나를 0.05 m 격자에 (−0 은 0 으로). 숫자가 아니면 null */
export function snapHomeCoord(v: unknown): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  const n = Math.round(v * GRID_PER_METER);
  return n === 0 ? 0 : n / GRID_PER_METER;
}

export type NormalizedPlacement = { ok: true; x: number; z: number; rotStep: HomeRotStep; rotY: number } | { ok: false; code: 'invalid_position' | 'invalid_rotation' };

/** 편집 요청의 자리·회전 → 격자에 맞춘 좌표 + 회전 단계(0~3) + 라디안. 방 안인지는 배치 검사가 본다 */
export function normalizeHomePlacement(input: { x: unknown; z: unknown; rotStep: unknown }): NormalizedPlacement {
  const x = snapHomeCoord(input.x);
  const z = snapHomeCoord(input.z);
  if (x === null || z === null) return { ok: false, code: 'invalid_position' };
  if (!isHomeRotStep(input.rotStep)) return { ok: false, code: 'invalid_rotation' };
  return { ok: true, x, z, rotStep: input.rotStep, rotY: homeRotYOfStep(input.rotStep) };
}

/** 편집 하나 (서버 메시지 처리에서 쓸 모양 — 4-3단계) */
export type HomeLayoutEdit =
  | { type: 'place'; id: string; kind: HomeFurnitureKind; x: number; z: number; rotStep: HomeRotStep }
  | { type: 'move'; id: string; x: number; z: number; rotStep: HomeRotStep }
  | { type: 'remove'; id: string };

export type AppliedEdit = { ok: true; furniture: HomeFurniture[] } | { ok: false; code: HomeLayoutCode | 'not_found' };

/**
 * 편집을 적용한 "새 배치"를 만든다 (입력 배열은 그대로 두고 새 배열을 돌려준다).
 * 자리는 격자에 맞춘다. 결과가 규칙에 맞는지는 checkHomeLayout 으로 따로 본다.
 * place 의 id 는 검사용 임시 id 다 — 실제 id 는 DB 가 만든다.
 */
export function applyHomeLayoutEdit(furniture: readonly HomeFurniture[], edit: HomeLayoutEdit): AppliedEdit {
  const index = furniture.findIndex((f) => f.id === edit.id);
  if (edit.type === 'remove') {
    if (index < 0) return { ok: false, code: 'not_found' };
    return { ok: true, furniture: furniture.filter((_, i) => i !== index) };
  }
  const at = normalizeHomePlacement(edit);
  if (!at.ok) return { ok: false, code: at.code };
  if (edit.type === 'place') {
    if (index >= 0) return { ok: false, code: 'invalid_furniture' };
    if (!isHomeFurnitureKind(edit.kind)) return { ok: false, code: 'invalid_furniture' };
    return { ok: true, furniture: [...furniture, { id: edit.id, kind: edit.kind, x: at.x, z: at.z, rotY: at.rotY, variant: null }] };
  }
  if (index < 0) return { ok: false, code: 'not_found' };
  return { ok: true, furniture: furniture.map((f, i) => (i === index ? { ...f, x: at.x, z: at.z, rotY: at.rotY } : f)) };
}
