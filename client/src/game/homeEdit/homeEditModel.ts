import {
  HOME_ORIGIN,
  INTERIOR_ROOM,
  PLAYER_RADIUS,
  applyHomeLayoutEdit,
  checkHomeLayout,
  circleOverlapsCollider,
  findFurnitureOverlaps,
  furnitureCollider,
  homeFurnitureHalfExtents,
  homeFurniturePiece,
  homeRotYOfStep,
  snapHomeCoord,
  type HomeEditCode,
  type HomeFurniture,
  type HomeFurnitureKind,
  type HomeLayoutEdit,
  type HomeRotStep,
} from '@little-forest/shared';

/**
 * 내 집 꾸미기 (개인 집 4-4단계) — 화면과 상관없는 계산만 모은 곳 (테스트하기 쉽게).
 * 여기의 검사는 "미리 보기"용이다. 최종 판단(권한·수량·캐릭터·쓰는 중인 가구·revision)은 언제나 서버가 한다.
 */

/** 가구 이름·그림 (보관함·목록에 보여 줄 것) */
export const HOME_FURNITURE_INFO: Record<HomeFurnitureKind, { name: string; emoji: string }> = {
  bed: { name: '침대', emoji: '🛏️' },
  nightstand: { name: '협탁', emoji: '🗄️' },
  wardrobe: { name: '옷장', emoji: '🚪' },
  sofa: { name: '소파', emoji: '🛋️' },
  coffeeTable: { name: '거실 탁자', emoji: '☕' },
  bookshelf: { name: '책장', emoji: '📚' },
  desk: { name: '책상', emoji: '🖋️' },
  chair: { name: '의자', emoji: '🪑' },
  diningTable: { name: '식탁', emoji: '🍽️' },
  kitchenShelf: { name: '주방 선반', emoji: '🍳' },
  plant: { name: '화분', emoji: '🪴' },
  floorLamp: { name: '스탠드 조명', emoji: '💡' },
  rug: { name: '러그', emoji: '🟫' },
};

export function furnitureName(kind: string): string {
  return HOME_FURNITURE_INFO[kind as HomeFurnitureKind]?.name ?? kind;
}

/** 목적격 조사: 받침이 있으면 "을", 없으면 "를" (예: 책장을, 의자를) */
export function withObjectParticle(word: string): string {
  const last = word.charCodeAt(word.length - 1);
  if (last < 0xac00 || last > 0xd7a3) return `${word}를`;
  return (last - 0xac00) % 28 === 0 ? `${word}를` : `${word}을`;
}

/** 방향 이름 (회전 단계 0~3) */
export const ROT_STEP_LABELS: Record<HomeRotStep, string> = { 0: '정면 (0°)', 1: '왼쪽 (90°)', 2: '뒤 (180°)', 3: '오른쪽 (270°)' };

/** 한 번 누를 때 움직이는 거리 (m) — 기본 / Shift(세밀) */
export const NUDGE_STEP = 0.25;
export const FINE_NUDGE_STEP = 0.05;

/** 서버·검사 코드 → 보여 줄 말 (프로젝트에 실제로 있는 코드만) */
export const HOME_EDIT_MESSAGES: Record<HomeEditCode, string> = {
  conflict: '배치 정보가 바뀌었어요. 최신 배치를 불러왔어요.',
  overlap: '다른 가구와 겹쳐요.',
  window_blocked: '창문을 가려요.',
  door_blocked: '현관을 막아요.',
  spawn_blocked: '집에 들어오는 자리를 막아요.',
  walkway_blocked: '걸어 다닐 통로가 막혀요.',
  player_blocked: '캐릭터가 있는 자리에는 놓을 수 없어요.',
  in_use: '사용 중인 가구는 옮기거나 보관할 수 없어요. 캐릭터가 가구에서 일어난 뒤 다시 해 주세요.',
  insufficient_quantity: '보관함에 그 가구가 없어요.',
  busy: '다른 편집을 처리하는 중이에요. 잠시 후 다시 해 주세요.',
  invalid_position: '방 범위를 벗어났어요.',
  layout_limit: '가구 개수 제한(40개)을 넘었어요.',
  inventory_limit: '보관함이 가득 찼어요.',
  invalid_rotation: '가구는 90도씩만 돌릴 수 있어요.',
  invalid_furniture: '놓을 수 없는 가구예요.',
  not_found: '그 가구를 찾을 수 없어요. 최신 배치를 확인해 주세요.',
  not_owner: '내 집에서만 꾸밀 수 있어요.',
  invalid_state: '지금은 꾸밀 수 없어요. 앉아 있거나 다른 활동 중이면 끝낸 뒤 다시 해 주세요.',
  internal_error: '저장하지 못했어요. 잠시 후 다시 해 주세요.',
};

