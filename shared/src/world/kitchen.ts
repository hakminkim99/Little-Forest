/**
 * 업데이트 10: 모닥불 부엌 (상점과 플레이어의 집 사이 동쪽 풀밭).
 * 정면(+z)이 광장을 바라본다. 왼쪽 손질대 · 가운데 모닥불과 솥 · 오른쪽 장작더미.
 * 주민 없이 누구나 솥 앞에서 E → 요리. 자리는 길·채집 장소·주민 산책 구역·처음 자리와 떨어진 곳 (kitchen.test.ts).
 */
import { localToWorld, type Vec2 } from '../math';
import type { Collider } from './colliders';

const KITCHEN_X = 18.5;
const KITCHEN_Z = 2.5;

export const KITCHEN = {
  id: 'kitchen',
  name: '모닥불 부엌',
  x: KITCHEN_X,
  z: KITCHEN_Z,
  rotY: Math.atan2(0 - KITCHEN_X, 0 - KITCHEN_Z),
  label: '🍳 모닥불 부엌',
} as const;

/** 부엌 물건 (로컬 좌표, 정면 +z). 화면 그리기와 충돌체가 같이 쓴다 */
export const KITCHEN_PARTS = {
  table: { x: -1.35, z: -0.2, hw: 0.55, hd: 0.35 },
  pot: { x: 0, z: 0, r: 0.55 },
  woodpile: { x: 1.3, z: -0.25, hw: 0.4, hd: 0.3 },
} as const;

/** 솥에서 이 거리 안이면 요리할 수 있다 (서버가 확인) */
export const COOK_RANGE = 2.6;

function world(local: { x: number; z: number }): Vec2 {
  return localToWorld(KITCHEN.x, KITCHEN.z, KITCHEN.rotY, local.x, local.z);
}

/** 손질대·솥·장작더미 (마을 충돌 목록에 들어간다) */
export const KITCHEN_COLLIDERS: readonly Collider[] = (() => {
  const { table, pot, woodpile } = KITCHEN_PARTS;
  const t = world(table);
  const p = world(pot);
  const w = world(woodpile);
  return [
    { type: 'box', x: t.x, z: t.z, hw: table.hw, hd: table.hd, rotY: KITCHEN.rotY, tag: 'decor' },
    { type: 'circle', x: p.x, z: p.z, r: pot.r, tag: 'decor' },
    { type: 'box', x: w.x, z: w.z, hw: woodpile.hw, hd: woodpile.hd, rotY: KITCHEN.rotY, tag: 'decor' },
  ];
})();

/** 솥 (요리 거리 기준, 불빛·김 위치) */
export function kitchenPotPoint(): Vec2 {
  return world(KITCHEN_PARTS.pot);
}

/** 솥 앞 (요리할 때 서는 자리) */
export function kitchenFront(gap = 1.3): Vec2 {
  return world({ x: 0, z: gap });
}

/** 솥과 가까운지 */
export function isNearKitchen(x: number, z: number, range = COOK_RANGE): boolean {
  const p = kitchenPotPoint();
  return Math.hypot(x - p.x, z - p.z) <= range;
}
