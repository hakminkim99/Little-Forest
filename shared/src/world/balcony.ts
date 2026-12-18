/**
 * 집 발코니 (업데이트 20-A) — 개인 집 실내 방 뒤쪽(뒤 벽 바깥)에 이어지는 작은 구역.
 *
 * - 새 공간 id 를 만들지 않는다: 발코니는 'home:<id>' 공간 안에 있다 → 집 출입·친구 방문·위치 숨김 규칙이 그대로다.
 * - 방 ↔ 발코니는 뒤 벽 가운데의 유리문으로 이어진다. 발코니를 만들기 전에는 유리문이 닫힌(막힌) 벽이다.
 * - 방 로컬 좌표: 방 한가운데 = (0, 0), 뒤 벽 = z -4, 발코니는 z -7 ~ -4 (폭은 방과 같은 10).
 * - 이 파일은 interior.ts 에서 불러 쓴다 (순환을 피하려고 방 크기를 여기 다시 적고, balcony.test.ts 가 INTERIOR_ROOM 과 같은지 확인한다).
 */
import type { Vec2 } from '../math';

/** 방 크기 (INTERIOR_ROOM 과 같은 값 — 테스트로 확인) */
export const BALCONY_ROOM = { width: 10, depth: 8, wallThickness: 0.3 } as const;

export const BALCONY = {
  /** 발코니 깊이 (뒤 벽에서 바깥쪽으로) */
  depth: 3,
  /** 유리문 폭 (뒤 벽 가운데 x = 0). 뒤 벽 가운데 액자는 발코니를 만든 집에서는 그리지 않는다 */
  doorWidth: 1.2,
  /** 난간 높이 */
  railHeight: 0.9,
} as const;

/** 유리문 앞 방 안쪽 자리 (방 로컬) — 가구가 막으면 안 된다 */
export const BALCONY_DOOR_FRONT: Vec2 = { x: 0, z: -BALCONY_ROOM.depth / 2 + 0.8 };

/** 발코니 이동 범위 (월드 좌표) */
export function balconyBounds(origin: Vec2) {
  return {
    minX: origin.x - BALCONY_ROOM.width / 2,
    maxX: origin.x + BALCONY_ROOM.width / 2,
    minZ: origin.z - BALCONY_ROOM.depth / 2 - BALCONY.depth,
    maxZ: origin.z - BALCONY_ROOM.depth / 2,
  };
}

/** 유리문 자리 (뒤 벽 가운데, 월드 좌표) */
export function balconyDoorPoint(origin: Vec2): Vec2 {
  return { x: origin.x, z: origin.z - BALCONY_ROOM.depth / 2 };
}

/** (x, z)가 발코니 위인지 (월드 좌표, 방 원점 기준) */
export function isOnBalcony(origin: Vec2, x: number, z: number): boolean {
  const b = balconyBounds(origin);
  return x >= b.minX && x <= b.maxX && z >= b.minZ && z < b.maxZ;
}

/** 유리문 앞(방 안쪽·발코니 쪽 모두) 상호작용 거리 */
export const BALCONY_DOOR_RANGE = 1.5;

/** (x, z)가 유리문 앞 range 안인지 (방 안쪽 가까이에서만 — 발코니 쪽에서는 문이 필요 없다) */
export function isAtBalconyDoor(origin: Vec2, x: number, z: number, range = BALCONY_DOOR_RANGE): boolean {
  const d = balconyDoorPoint(origin);
  return z >= d.z - 0.2 && Math.hypot(x - d.x, z - d.z) <= range;
}
