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

/** 내리치는 순간 (한 번 휘두르는 시간 중 비율 — 곡괭이 자세의 내려치는 구간과 맞춘다) */
const HIT_AT = 0.72;
/** 내리친 뒤 바위가 흔들리는 시간 (ms) */
const JOLT_MS = 160;

/**
 * 캐기 시작 후 elapsed(ms) 에 바위에 보일 금 개수(0~3)와 흔들림 세기(0~1).
 * 내리칠 때마다 금이 하나씩 늘고, 내리친 직후 잠깐 흔들린다.
 * actionMs: 캐는 시간 (업데이트 25-B: 철 곡괭이가 있으면 짧다 — 그 시간 동안 세 번)
 */
export function mineCrackState(elapsed: number, actionMs: number = MINE_ACTION_MS): { stage: number; jolt: number } {
  if (!(elapsed >= 0)) return { stage: 0, jolt: 0 };
  const SWING_MS = actionMs / 3;
  const hits = Math.floor((elapsed - SWING_MS * HIT_AT) / SWING_MS) + 1; // 지금까지 내리친 횟수
  const stage = Math.max(0, Math.min(3, hits));
  if (hits < 1 || hits > 3) return { stage, jolt: 0 };
  const sinceHit = elapsed - (SWING_MS * HIT_AT + (hits - 1) * SWING_MS);
  return { stage, jolt: sinceHit < JOLT_MS ? 1 - sinceHit / JOLT_MS : 0 };
}

// ───────────── 3-C: 바위가 부서지는 연출 ─────────────

/** 부서지는 연출 하나 (모두의 화면에서: 바위가 "사라짐"으로 바뀐 순간) */
export interface RockBreak {
  spotId: string;
  /** 연출을 시작한 시각 (ms, performance.now 기준) */
  at: number;
}

/** 부서지는 연출이 보이는 시간 (ms) */
export const ROCK_BREAK_MS = 900;

/**
 * 이전·지금 "사라진 장소" 목록을 비교해 방금 부서진 바위만 고른다.
 * 광산 바위가 아닌 장소, 처음 받은 목록(prev = null: 이미 캐져 있던 바위)은 연출하지 않는다.
 */
export function newlyBroken(prev: ReadonlySet<string> | null, next: ReadonlySet<string>, rockIds: ReadonlySet<string>): string[] {
  if (!prev) return [];
  const out: string[] = [];
  for (const id of next) if (rockIds.has(id) && !prev.has(id)) out.push(id);
  return out;
}

/** 시간이 지난 연출을 뺀 목록 (바뀐 게 없으면 같은 배열을 돌려준다 → 다시 그리지 않음) */
export function pruneBreaks(list: readonly RockBreak[], now: number): readonly RockBreak[] {
  const kept = list.filter((b) => now - b.at < ROCK_BREAK_MS);
  return kept.length === list.length ? list : kept;
}