/** 알 수 없는 코드도 안전하게 */
export function editMessage(code: unknown): string {
  return typeof code === 'string' && code in HOME_EDIT_MESSAGES ? HOME_EDIT_MESSAGES[code as HomeEditCode] : '편집하지 못했어요. 잠시 후 다시 해 주세요.';
}

/** 편집 중인 가구 (놓기 = 보관함의 새 가구, 옮기기 = 이미 놓인 가구) */
export type EditTarget = { type: 'place'; kind: HomeFurnitureKind } | { type: 'move'; furnitureId: string; kind: HomeFurnitureKind };

export interface Draft {
  x: number;
  z: number;
  rotStep: HomeRotStep;
}

export type PreviewCheck = { ok: true } | { ok: false; code: HomeEditCode; reason: string };

/** 놓기 미리 보기에 붙이는 임시 id (진짜 id 는 서버·DB 가 만든다) */
export const PREVIEW_ID = 'preview-new-furniture';

/** 미리 보기 편집 하나 */
export function previewEdit(target: EditTarget, d: Draft): HomeLayoutEdit {
  return target.type === 'place'
    ? { type: 'place', id: PREVIEW_ID, kind: target.kind, x: d.x, z: d.z, rotStep: d.rotStep }
    : { type: 'move', id: target.furnitureId, x: d.x, z: d.z, rotStep: d.rotStep };
}

/**
 * 미리 보기 검사: 지금 배치에 편집을 적용한 "후보 전체"를 공통 규칙(applyHomeLayoutEdit → checkHomeLayout)으로 본다.
 * 옮기기는 그 가구의 옛 자리를 빼고 새 자리로 넣은 배치를 검사한다 (applyHomeLayoutEdit 의 move).
 */
export function checkPreview(furniture: readonly HomeFurniture[], target: EditTarget, d: Draft): PreviewCheck {
  const applied = applyHomeLayoutEdit(furniture, previewEdit(target, d));
  if (!applied.ok) return { ok: false, code: applied.code, reason: editMessage(applied.code) };
  const checked = checkHomeLayout(applied.furniture);
  return checked.ok ? { ok: true } : { ok: false, code: checked.code, reason: editMessage(checked.code) };
}

/** 미리 보기 가구 한 줄 (그리기·캐릭터 겹침 확인용, 격자에 맞춘 값) */
export function previewRow(target: EditTarget, d: Draft): HomeFurniture {
  return {
    id: target.type === 'place' ? PREVIEW_ID : target.furnitureId,
    kind: target.kind,
    x: snapHomeCoord(d.x) ?? 0,
    z: snapHomeCoord(d.z) ?? 0,
    rotY: homeRotYOfStep(d.rotStep),
    variant: null,
  };
}

/** 내 캐릭터(월드 좌표)가 이 자리의 가구와 겹치는지 (보내기 전 빠른 확인 — 다른 캐릭터는 서버가 본다) */
export function overlapsCharacter(row: HomeFurniture, world: { x: number; z: number }): boolean {
  const c = furnitureCollider(homeFurniturePiece(row), HOME_ORIGIN);
  return c !== null && circleOverlapsCollider(world.x, world.z, PLAYER_RADIUS, c);
}

const HALF_W = INTERIOR_ROOM.width / 2;
const HALF_D = INTERIOR_ROOM.depth / 2;
/** 시작 자리를 찾을 때 공통 검사를 최대 몇 번까지 할지 (한 번에 약 1 ms) */
const MAX_FULL_CHECKS = 80;

/**
 * 새 가구의 처음 자리: 내 앞쪽(방 좌표 anchor)에서 가까운 순서로, 공통 검사를 통과하고 내 캐릭터와 겹치지 않는 자리.
 * 못 찾으면 null (그때는 "배치 가능"으로 보여 주지 않고 직접 옮기라고 안내한다).
 */
