/**
 * 이동 규칙 — 클라이언트(즉시 반응하는 예측 이동)와 서버(최종 확정)가 똑같이 사용한다.
 * 입력은 "가고 싶은 방향"뿐이고, 속도·충돌·맵 경계는 여기서 강제된다.
 */
import { MOVE_SPEED, PLAYER_RADIUS, WORLD } from '../constants';
import { localToWorld, worldToLocal, type Vec2 } from '../math';
import { WORLD_COLLIDERS, type Collider } from '../world/colliders';

/** 한 번에 이만큼 이상 움직이지 않도록 쪼갠다 → 얇은 물체를 뚫고 지나가지 않음 */
const MAX_SUBSTEP = 0.2;
/** 한 번 호출의 최대 시간 (렉으로 dt 가 커져도 순간이동 방지) */
const MAX_DT = 0.25;
const PUSH_ITERATIONS = 4;

/**
 * 걸어 다닐 수 있는 범위.
 * - 마을: 섬 가운데를 중심으로 한 원 (VILLAGE_BOUNDS, 기존 규칙 그대로)
 * - 집 안: 방 안쪽 벽면으로 둘러싼 사각형 (shared/world/interior.ts)
 */
export type MovementBounds =
  | { type: 'circle'; x: number; z: number; r: number }
  | { type: 'rect'; minX: number; maxX: number; minZ: number; maxZ: number };

/** 마을의 이동 범위 (옵션을 주지 않으면 이것) */
export const VILLAGE_BOUNDS: MovementBounds = { type: 'circle', x: 0, z: 0, r: WORLD.WALKABLE_RADIUS };

export interface MovementOptions {
  speed?: number;
  radius?: number;
  colliders?: readonly Collider[];
  /** 이동 범위 (기본: 마을) */
  bounds?: MovementBounds;
}

/** 방향 입력을 안전하게: 숫자가 아니면 0, 길이는 최대 1 */
export function sanitizeDirection(dx: number, dz: number): Vec2 {
  if (!Number.isFinite(dx) || !Number.isFinite(dz)) return { x: 0, z: 0 };
  const len = Math.hypot(dx, dz);
  if (len < 1e-3) return { x: 0, z: 0 };
  return len > 1 ? { x: dx / len, z: dz / len } : { x: dx, z: dz };
}

/** 겹친 충돌체에서 밀어내고 맵 안으로 넣는다. 벽에 비스듬히 부딪히면 벽을 따라 미끄러지는 효과가 난다. */
export function resolveCollisions(
  pos: Vec2,
  radius: number = PLAYER_RADIUS,
  colliders: readonly Collider[] = WORLD_COLLIDERS,
  bounds: MovementBounds = VILLAGE_BOUNDS,
): Vec2 {
  let x = pos.x;
  let z = pos.z;

  for (let iter = 0; iter < PUSH_ITERATIONS; iter++) {
    let pushed = false;
    for (const c of colliders) {
      if (c.type === 'circle') {
        const dx = x - c.x;
        const dz = z - c.z;
        const min = radius + c.r;
        if (Math.abs(dx) > min || Math.abs(dz) > min) continue;
        const d = Math.hypot(dx, dz);
        if (d >= min) continue;
        if (d < 1e-6) {
          x = c.x + min;
        } else {
          x = c.x + (dx / d) * min;
          z = c.z + (dz / d) * min;
        }
        pushed = true;
      } else {
        const bound = Math.hypot(c.hw, c.hd) + radius;
        if (Math.abs(x - c.x) > bound || Math.abs(z - c.z) > bound) continue;
        const local = worldToLocal(c.x, c.z, c.rotY, x, z);
        const cx = Math.max(-c.hw, Math.min(c.hw, local.x));
        const cz = Math.max(-c.hd, Math.min(c.hd, local.z));
        const ox = local.x - cx;
        const oz = local.z - cz;
        const d = Math.hypot(ox, oz);
        if (d >= radius) continue;
        let lx: number;
        let lz: number;
        if (d < 1e-6) {
          // 중심이 사각형 안: 가장 얕게 박힌 축으로 밀어냄
          const penX = c.hw - Math.abs(local.x);
          const penZ = c.hd - Math.abs(local.z);
          lx = penX < penZ ? (local.x >= 0 ? 1 : -1) * (c.hw + radius) : local.x;
          lz = penX < penZ ? local.z : (local.z >= 0 ? 1 : -1) * (c.hd + radius);
        } else {
          lx = cx + (ox / d) * radius;
          lz = cz + (oz / d) * radius;
        }
        const w = localToWorld(c.x, c.z, c.rotY, lx, lz);
        x = w.x;
        z = w.z;
        pushed = true;
      }
    }

    if (bounds.type === 'circle') {
      // 마을: 중심에서 반지름 밖으로 나가면 원 안으로 (마을은 중심이 0,0 이라 기존 계산과 같다)
      const dx = x - bounds.x;
      const dz = z - bounds.z;
      const r = Math.hypot(dx, dz);
      const max = bounds.r - radius;
      if (r > max) {
        x = bounds.x + dx * (max / r);
        z = bounds.z + dz * (max / r);
        pushed = true;
      }
    } else {
      // 집 안: 몸이 벽면을 넘지 않도록 사각형 안으로
      const cx = Math.max(bounds.minX + radius, Math.min(bounds.maxX - radius, x));
      const cz = Math.max(bounds.minZ + radius, Math.min(bounds.maxZ - radius, z));
      if (cx !== x || cz !== z) {
        x = cx;
        z = cz;
        pushed = true;
      }
    }
    if (!pushed) break;
  }
  return { x, z };
}

/**
 * pos 에서 direction 방향으로 dt 초 동안 걸은 뒤의 위치.
 * direction 은 월드 좌표 방향(길이 ≤ 1). 잘못된 값은 "멈춤"으로 처리한다.
 */
export function stepMovement(pos: Vec2, direction: Vec2, dt: number, options: MovementOptions = {}): Vec2 {
  const { speed = MOVE_SPEED, radius = PLAYER_RADIUS, colliders = WORLD_COLLIDERS, bounds = VILLAGE_BOUNDS } = options;
  const dir = sanitizeDirection(direction.x, direction.z);
  const time = Number.isFinite(dt) ? Math.max(0, Math.min(MAX_DT, dt)) : 0;
  const distance = speed * time * Math.hypot(dir.x, dir.z);
  if (distance === 0) return resolveCollisions(pos, radius, colliders, bounds);

  const steps = Math.max(1, Math.ceil(distance / MAX_SUBSTEP));
  const stepX = (dir.x * speed * time) / steps;
  const stepZ = (dir.z * speed * time) / steps;
  let p = { x: pos.x, z: pos.z };
  for (let i = 0; i < steps; i++) {
    p = resolveCollisions({ x: p.x + stepX, z: p.z + stepZ }, radius, colliders, bounds);
  }
  return p;
}
