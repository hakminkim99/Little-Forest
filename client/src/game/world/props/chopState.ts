import { create } from 'zustand';
import { CHOP_ACTION_MS, CHOP_SWINGS, GATHER_SPOTS } from '@little-forest/shared';

/**
 * 나무 베기 화면 연출용 계산 (업데이트 7+). 나뭇가지·나무가 쓰러지는 때는 모두 서버가 정한다.
 * 여기서는 "누가 어느 나무를 베고 있는지"를 방 상태(위치·동작)로 짐작해 그 나무를 흔들기만 한다.
 */

/** 도끼질 한 번의 길이 (ms) — 베는 시간 동안 CHOP_SWINGS 번 */
export const CHOP_SWING_MS = CHOP_ACTION_MS / CHOP_SWINGS;
/** 도끼가 나무에 닿는 순간 (한 번 휘두르는 시간 중 비율 — 도끼 자세의 내려치는 구간과 맞춘다) */
export const CHOP_HIT_AT = 0.72;
/** 도끼가 닿은 뒤 나무가 흔들리는 시간 (ms) */
const JOLT_MS = 220;

/**
 * 베기 시작 후 elapsed(ms) 에 지금까지 도끼가 닿은 횟수(0~CHOP_SWINGS)와 흔들림 세기(0~1).
 * 닿을 때마다 hits 가 하나씩 늘고, 닿은 직후 잠깐 흔들린다.
 */
export function chopHitState(elapsed: number): { hits: number; jolt: number } {
  if (!(elapsed >= 0)) return { hits: 0, jolt: 0 };
  const raw = Math.floor((elapsed - CHOP_SWING_MS * CHOP_HIT_AT) / CHOP_SWING_MS) + 1;
  const hits = Math.max(0, Math.min(CHOP_SWINGS, raw));
  if (raw < 1 || raw > CHOP_SWINGS) return { hits, jolt: 0 };
  const sinceHit = elapsed - (CHOP_SWING_MS * CHOP_HIT_AT + (raw - 1) * CHOP_SWING_MS);
  return { hits, jolt: sinceHit < JOLT_MS ? 1 - sinceHit / JOLT_MS : 0 };
}

const CHOP_TREES = GATHER_SPOTS.filter((s) => s.kind === 'chopTree');

/** (x, z) 에 서서 도끼질하는 사람이 베고 있는 나무 (가장 가까운, 손이 닿는 나무). 없으면 '' */
export function chopTargetOf(x: number, z: number, space: string): string {
  if (space !== '') return '';
  let best = '';
  let bestD = Infinity;
  for (const s of CHOP_TREES) {
    const d = Math.hypot(s.x - x, s.z - z);
    if (d <= s.reach + 0.6 && d < bestD) {
      best = s.id;
      bestD = d;
    }
  }
  return best;
}

/** 지금 누군가 베고 있는 나무 id 들 (정렬해서 ',' 로 이은 한 줄 — 바뀔 때만 다시 그린다) */
export const useChoppingStore = create<{ key: string }>(() => ({ key: '' }));

export function setChoppingTrees(ids: Iterable<string>): void {
  const key = [...new Set(ids)].filter(Boolean).sort().join(',');
  if (useChoppingStore.getState().key !== key) useChoppingStore.setState({ key });
}