export function findStartSpot(
  furniture: readonly HomeFurniture[],
  kind: HomeFurnitureKind,
  anchor: { x: number; z: number },
  self: { x: number; z: number } | null,
): Draft | null {
  const candidates: Draft[] = [];
  for (const rotStep of [0, 1] as HomeRotStep[]) {
    const { hx, hz } = homeFurnitureHalfExtents(kind, homeRotYOfStep(rotStep));
    for (let x = -HALF_W + 0.25; x <= HALF_W - 0.25 + 1e-9; x += 0.25) {
      for (let z = -HALF_D + 0.25; z <= HALF_D - 0.25 + 1e-9; z += 0.25) {
        const sx = snapHomeCoord(x)!;
        const sz = snapHomeCoord(z)!;
        if (Math.abs(sx) + hx > HALF_W || Math.abs(sz) + hz > HALF_D) continue;
        candidates.push({ x: sx, z: sz, rotStep });
      }
    }
  }
  candidates.sort((a, b) => Math.hypot(a.x - anchor.x, a.z - anchor.z) - Math.hypot(b.x - anchor.x, b.z - anchor.z) || a.rotStep - b.rotStep);
  const target: EditTarget = { type: 'place', kind };
  let full = 0;
  for (const d of candidates) {
    const row = previewRow(target, d);
    if (self && overlapsCharacter(row, self)) continue;
    // 빠른 거르기: 겹침만 먼저 (공통 검사 전체보다 훨씬 가볍다)
    const applied = applyHomeLayoutEdit(furniture, previewEdit(target, d));
    if (!applied.ok) continue;
    const pieces = applied.furniture.map(homeFurniturePiece);
    if (findFurnitureOverlaps(pieces).some(([a, b]) => a.id === PREVIEW_ID || b.id === PREVIEW_ID)) continue;
    if (full++ >= MAX_FULL_CHECKS) break;
    if (checkHomeLayout(applied.furniture).ok) return d;
  }
  return null;
}

/**
 * 방향키 → 방 좌표 이동. 카메라 방향(yaw)을 90° 단위로 맞춰 "화면 위 = 카메라가 보는 쪽"이 되게 한다.
 * (카메라는 캐릭터에서 (sin yaw, cos yaw) 쪽 뒤에 있으므로 화면 안쪽 = (−sin, −cos))
 */
export type NudgeDir = 'up' | 'down' | 'left' | 'right';
export function nudgeVector(dir: NudgeDir, cameraYaw: number): { dx: number; dz: number } {
  const q = Math.round(cameraYaw / (Math.PI / 2));
  const a = (q * Math.PI) / 2;
  const fwd = { dx: Math.round(-Math.sin(a)), dz: Math.round(-Math.cos(a)) };
  const right = { dx: Math.round(Math.cos(a)), dz: Math.round(-Math.sin(a)) };
  const v = dir === 'up' ? fwd : dir === 'down' ? { dx: -fwd.dx, dz: -fwd.dz } : dir === 'right' ? right : { dx: -right.dx, dz: -right.dz };
  return { dx: v.dx === 0 ? 0 : v.dx, dz: v.dz === 0 ? 0 : v.dz };
}

/** 자리 옮기기: 격자에 맞추고, 방 밖으로 너무 멀리 나가지 않게 (방 끝까지는 갈 수 있다 — 검사가 빨간색으로 알려 준다) */
export function nudgeDraft(d: Draft, dir: NudgeDir, fine: boolean, cameraYaw: number): Draft {
  const step = fine ? FINE_NUDGE_STEP : NUDGE_STEP;
  const v = nudgeVector(dir, cameraYaw);
  const clamp = (n: number, h: number) => Math.min(h, Math.max(-h, n));
  return {
    ...d,
    x: snapHomeCoord(clamp(d.x + v.dx * step, HALF_W)) ?? d.x,
    z: snapHomeCoord(clamp(d.z + v.dz * step, HALF_D)) ?? d.z,
  };
}

/** 회전: +1 = 반시계(Q), −1 = 시계(E). 위에서 볼 때 rotY 가 커지는 쪽이 반시계 */
export function rotateDraft(d: Draft, dir: 1 | -1): Draft {
  return { ...d, rotStep: (((d.rotStep + dir) % 4) + 4) % 4 as HomeRotStep };
}
