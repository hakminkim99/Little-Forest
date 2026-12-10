/**
 * 개인 집 가구 한 줄 (개인 집 시스템 2단계) — 공용 집 배치(HOUSE_FURNITURE)와 완전히 따로 쓰는 데이터.
 *
 * - 개인 집 배치의 정답은 DB(home_furniture)다. 서버가 불러와 검사한 뒤 소유자에게만 보낸다.
 * - 저장하는 것: 인스턴스 id · 종류 · 방 로컬 좌표(x, z) · 회전(rotY, 라디안) · 외형(variant, 선택).
 *   크기·모양·충돌 여부는 저장하지 않는다 → 언제나 FURNITURE_SPECS 에서 꺼낸다 (클라가 충돌체를 정할 수 없음).
 * - 좌표계는 공용 집과 같다: 방 한가운데 = (0, 0), 현관문 = +z 벽, x -5~5, z -4~4. 회전 0 = 정면이 +z.
 * - 높이(y)는 저장하지 않는다 → 바닥에 놓는 가구만 쓸 수 있다 (탁자 위 소품·벽걸이는 제외).
 *
 * 아래 값은 supabase/migrations/20261211000000_personal_homes.sql 의 check·trigger 와 같아야 한다 (테스트로 확인).
 */
import { FURNITURE_SPECS, INTERIOR_ROOM, type FurnitureKind, type FurniturePiece } from './interior';

/** 개인 집에 놓을 수 있는 가구 종류 (바닥에 놓는 것만) */
export const HOME_FURNITURE_KINDS = [
  'bed',
  'nightstand',
  'wardrobe',
  'sofa',
  'coffeeTable',
  'bookshelf',
  'desk',
  'chair',
  'diningTable',
  'kitchenShelf',
  'plant',
  'floorLamp',
  'rug',
] as const satisfies readonly FurnitureKind[];

export type HomeFurnitureKind = (typeof HOME_FURNITURE_KINDS)[number];

/**
 * 집 하나에 놓을 수 있는 가구 수.
 * 마을 장식물 상한(MAX_PLACED_DECORATIONS = 60, 마을 전체)보다 작게: 방(10×8) 하나에 큰 가구가 이보다 많으면
 * 걸어 다닐 곳이 거의 없고, 가구 하나가 여러 조각이라 휴대폰에서 그리기도 무거워진다.
 */
export const HOME_MAX_FURNITURE = 40;

/** 회전 범위 (라디안). 저장할 때 -π~π 로 맞춘다 */
export const HOME_ROT_LIMIT = 3.1416;

/** 외형 이름 (선택): 소문자·숫자·- 만 */
export const HOME_VARIANT_PATTERN = /^[a-z0-9-]{1,24}$/;

/** 집 이름 길이 (선택) */
export const HOME_NAME_MAX = 20;

const HALF_W = INTERIOR_ROOM.width / 2;
const HALF_D = INTERIOR_ROOM.depth / 2;

/** 개인 집 가구 한 줄 (DB 행 → 서버 → 소유자 클라) */
export interface HomeFurniture {
  /** 가구 인스턴스 id (DB 가 만든 UUID) */
  id: string;
  kind: HomeFurnitureKind;
  /** 방 로컬 좌표 */
  x: number;
  z: number;
  /** 라디안 */
  rotY: number;
  variant: string | null;
}

/** 템플릿 한 줄 (아직 id 가 없음 — DB 에 복사될 때 생긴다) */
export type HomeFurnitureDraft = Omit<HomeFurniture, 'id' | 'variant'> & { variant?: string | null };

export function isHomeFurnitureKind(kind: unknown): kind is HomeFurnitureKind {
  return typeof kind === 'string' && (HOME_FURNITURE_KINDS as readonly string[]).includes(kind);
}

