import type { Season } from '@little-forest/shared';

/**
 * 업데이트 16: 나비·반딧불이가 얼마나 보일지 (0..1). 화면 모습만 — 서버·DB 와 상관없음.
 *  - 나비: 낮에 날고, 밤·비·눈·겨울에는 쉰다
 *  - 반딧불이: 해가 지면 나오고, 비·눈·겨울에는 쉰다
 * glow = 밤 불빛 정도(sceneLook.glow, 0 낮 ~ 1 한밤), rain·snow = 날씨 세기(0..1)
 */
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

export function butterflyAmount(glow: number, rain: number, snow: number, season: Season): number {
  if (season === 'winter') return 0;
  return clamp01(1 - glow * 2.5) * clamp01(1 - Math.max(rain, snow) * 1.5);
}

export function fireflyAmount(glow: number, rain: number, snow: number, season: Season): number {
  if (season === 'winter') return 0;
  return clamp01((glow - 0.3) / 0.5) * clamp01(1 - Math.max(rain, snow) * 1.5);
}
