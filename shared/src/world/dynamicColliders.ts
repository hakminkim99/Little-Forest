/**
 * 움직이거나 나중에 생기는 충돌체 (업데이트 9 작업 2) — 주민과 마을에 놓은 장식물.
 *
 * 서버(최종 확정)와 클라(예측 이동)가 **같은 함수로** 충돌체를 만들어야 위치가 튀지 않는다.
 * - 주민: 마을에서만. 나무처럼 부딪히지만, 주민이 사람을 밀지는 않는다 (주민 쪽이 멈춘다 — server VillagerSystem)
 * - 장식물: 마을에서만. 길·문 앞·다리처럼 지나다니는 곳에는 처음부터 못 놓는다 (decorationPathBlockReason)
 * - 반려동물·다른 플레이어는 지금처럼 통과 (서로 길을 막아 갇히는 일을 막으려고)
 */
import { PLAYER_RADIUS } from '../constants';
import { distanceToPolyline, worldToLocal } from '../math';
import { BRIDGE, BUILDINGS, HOME_GATE, PATHS, PLAZA, doorstep, type Building } from './layout';
import { WORLD_COLLIDERS, type Collider } from './colliders';
import { isAtMineEntrance, mineDoorstep, MINE_DOOR_RANGE } from './mine';
import { ADVENTURE_DOOR_RANGE, ADVENTURE_GATE, isAtAdventureGate } from './adventure';
import type { MovementOptions } from '../movement/stepMovement';

/** 주민 몸 반지름 (서버 VillagerSystem 의 산책 충돌 반지름과 같다) */
export const VILLAGER_COLLIDER_RADIUS = 0.4;

/** 장식물 종류별 부딪히는 반지름 */
export const DECORATION_COLLIDER_RADIUS: Readonly<Record<string, number>> = {
  flower_pot: 0.35,
  mushroom_lamp: 0.3,
  pinwheel: 0.25,
  wood_crate: 0.45,
  fishing_flag: 0.2,
  flower_arch: 0.4,
  copper_lantern: 0.25,
  iron_weathervane: 0.25,
};
/** 모르는 장식물일 때 (DB 에 예전 종류가 남아 있는 경우 등) */
const DEFAULT_DECORATION_RADIUS = 0.35;

export function decorationColliderRadius(itemId: string): number {
  return DECORATION_COLLIDER_RADIUS[itemId] ?? DEFAULT_DECORATION_RADIUS;
}

/** 주민이 다음 걸음에서 사람과 이만큼 가까워지면 그 틱은 멈춘다 (사람을 밀지 않음) */
export const VILLAGER_PLAYER_GAP = PLAYER_RADIUS + VILLAGER_COLLIDER_RADIUS + 0.1;

export function villagerColliders(villagers: readonly { x: number; z: number }[]): Collider[] {
  return villagers.map((v) => ({ type: 'circle', x: v.x, z: v.z, r: VILLAGER_COLLIDER_RADIUS, tag: 'villager' }));
}

export function decorationColliders(decorations: readonly { itemId: string; x: number; z: number }[]): Collider[] {
  return decorations.map((d) => ({ type: 'circle', x: d.x, z: d.z, r: decorationColliderRadius(d.itemId), tag: 'decor' }));
}

/** 기본 이동 규칙(마을이면 WORLD_COLLIDERS)에 충돌체를 더한 새 규칙 — 한 번 쓰고 버릴 때용 */
export function withDynamicColliders(base: MovementOptions, extra: readonly Collider[]): MovementOptions {
  if (extra.length === 0) return base;
  return { ...base, colliders: [...(base.colliders ?? WORLD_COLLIDERS), ...extra] };
}

/**
 * 마을 이동 규칙 묶음 (매 틱 배열을 새로 만들지 않도록).
 * - 장식물은 바뀔 때만 setDecorations 로 다시 만든다
 * - 주민은 매 틱 setVillagers 로 자리만 고친다 (주민 수가 같으면 충돌체 객체를 그대로 고쳐 쓴다)
 * - options() 는 같은 객체를 돌려준다 → stepMovement / MovementPredictor 에 그대로 넘긴다
 */
export class VillageColliders {
  private decor: Collider[] = [];
  private villagers: Extract<Collider, { type: 'circle' }>[] = [];
  private combined: Collider[] = [...WORLD_COLLIDERS];
  private opts: MovementOptions = { colliders: this.combined };
  private decorKey = '';

  /** 장식물이 바뀌었을 때만 다시 만든다. 같은 목록이면 아무것도 하지 않는다. 바뀌었으면 true */
  setDecorations(decorations: readonly { itemId: string; x: number; z: number }[]): boolean {
    const key = decorations.map((d) => `${d.itemId}@${d.x},${d.z}`).join('|');
    if (key === this.decorKey) return false;
    this.decorKey = key;
    this.decor = decorationColliders(decorations);
    this.rebuild();
    return true;
  }