/** 가구 바닥 사각형의 반 폭·반 깊이 (회전 반영, 축에 맞춘 상자로 넉넉히) */
export function homeFurnitureHalfExtents(kind: HomeFurnitureKind, rotY: number): { hx: number; hz: number } {
  const s = FURNITURE_SPECS[kind];
  const c = Math.abs(Math.cos(rotY));
  const n = Math.abs(Math.sin(rotY));
  return { hx: (s.width * c + s.depth * n) / 2, hz: (s.width * n + s.depth * c) / 2 };
}

/**
 * 한 줄 검사: 종류가 허용 목록에 있는지, 숫자가 유한한지, 회전 범위, 가구 바닥이 방 안에 다 들어오는지, 외형 이름.
 * (가구끼리 겹침·현관 통로는 배치 기능을 만들 때 서버가 따로 검사한다 — 4·5단계)
 */
export function checkHomeFurniture(row: Omit<HomeFurniture, 'id'> | HomeFurnitureDraft): { ok: true } | { ok: false; reason: string } {
  if (!isHomeFurnitureKind(row.kind)) return { ok: false, reason: 'kind' };
  if (![row.x, row.z, row.rotY].every((v) => typeof v === 'number' && Number.isFinite(v))) return { ok: false, reason: 'not_finite' };
  if (Math.abs(row.rotY) > HOME_ROT_LIMIT) return { ok: false, reason: 'rotation' };
  const { hx, hz } = homeFurnitureHalfExtents(row.kind, row.rotY);
  const eps = 1e-6;
  if (row.x - hx < -HALF_W - eps || row.x + hx > HALF_W + eps || row.z - hz < -HALF_D - eps || row.z + hz > HALF_D + eps) {
    return { ok: false, reason: 'out_of_room' };
  }
  const variant = row.variant ?? null;
  if (variant !== null && !(typeof variant === 'string' && HOME_VARIANT_PATTERN.test(variant))) return { ok: false, reason: 'variant' };
  return { ok: true };
}

/** DB 에서 온 값 하나를 믿을 수 있는 HomeFurniture 로 (형식이 이상하면 null) */
export function parseHomeFurniture(raw: unknown): HomeFurniture | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== 'string' || !/^[0-9a-f-]{36}$/i.test(r.id)) return null;
  const row = {
    id: r.id,
    kind: r.kind as HomeFurnitureKind,
    x: Number(r.x),
    z: Number(r.z),
    rotY: exactRotY(Number(r.rotY)),
    variant: r.variant === null || r.variant === undefined ? null : (r.variant as string),
  };
  return checkHomeFurniture(row).ok ? row : null;
}

/**
 * DB 에서 읽은 회전값이 90° 단계에 아주 가까우면 정확한 값으로 맞춘다.
 * rot_y 는 real(float4) 이고, 실제 Supabase(PostgREST)는 real 을 유효숫자 6자리로 돌려준다 (−π/2 → −1.5708, π → 3.14159).
 * 그 오차를 그대로 쓰면 벽에 딱 붙은 가구가 방 밖으로 0.000002 튀어나온 것으로 계산되어 배치에서 빠진다.
 * 회전은 90° 단계로만 저장되므로 정보가 바뀌지 않는다. π 와 −π 는 원래 부호를 지킨다. 단계가 아니면 그대로 둔다.
 */
function exactRotY(rotY: number): number {
  const step = homeRotStepOf(rotY);
  if (step === null) return rotY;
  return step === 2 && rotY < 0 ? -Math.PI : HOME_ROT_STEPS[step];
}

/** 가구 한 줄 → 크기까지 정해진 가구 (크기·모양은 FURNITURE_SPECS 에서만) */
export function homeFurniturePiece(row: HomeFurniture): FurniturePiece {
  return { ...FURNITURE_SPECS[row.kind], id: row.id, kind: row.kind, x: row.x, z: row.z, y: 0, rotY: row.rotY };
}

// ───────────── 가구 편집 (개인 집 시스템 4-1단계) ─────────────

