/**
 * 업데이트 22-B: 제철 작물 규칙 — 서버와 클라이언트가 같이 쓴다.
 *
 * - 게임 속 한 계절 = 현실 하루라서 "제철이 아니면 못 심는다"는 규칙은 없다. 제철에 심으면 보너스만 있다 (벌칙 없음).
 *   · 자라는 시간 ×0.5 (물을 준 뒤 다음 단계까지)
 *   · 거둘 때 작물 +1개
 * - 제철인지는 **심을 때의 계절**(서버 시각 gameTimeAt(now).season)로 서버가 정하고 DB 칸(in_season)에 저장한다.
 *   절반이 된 성장 시간은 DB 도 같은 규칙(lf_crop_grow_ms)으로 계산한다.
 * - 제철이 있는 것은 새 채소 4가지뿐. 해바라기·복숭아·레몬은 제철이 없다 (예전과 똑같이 자란다).
 */
import type { Season } from './gameTime';

/** 씨앗 → 제철 계절 (네 채소의 계절은 모두 다르다) */
export const CROP_SEASON = {
  carrot_seed: 'spring',
  tomato_seed: 'summer',
  pumpkin_seed: 'autumn',
  cabbage_seed: 'winter',
} as const satisfies Record<string, Season>;

/** 제철에 심으면 자라는 시간에 곱하는 값 */
export const IN_SEASON_GROW_FACTOR = 0.5;
/** 제철에 심으면 거둘 때 더 받는 작물 수 */
export const IN_SEASON_HARVEST_BONUS = 1;

/** 이 씨앗의 제철 (없으면 null) */
export function cropSeason(seedId: string): Season | null {
  return Object.hasOwn(CROP_SEASON, seedId) ? CROP_SEASON[seedId as keyof typeof CROP_SEASON] : null;
}

/** 이 씨앗을 이 계절에 심으면 제철인지 */
export function isInSeason(seedId: string, season: Season): boolean {
  return cropSeason(seedId) === season;
}

/** 칸 하나의 자라는 시간 (제철이면 절반). DB 의 lf_crop_grow_ms 와 같은 계산 (정수 나눗셈) */
export function cropGrowMs(baseMs: number, inSeason: boolean | undefined): number {
  return inSeason ? Math.floor(baseMs * IN_SEASON_GROW_FACTOR) : baseMs;
}

/** 거둘 때 더 받는 수 */
export function cropHarvestBonus(inSeason: boolean | undefined): number {
  return inSeason ? IN_SEASON_HARVEST_BONUS : 0;
}
