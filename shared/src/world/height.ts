/**
 * 캐릭터가 서 있어야 하는 높이(발바닥 y).
 * 땅은 평평해서 0, 나무다리 위에서는 실제 발판의 "윗면" 높이, 다리 양 끝은 짧은 나무 경사로.
 * Bridge.tsx 가 발판·경사로를 그릴 때도 여기 값을 그대로 쓰므로 보이는 모양과 발 높이가 어긋나지 않는다.
 * 높이는 (x, z) 만으로 정해지므로 서버·통신은 바꿀 필요가 없다 (모든 화면이 같은 값을 계산).
 */
import { worldToLocal } from '../math';
import { BRIDGE } from './layout';

const HALF = BRIDGE.length / 2;
const { baseY, arch, planks, plankThickness, plankFill } = BRIDGE.deck;

/** 발판 한 칸의 길이 (다리 길이 방향) */
export const BRIDGE_PLANK_PITCH = BRIDGE.length / planks;

/** 다리 길이 방향 위치 s(-length/2..length/2)에서 아치 곡선 높이 (= 발판 "중심"이 놓이는 높이) */
export function bridgeArchY(s: number): number {
  const t = s / HALF;
  return baseY + arch * (1 - t * t);
}

/** 아치 곡선의 기울기 dy/ds */
export function bridgeArchSlope(s: number): number {
  return (-2 * arch * s) / (HALF * HALF);
}

export interface BridgePlank {
  /** 다리 길이 방향 중심 위치 */
  s: number;
  /** 발판 중심 높이 */
  y: number;
  /** 기울기 dy/ds (발판은 아치의 접선 방향으로 놓인다) */
  slope: number;
  /** Three.js rotation-x (= -atan(slope)) */
  tilt: number;
  /** 발판 길이 (다리 길이 방향, 틈 제외) */
  depth: number;
}

/** 다리 발판 11장 — Bridge.tsx 가 이 목록 그대로 그린다 */
export const BRIDGE_PLANKS: readonly BridgePlank[] = Array.from({ length: planks }, (_, i) => {
  const s = -HALF + BRIDGE_PLANK_PITCH * (i + 0.5);
  const slope = bridgeArchSlope(s);
  return { s, y: bridgeArchY(s), slope, tilt: -Math.atan(slope), depth: BRIDGE_PLANK_PITCH * plankFill };
});

/**
 * 발판 한 장의 윗면 높이 (위치 s).
 * 두께 T 인 상자를 rotation-x = -atan(m) 로 기울이면 윗면은 중심에서 수직으로 (T/2)·√(1+m²) 위에 있고
 * 기울기 m 인 직선이 된다:  y = y_i + m·(s − s_i) + (T/2)·√(1+m²)
 */
function plankTopAt(p: BridgePlank, s: number): number {
  return p.y + p.slope * (s - p.s) + (plankThickness / 2) * Math.sqrt(1 + p.slope * p.slope);
}

/** 다리 위(|s| ≤ length/2)의 발판 윗면 높이 */
export function bridgeDeckTopAt(s: number): number {
  const i = Math.max(0, Math.min(planks - 1, Math.floor((s + HALF) / BRIDGE_PLANK_PITCH)));
  return plankTopAt(BRIDGE_PLANKS[i], s);
}

/** 다리 양 끝(s = ±length/2)의 발판 윗면 높이 = 경사로가 시작하는 높이 */
export const BRIDGE_END_TOP = bridgeDeckTopAt(HALF);

/**
 * 다리 길이 방향 위치 s 에서 걷는 면의 높이: 발판 → 양 끝 경사로(직선으로 0까지) → 그 밖은 0.
 * (너비 판정은 하지 않는다 — groundHeightAt 이 한다)
 */
export function bridgeSurfaceAt(s: number): number {
  const a = Math.abs(s);
  if (a <= HALF) return bridgeDeckTopAt(s);
  if (a <= HALF + BRIDGE.rampLength) return BRIDGE_END_TOP * (1 - (a - HALF) / BRIDGE.rampLength);
  return 0;
}

/** 월드 (x, z) 에서 발이 닿아야 하는 높이. 평평한 땅은 0 */
export function groundHeightAt(x: number, z: number): number {
  const local = worldToLocal(BRIDGE.x, BRIDGE.z, BRIDGE.rotY, x, z);
  if (Math.abs(local.x) > BRIDGE.width / 2) return 0;
  if (Math.abs(local.z) > HALF + BRIDGE.rampLength) return 0;
  return bridgeSurfaceAt(local.z);
}

/**
 * 그리는 높이를 목표 높이로 옮긴다 (초당 최대 maxSpeed).
 * 다리·경사로를 걸을 때의 높이 변화(초당 약 1.3 이하)는 그대로 따라가 발이 면에 붙어 있고,
 * 경사로 옆면처럼 높이가 한 번에 바뀌는 곳에서만 짧게(0.05초 안팎) 이어 준다 → 툭 튀지 않음.
 */
export const GROUND_FOLLOW_SPEED = 3;

export function approachHeight(current: number, target: number, dt: number, maxSpeed: number = GROUND_FOLLOW_SPEED): number {
  const step = maxSpeed * Math.max(0, dt);
  if (Math.abs(target - current) <= step) return target;
  return current + Math.sign(target - current) * step;
}
