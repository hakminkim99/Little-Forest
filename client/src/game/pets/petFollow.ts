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
  FETCH_DROP_S,
  FETCH_FLIGHT_S,
  FETCH_GRAB_S,
  FETCH_MAX_S,
  FETCH_ROLL_S,
  PET_FOLLOW_DISTANCE,
  PET_RADIUS,
  PET_SPEED,
  PET_TELEPORT_DISTANCE,
  ballAt,
  fetchPlan,
  fetchPoints,
  lerpAngle,
  resolveCollisions,
  type FetchPlan,
  type FetchPoints,
  type MovementOptions,
  type PetKind,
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
  /** 업데이트 19-B: 공놀이 중이면 그 상태 (null = 따라다니기) */
  fetch: FetchState | null;
}

/** 공놀이 단계: 달려감 → (고양이) 딴짓 → 물기 → 가져오기 → 내려놓고 꼬리 흔들기 */
export type FetchPhase = 'run' | 'dawdle' | 'grab' | 'return' | 'drop';

export interface FetchState {
  phase: FetchPhase;
  /** 던진 뒤 흐른 시간 (초) */
  t: number;
  /** 지금 단계에 들어온 뒤 흐른 시간 */
  phaseT: number;
  plan: FetchPlan;
  /** 벽에 박히지 않게 밀어낸 공의 자리들 */
  points: FetchPoints;
  /** 딴짓을 이미 했는지 */
  dawdled: boolean;
  /** 공 (화면이 읽어 그린다: 땅 위 높이는 y) */
  ball: { x: number; y: number; z: number };
}

/** 공의 반지름 (벽에서 밀어낼 때) */
export const BALL_RADIUS = 0.12;
/** 공놀이 중 주인에게서 이보다 멀어지면 공을 놓고 따라온다 */
export const FETCH_ABANDON_DISTANCE = 10;
/** 공에 이만큼 가까우면 물 수 있다 */
const FETCH_REACH = 0.3;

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
  return { x: 0, z: 0, rotY: 0, speed: 0, pose: 'stand', poseLeft: 1.5, placed: false, fetch: null };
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
  // 업데이트 19-B: 공놀이 중에는 공을 쫓아 주인에게서 멀어져도 순간이동하지 않는다. 너무 멀어지면 공을 놓고 따라온다
  if (sim.fetch && sim.placed) {
    if (Math.hypot(sim.x - o.x, sim.z - o.z) > FETCH_ABANDON_DISTANCE) sim.fetch = null;
    else {
      stepFetch(sim, sim.fetch, o, dt, move);
      if (sim.fetch) return sim;
    }
  }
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
    sim.fetch = null; // 순간이동하면 공놀이는 접는다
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

/**
 * 업데이트 19-B: 공놀이 시작. 같은 종류·seed 면 어느 화면에서나 같은 계획이다 (서버가 seed 를 정한다).
 * 던지는 자리는 이 순간 주인 앞쪽. 앉아 있거나 낚시 중이어도 연출은 그대로 한다.
 */
export function startFetch(sim: PetSim, o: PetOwner, kind: PetKind, seed: number, move: MovementOptions = {}): void {
  const plan = fetchPlan(kind, seed);
  const raw = fetchPoints(plan, o);
  const landing = resolveCollisions(raw.landing, BALL_RADIUS, move.colliders, move.bounds);
  const final = resolveCollisions(raw.final, BALL_RADIUS, move.colliders, move.bounds);
  const start = { x: raw.start.x, z: raw.start.z };
  sim.fetch = { phase: 'run', t: 0, phaseT: 0, plan, points: { start, landing, final }, dawdled: false, ball: { x: start.x, y: 1, z: start.z } };
}

function goPhase(f: FetchState, phase: FetchPhase): void {
  f.phase = phase;
  f.phaseT = 0;
}

/** 목표로 한 걸음. 남은 거리를 돌려준다 */
function moveToward(sim: PetSim, tx: number, tz: number, speed: number, dt: number, move: MovementOptions): number {
  const dx = tx - sim.x;
  const dz = tz - sim.z;
  const dist = Math.hypot(dx, dz);
  if (dist < 1e-4) {
    sim.speed = 0;
    return 0;
  }
  const step = Math.min(dist, speed * dt);
  const next = resolveCollisions({ x: sim.x + (dx / dist) * step, z: sim.z + (dz / dist) * step }, PET_RADIUS, move.colliders, move.bounds);
  sim.x = next.x;
  sim.z = next.z;
  sim.speed = speed;
  sim.rotY = lerpAngle(sim.rotY, Math.atan2(dx, dz), 1 - Math.exp(-TURN_RATE * dt));
  sim.pose = 'stand';
  return Math.hypot(tx - sim.x, tz - sim.z);
}

