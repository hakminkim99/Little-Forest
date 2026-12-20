import { describe, expect, it } from 'vitest';
import { CROP_SEASON, cropGrowMs, cropHarvestBonus, cropSeason, isInSeason } from './crops';
import { GARDEN_CROPS, GARDEN_GROW_MS, GARDEN_SEED_IDS, gardenPlotGrowMs, harvestReward, isVegetableSeed, plotStage } from './activities';
import { ACORN_GOODS_PRICES, SELL_PRICES } from './shop';
import { getCollectible } from './items';
import { SEASONS } from './gameTime';
import { HOME_GROW_MS, homePlotRemainingMs, homePlotStage } from './homeFarm';

describe('업데이트 22-B: 제철 작물', () => {
  it('새 채소 4가지는 제철 계절이 모두 다르고 네 계절을 하나씩 채운다', () => {
    const seasons = Object.values(CROP_SEASON);
    expect(seasons).toHaveLength(4);
    expect(new Set(seasons)).toEqual(new Set(SEASONS));
    for (const seed of Object.keys(CROP_SEASON)) expect(GARDEN_SEED_IDS, seed).toContain(seed);
  });

  it('기존 작물(해바라기·복숭아·레몬)은 제철이 없다 → 예전과 똑같이 자란다', () => {
    for (const seed of ['flower_seed', 'peach_seed', 'lemon_seed']) {
      expect(cropSeason(seed), seed).toBeNull();
      for (const s of SEASONS) expect(isInSeason(seed, s)).toBe(false);
    }
    expect(isInSeason('carrot_seed', 'spring')).toBe(true);
    expect(isInSeason('carrot_seed', 'summer')).toBe(false);
    expect(cropSeason('toString')).toBeNull();
  });

  it('제철이면 자라는 시간 절반 · 하나 더 거둔다', () => {
    expect(cropGrowMs(60_000, true)).toBe(30_000);
    expect(cropGrowMs(60_000, false)).toBe(60_000);
    expect(cropGrowMs(60_000, undefined)).toBe(60_000);
    expect(cropGrowMs(601, true)).toBe(300); // DB 의 정수 나눗셈과 같다
    expect(cropHarvestBonus(true)).toBe(1);
    expect(cropHarvestBonus(false)).toBe(0);
    expect(gardenPlotGrowMs({ inSeason: true })).toBe(GARDEN_GROW_MS / 2);
    expect(gardenPlotGrowMs({})).toBe(GARDEN_GROW_MS);
  });

  it('텃밭 단계: 제철 칸은 절반 시간에 다음 단계', () => {
    const t0 = 1_000_000;
    const plot = { waterCount: 1, wateredAt: t0, inSeason: true };
    expect(plotStage(plot, t0 + GARDEN_GROW_MS / 2, gardenPlotGrowMs(plot))).toBe('sprout');
    const off = { ...plot, inSeason: false };
    expect(plotStage(off, t0 + GARDEN_GROW_MS / 2, gardenPlotGrowMs(off))).toBe('growingSprout');
    // 발코니 밭도 같은 규칙
    expect(homePlotStage(plot, t0 + HOME_GROW_MS / 2)).toBe('sprout');
    expect(homePlotStage({ waterCount: 1, wateredAt: t0 }, t0 + HOME_GROW_MS / 2)).toBe('growingSprout');
    expect(homePlotRemainingMs(plot, t0)).toBe(HOME_GROW_MS / 2);
  });

  it('채소는 1개 (+제철 1개), 씨앗·도토리는 없다. 기존 작물 보상은 제철 인자와 상관없이 그대로', () => {
    for (const seed of Object.keys(CROP_SEASON) as (keyof typeof CROP_SEASON)[]) {
      expect(isVegetableSeed(seed)).toBe(true);
      expect(harvestReward(seed, () => 0.1)).toEqual({ items: [{ itemId: GARDEN_CROPS[seed].crop, quantity: 1 }], currency: 0 });
      expect(harvestReward(seed, () => 0.1, true)).toEqual({ items: [{ itemId: GARDEN_CROPS[seed].crop, quantity: 2 }], currency: 0 });
    }
    expect(harvestReward('flower_seed', () => 0.2, true)).toEqual(harvestReward('flower_seed', () => 0.2));
    expect(harvestReward('peach_seed', () => 0.1, true)).toEqual(harvestReward('peach_seed', () => 0.1));
    expect(isVegetableSeed('peach_seed')).toBe(false);
  });

  it('도토리 경제: 씨앗을 사서 심어 팔면 칸마다 +2, 제철이어도 +20 을 넘지 않는다. 채소는 채소 분류', () => {
    for (const seed of Object.keys(CROP_SEASON) as (keyof typeof CROP_SEASON)[]) {
      const crop = GARDEN_CROPS[seed].crop as keyof typeof SELL_PRICES;
      const seedPrice = ACORN_GOODS_PRICES[seed];
      expect(seedPrice, seed).toBeGreaterThan(0);
      expect(getCollectible(crop)?.category).toBe('vegetable');
      expect(SELL_PRICES[crop] - seedPrice, seed).toBeLessThanOrEqual(2);
      expect(SELL_PRICES[crop] * 2 - seedPrice, seed).toBeLessThanOrEqual(20);
    }
  });
});