/**
 * 회전은 90° 단계(0~3)로만 주고받는다. 저장은 라디안 (supabase/migrations/20261213000000_home_furniture_edit.sql 의
 * lf_home_rot_from_step 과 같음): 0 → 0, 1 → π/2, 2 → π, 3 → −π/2 (−π~π 범위를 지키려고 3π/2 대신 −π/2)
 */
export const HOME_ROT_STEPS = [0, Math.PI / 2, Math.PI, -Math.PI / 2] as const;
export type HomeRotStep = 0 | 1 | 2 | 3;

export function isHomeRotStep(v: unknown): v is HomeRotStep {
  return v === 0 || v === 1 || v === 2 || v === 3;
}

/** 단계 → 라디안 */
export function homeRotYOfStep(step: HomeRotStep): number {
  return HOME_ROT_STEPS[step];
}

/**
 * 저장된 라디안 → 단계 (90° 단위가 아니면 null). DB 의 rot_y 는 real 이라 조금 어긋나 있을 수 있어 여유를 둔다.
 * π 와 −π 는 같은 방향이라 둘 다 2.
 */
export function homeRotStepOf(rotY: number): HomeRotStep | null {
  if (!Number.isFinite(rotY)) return null;
  const q = rotY / (Math.PI / 2);
  const n = Math.round(q);
  if (Math.abs(q - n) > 1e-4) return null;
  return ((((n % 4) + 4) % 4) as HomeRotStep);
}

/**
 * 편집 실패 이유 (DB 함수·서버가 쓰는 코드).
 * - not_found: 내 집이 없거나, 그 가구가 내 집에 없다. 남의 집 가구도 같은 답 (있는지조차 알려 주지 않으려고)
 * - not_owner: 지금 DB 는 쓰지 않는다 (집은 언제나 요청한 사람의 집으로 정해짐). 손님 기능을 만들 때 서버가 쓴다
 * - conflict: 알고 있던 revision 이 낡았다 → 최신 배치로 다시 맞춘 뒤 다시 시도
 * - internal_error: 예상 못 한 DB 오류 (SQL 내용은 서버 로그에만)
 */
export type HomeEditCode =
  | 'not_found'
  | 'not_owner'
  | 'insufficient_quantity'
  | 'invalid_furniture'
  | 'invalid_position'
  | 'invalid_rotation'
  | 'layout_limit'
  | 'conflict'
  | 'inventory_limit'
  | 'invalid_state'
  | 'internal_error'
  // 배치 검사 (4-2단계, shared/src/world/homeLayoutValidation.ts — DB 는 이 코드를 쓰지 않는다)
  | 'overlap'
  | 'window_blocked'
  | 'door_blocked'
  | 'spawn_blocked'
  | 'walkway_blocked'
  // 서버 편집 처리 (4-3단계 — DB 는 이 코드를 쓰지 않는다)
  /** 같은 사람의 편집을 처리하는 중이거나 너무 잦음 */
  | 'busy'
  /** 새 가구 자리가 집 안 캐릭터와 겹침 */
  | 'player_blocked'
  /** 누가 앉거나 누워 있는 가구 */
  | 'in_use';

/** 보관함 한 줄 (종류별 수량, 1 이상만) */
export interface HomeStorageItem {
  kind: HomeFurnitureKind;
  quantity: number;
}

/** DB 에서 온 보관함 목록을 믿을 수 있는 값으로 (이상한 줄은 버린다) */
export function parseHomeStorage(raw: unknown): HomeStorageItem[] {
  if (!Array.isArray(raw)) return [];
  const out: HomeStorageItem[] = [];
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue;
    const { kind, quantity } = r as Record<string, unknown>;
    const q = Number(quantity);
    if (!isHomeFurnitureKind(kind) || !Number.isInteger(q) || q < 1 || q > 999) continue;
    if (out.some((o) => o.kind === kind)) continue;
    out.push({ kind, quantity: q });
  }
  return out;
}