/** 공놀이 한 프레임. 끝나면(또는 주인이 멀어지면) sim.fetch 를 null 로 되돌려 따라다니기로 돌아간다 */
function stepFetch(sim: PetSim, f: FetchState, o: PetOwner, dt: number, move: MovementOptions): void {
  f.t += dt;
  f.phaseT += dt;
  const { plan, points } = f;
  if (f.t > FETCH_MAX_S + plan.dawdle) {
    sim.fetch = null; // 너무 오래 걸리면 접는다
    return;
  }
  const settle = FETCH_FLIGHT_S + FETCH_ROLL_S;
  const ground = (): void => {
    const b = ballAt(points, Math.min(f.t, settle));
    f.ball.x = b.x;
    f.ball.y = b.y;
    f.ball.z = b.z;
  };
  switch (f.phase) {
    case 'run': {
      ground();
      // 던지는 순간에는 잠깐 공을 쳐다본다 (공이 떨어진 뒤에야 달려간다)
      if (f.t < 0.25) {
        sim.speed = 0;
        sim.rotY = lerpAngle(sim.rotY, Math.atan2(f.ball.x - sim.x, f.ball.z - sim.z), 1 - Math.exp(-TURN_RATE * dt));
        return;
      }
      const left = moveToward(sim, f.ball.x, f.ball.z, plan.speed, dt, move);
      if (left < FETCH_REACH && f.t >= FETCH_FLIGHT_S) goPhase(f, plan.dawdle > 0 && !f.dawdled ? 'dawdle' : 'grab');
      return;
    }
    case 'dawdle': {
      // 고양이: 공을 한 번 툭 치고 딴짓하다 가져온다 (공은 조금 더 굴러간다)
      sim.speed = 0;
      sim.pose = f.phaseT < plan.dawdle * 0.5 ? 'look' : 'wag';
      const k = Math.min(1, f.phaseT / 0.4);
      const dirx = points.final.x - points.landing.x;
      const dirz = points.final.z - points.landing.z;
      const len = Math.hypot(dirx, dirz) || 1;
      f.ball.x = points.final.x + (dirx / len) * 0.5 * k;
      f.ball.z = points.final.z + (dirz / len) * 0.5 * k;
      f.ball.y = 0.15;
      if (f.phaseT >= plan.dawdle) {
        f.dawdled = true;
        points.final = resolveCollisions({ x: f.ball.x, z: f.ball.z }, BALL_RADIUS, move.colliders, move.bounds);
        goPhase(f, 'run');
      }
      return;
    }
    case 'grab': {
      sim.speed = 0;
      sim.pose = 'stand';
      holdBall(sim, f);
      if (f.phaseT >= FETCH_GRAB_S) goPhase(f, 'return');
      return;
    }
    case 'return': {
      const drop = around(o, 0.3, 0.55);
      const left = moveToward(sim, drop.x, drop.z, plan.speed, dt, move);
      holdBall(sim, f);
      if (left < 0.3) goPhase(f, 'drop');
      return;
    }
    case 'drop': {
      sim.speed = 0;
      sim.pose = 'wag';
      sim.poseLeft = 1;
      sim.rotY = lerpAngle(sim.rotY, Math.atan2(o.x - sim.x, o.z - sim.z), 1 - Math.exp(-TURN_RATE * dt));
      // 내려놓은 자리에 공이 놓인다 (공이 통통 한 번)
      const k = Math.min(1, f.phaseT / 0.3);
      f.ball.x = sim.x + Math.sin(sim.rotY) * 0.25;
      f.ball.z = sim.z + Math.cos(sim.rotY) * 0.25;
      f.ball.y = 0.15 + (1 - k) * 0.2;
      if (f.phaseT >= FETCH_DROP_S) sim.fetch = null;
      return;
    }
  }
}

/** 입에 문 공 */
function holdBall(sim: PetSim, f: FetchState): void {
  f.ball.x = sim.x + Math.sin(sim.rotY) * 0.2;
  f.ball.z = sim.z + Math.cos(sim.rotY) * 0.2;
  f.ball.y = 0.22;
}
