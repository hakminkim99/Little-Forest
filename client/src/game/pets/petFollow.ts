/**
 * 업데이트 6-1B: 반려동물이 주인을 따라가는 움직임 (순수 함수 — 화면 그리기와 따로 테스트한다).
 *
 * - 반려동물 위치는 네트워크로 보내지 않는다. 각 화면이 "그려진 주인 위치"를 보고 이 함수로 따라간다.
 *   (모두의 화면이 대략 같아 보이면 충분)
 * - 주인 뒤쪽 PET_FOLLOW_DISTANCE 지점을 목표로: 멀면 빨리, 가까우면 천천히, 닿으면 멈춘다.
 * - 주인에게서 PET_TELEPORT_DISTANCE 보다 멀어지면 (순간이동·집/광산 출입 뒤) 그 자리로 바로 옮긴다.
 * - 공용 충돌체·이동 범위로 살짝 밀어낸다 (주민·플레이어는 밀지 않는다).
 * - 주인이 앉거나 누우면 발치에 앉고, 낚시 중이면 옆에서 구경한다. 멈춰 있으면 가끔 앉기·두리번·꼬리 흔들기.
 */
import {
  PET_FOLLOW_DISTANCE,
  PET_RADIUS,
  PET_SPEED,
  PET_TELEPORT_DISTANCE,
  lerpAngle,
  resolveCollisions,
  type MovementOptions,
} from '@little-forest/shared';

export type PetPose = 'stand' | 'sit' | 'look' | 'wag';

export interface PetSim {
  x: number;
  z: number;
  rotY: number;
  /** 지금 움직이는 속도 (걷기 동작 세기) */
  speed: number;
  pose: PetPose;
  /** 이 자세를 얼마나 더 할지 (초) */
  poseLeft: number;
  /** 처음 놓였는지 (다음 걸음에서 주인 곁으로 바로) */
  placed: boolean;
}

export interface PetOwner {
  x: number;
  z: number;
  rotY: number;
  /** 주인이 움직이는 속도 */
  speed: number;
  /** 앉거나 누워 있음 */
  seated: boolean;
  /** 낚시 중 */
  fishing: boolean;
}

/** 목표에 이만큼 가까우면 도착 */
export const PET_ARRIVE = 0.15;
/** 거리 1 당 속도 (멀수록 빨리, 최대 PET_SPEED) */
const CATCH_UP = 3.2;
const ACCEL = 8;
const TURN_RATE = 10;

export function newPetSim(): PetSim {
  return { x: 0, z: 0, rotY: 0, speed: 0, pose: 'stand', poseLeft: 1.5, placed: false };
}

/** 주인 기준 (옆, 앞쪽) 만큼 떨어진 월드 좌표. 앞 = (sin rotY, cos rotY), 옆 = (cos rotY, -sin rotY) */
function around(o: PetOwner, side: number, forward: number) {
  const s = Math.sin(o.rotY);
  const c = Math.cos(o.rotY);
  return { x: o.x + s * forward + c * side, z: o.z + c * forward - s * side };
}

/** 반려동물이 가려는 자리 */
export function petTarget(o: PetOwner): { x: number; z: number } {
  if (o.seated) return around(o, 0.45, 0.45); // 발치 (앞쪽 옆)
  if (o.fishing) return around(o, 0.8, 0.1); // 옆에서 구경
  return around(o, 0.35, -PET_FOLLOW_DISTANCE); // 뒤쪽, 살짝 옆 (주인과 겹쳐 보이지 않게)
}

/**
 * 한 프레임 진행. sim 을 직접 바꾼다 (매 프레임 새 객체를 만들지 않는다).
 * random 은 0..1 (테스트에서 고정값을 넣는다).
 */
export function stepPet(sim: PetSim, o: PetOwner, dt: number, move: MovementOptions = {}, random: () => number = Math.random): PetSim {
  dt = Math.min(Math.max(dt, 0), 0.1);
  const target = petTarget(o);
  // 처음이거나 주인에게서 너무 멀면 → 그 자리로 바로
  if (!sim.placed || Math.hypot(sim.x - o.x, sim.z - o.z) > PET_TELEPORT_DISTANCE) {
    const p = resolveCollisions(target, PET_RADIUS, move.colliders, move.bounds);
    sim.x = p.x;
    sim.z = p.z;
    sim.rotY = o.rotY;
    sim.speed = 0;
    sim.placed = true;
    sim.pose = o.seated ? 'sit' : 'stand';
    sim.poseLeft = 1;
    return sim;
  }

  const dx = target.x - sim.x;
  const dz = target.z - sim.z;
  const dist = Math.hypot(dx, dz);
  const want = dist < PET_ARRIVE ? 0 : Math.min(PET_SPEED, Math.max(o.speed, dist * CATCH_UP));
  sim.speed += (want - sim.speed) * (1 - Math.exp(-ACCEL * dt));
  if (want === 0 && sim.speed < 0.05) sim.speed = 0;

  if (sim.speed > 0 && dist > 1e-4) {
    const step = Math.min(dist, sim.speed * dt);
    const next = resolveCollisions({ x: sim.x + (dx / dist) * step, z: sim.z + (dz / dist) * step }, PET_RADIUS, move.colliders, move.bounds);
    sim.x = next.x;
    sim.z = next.z;
    sim.rotY = lerpAngle(sim.rotY, Math.atan2(dx, dz), 1 - Math.exp(-TURN_RATE * dt));
    sim.pose = 'stand';
    sim.poseLeft = 0.8 + random();
    return sim;
  }

  // 멈춰 있음: 주인을 바라보거나(낚시 중이면 주인이 보는 쪽), 가끔 다른 자세
  const face = o.fishing ? o.rotY : Math.atan2(o.x - sim.x, o.z - sim.z);
  sim.rotY = lerpAngle(sim.rotY, face, 1 - Math.exp(-(TURN_RATE / 3) * dt));
  if (o.seated) {
    sim.pose = 'sit';
    return sim;
  }
  sim.poseLeft -= dt;
  if (sim.poseLeft <= 0) {
    const r = random();
    sim.pose = r < 0.35 ? 'stand' : r < 0.6 ? 'look' : r < 0.85 ? 'wag' : 'sit';
    sim.poseLeft = sim.pose === 'sit' ? 4 + random() * 3 : 1.5 + random() * 2;
  }
  return sim;
}