  setVillagers(villagers: Iterable<{ x: number; z: number }>): void {
    const list = [...villagers];
    if (list.length !== this.villagers.length) {
      this.villagers = villagerColliders(list) as Extract<Collider, { type: 'circle' }>[];
      this.rebuild();
      return;
    }
    for (let i = 0; i < list.length; i++) {
      this.villagers[i].x = list[i].x;
      this.villagers[i].z = list[i].z;
    }
  }

  /** 장식물 충돌체만 (주민 산책 길 검사용) */
  get decorationColliders(): readonly Collider[] {
    return this.decor;
  }

  /** 마을 이동 규칙 (WORLD_COLLIDERS + 장식물 + 주민) */
  options(): MovementOptions {
    return this.opts;
  }

  private rebuild() {
    this.combined = [...WORLD_COLLIDERS, ...this.decor, ...this.villagers];
    this.opts = { colliders: this.combined };
  }
}

// ───────────── 장식물을 못 놓는 "지나다니는 곳" ─────────────

/** 문 앞(현관에서 이 거리 안)은 비워 둔다 */
const DOOR_CLEARANCE = 1.6;
/** 분수 둘레(소원 빌기 자리)는 비워 둔다 */
const FOUNTAIN_CLEARANCE = 1.1;
/** 다리 양 끝(경사로 너머)도 조금 비워 둔다 */
const BRIDGE_END_CLEARANCE = 1.0;

export const DECORATION_PATH_REASON = '여기는 지나다니는 길이라 놓을 수 없어요.';
export const DECORATION_DOOR_REASON = '문 앞이라 놓을 수 없어요. 조금 옆에 놓아 주세요.';
export const DECORATION_OCCUPIED_REASON = '누가 서 있는 자리라 놓을 수 없어요.';

function nearDoor(b: Building, x: number, z: number, r: number): boolean {
  const d = doorstep(b, 0);
  return Math.hypot(x - d.x, z - d.z) < DOOR_CLEARANCE + r;
}

/**
 * (x, z) 에 반지름 r 의 장식물을 놓으면 지나다니는 곳을 막는지. 막으면 이유, 괜찮으면 null.
 * 문 앞(집·상점·주민의 집·개인 집 입구), 다리, 산책로·길 위, 분수 둘레, 광산·모험의 숲 입구.
 */
export function decorationPathBlockReason(x: number, z: number, r: number = DEFAULT_DECORATION_RADIUS): string | null {
  for (const b of BUILDINGS) if (nearDoor(b, x, z, r)) return DECORATION_DOOR_REASON;
  if (nearDoor(HOME_GATE, x, z, r)) return DECORATION_DOOR_REASON;
  // 광산 입구·모험의 숲 아치 앞
  const mine = mineDoorstep(0);
  if (isAtMineEntrance(x, z, MINE_DOOR_RANGE + r + 0.3) || Math.hypot(x - mine.x, z - mine.z) < DOOR_CLEARANCE + r) return DECORATION_DOOR_REASON;
  if (isAtAdventureGate(x, z, ADVENTURE_DOOR_RANGE + r + 0.3) || Math.hypot(x - ADVENTURE_GATE.x, z - ADVENTURE_GATE.z) < DOOR_CLEARANCE + r) {
    return DECORATION_DOOR_REASON;
  }
  // 다리 (발판 + 양 끝 경사로 + 조금 더)
  const local = worldToLocal(BRIDGE.x, BRIDGE.z, BRIDGE.rotY, x, z);
  if (Math.abs(local.x) < BRIDGE.width / 2 + r + 0.3 && Math.abs(local.z) < BRIDGE.length / 2 + BRIDGE.rampLength + BRIDGE_END_CLEARANCE + r) {
    return DECORATION_PATH_REASON;
  }
  // 분수 둘레
  if (Math.hypot(x - PLAZA.x, z - PLAZA.z) < PLAZA.fountainRadius + FOUNTAIN_CLEARANCE + r) return DECORATION_PATH_REASON;
  // 길 위 (가운데 선에서 길 폭의 절반 안)
  for (const path of PATHS) {
    if (distanceToPolyline({ x, z }, path.points, path.closed) < path.width / 2) return DECORATION_PATH_REASON;
  }
  return null;
}

/**
 * 부딪히는 장식물만 (서버·클라 공용). 예전에 지나다니는 자리에 놓인 장식물은 빼서 통과할 수 있게 둔다
 * — 새로 놓을 때는 그런 자리를 거절하므로, 이것은 업데이트 9 전에 놓인 것을 위한 안전장치다.
 */
export function solidDecorations<T extends { itemId: string; x: number; z: number }>(decorations: readonly T[]): T[] {
  return decorations.filter((d) => !decorationPathBlockReason(d.x, d.z, decorationColliderRadius(d.itemId)));
}

/** 사람·주민이 서 있는 자리와 겹치는지 (놓자마자 그 사람이 장식물에 갇히지 않게) */
export function isDecorationSpotOccupied(x: number, z: number, r: number, occupants: readonly { x: number; z: number; radius?: number }[]): boolean {
  return occupants.some((o) => Math.hypot(o.x - x, o.z - z) < (o.radius ?? PLAYER_RADIUS) + r + 0.1);
}
