import { MINE_ACTION_MS } from '@little-forest/shared';

/**
 * 내가 지금 캐고 있는 광석 바위 (업데이트 3-B, 화면 표시 전용).
 * 금이 가는 표시를 그리려고 "어느 바위를 언제부터"만 기억한다. 보상·성공 여부는 서버가 정한다.
 * React 상태가 아니라 매 프레임 읽는 값이라 그냥 객체로 둔다.
 */
export const localMining: { spotId: string; startedAt: number } = { spotId: '', startedAt: 0 };

/** 캐기 요청을 보냈을 때 (같은 바위를 캐는 중이면 시작 시각을 그대로 둔다) */
export function startLocalMining(spotId: string, now = performance.now()): void {
  if (localMining.spotId === spotId) return;
  localMining.spotId = spotId;
  localMining.startedAt = now;
}

export function stopLocalMining(): void {
  localMining.spotId = '';
  localMining.startedAt = 0;
}

/** 곡괭이질 한 번의 길이 (ms) — 캐기 시간 동안 세 번 */
const SWING_MS = MINE_ACTION_MS / 3;
/** 내리치는 순간 (한 번 휘두르는 시간 중 비율 — 곡괭이 자세의 내려치는 구간과 맞춘다) */
const HIT_AT = 0.72;
/** 내리친 뒤 바위가 흔들리는 시간 (ms) */
const JOLT_MS = 160;

/**
 * 캐기 시작 후 elapsed(ms) 에 바위에 보일 금 개수(0~3)와 흔들림 세기(0~1).
 * 내리칠 때마다 금이 하나씩 늘고, 내리친 직후 잠깐 흔들린다.
 */
export function mineCrackState(elapsed: number): { stage: number; jolt: number } {
  if (!(elapsed >= 0)) return { stage: 0, jolt: 0 };
  const hits = Math.floor((elapsed - SWING_MS * HIT_AT) / SWING_MS) + 1; // 지금까지 내리친 횟수
  const stage = Math.max(0, Math.min(3, hits));
  if (hits < 1 || hits > 3) return { stage, jolt: 0 };
  const sinceHit = elapsed - (SWING_MS * HIT_AT + (hits - 1) * SWING_MS);
  return { stage, jolt: sinceHit < JOLT_MS ? 1 - sinceHit / JOLT_MS : 0 };
}
