import { describe, expect, it } from 'vitest';
import {
  GARDEN_GROW_MS,
  GARDEN_PLOTS,
  HOME_GROW_MS,
  TOOL_IDS,
  WATERING_CAN_REACH,
  gardenWaterNeighbor,
  getOreCraft,
  homeWaterNeighbor,
  toolBit,
} from '../index';

const NOW = 10_000_000;
const seed = (plotId: string) => ({ plotId, waterCount: 0, wateredAt: 0 });
const wet = (plotId: string, waterCount = 1) => ({ plotId, waterCount, wateredAt: NOW - 1000 });
const bed0 = [0, 1, 2, 3, 4, 5].map((i) => `plot-${i}`);

describe('구리 물뿌리개 (업데이트 26-A)', () => {
  it('만드는 법: 구리 8 · 나뭇가지 4 · 은색 동전 10. 예전 도구의 비트 자리는 그대로', () => {
    expect(getOreCraft('copper_watering_can')).toMatchObject({
      kind: 'tool',
      costs: [
        { itemId: 'copper_ore', quantity: 8 },
        { itemId: 'branch', quantity: 4 },
        { itemId: 'silver_coin', quantity: 10 },
      ],
    });
    expect(TOOL_IDS.map(toolBit)).toEqual([1, 2, 4]);
    expect(toolBit('iron_pickaxe')).toBe(1);
    expect(toolBit('sturdy_rod')).toBe(2);
  });

  describe('마을 텃밭의 옆 칸', () => {
    it('가장 가까운 목마른 칸, 거리가 같으면 번호가 작은 칸 (두 밭 모두)', () => {
      for (const b of [0, 6]) {
        const id = (i: number) => `plot-${b + i}`;
        const all = bed0.map((_, i) => seed(id(i)));
        // 앞뒤 칸(1.1m) 과 양옆 칸(1.1m) 이 모두 같은 거리 → 번호가 작은 칸
        expect(gardenWaterNeighbor(id(1), all, NOW)).toBe(id(0));
        expect(gardenWaterNeighbor(id(0), all, NOW)).toBe(id(1));
        expect(gardenWaterNeighbor(id(4), all, NOW)).toBe(id(1));
        // 순서를 뒤집어 넘겨도 같다
        expect(gardenWaterNeighbor(id(4), [...all].reverse(), NOW)).toBe(id(1));
        // 가까운 칸이 젖어 있으면 그다음 칸 — 한 밭 안은 모두 닿는다
        expect(gardenWaterNeighbor(id(0), [seed(id(0)), wet(id(1)), wet(id(3)), seed(id(5))], NOW)).toBe(id(5));
      }
    });

    it('빈 칸·물이 충분한 칸·다 자란 칸·다른 밭은 고르지 않는다', () => {
      expect(gardenWaterNeighbor('plot-0', [seed('plot-0')], NOW)).toBeNull();
      expect(gardenWaterNeighbor('plot-0', [seed('plot-0'), wet('plot-1'), { plotId: 'plot-3', waterCount: 2, wateredAt: 0 }], NOW)).toBeNull();
      expect(gardenWaterNeighbor('plot-0', [seed('plot-0'), ...GARDEN_PLOTS.filter((p) => p.bed === 1).map((p) => seed(p.id))], NOW)).toBeNull();
    });

    it('고른 칸이 비었거나 물이 필요 없으면 옆 칸도 없다. 모르는 칸도 없다', () => {
      expect(gardenWaterNeighbor('plot-0', [seed('plot-1')], NOW)).toBeNull();
      expect(gardenWaterNeighbor('plot-0', [wet('plot-0'), seed('plot-1')], NOW)).toBeNull();
      expect(gardenWaterNeighbor('plot-99', [seed('plot-99'), seed('plot-1')], NOW)).toBeNull();
    });

    it('제철 칸은 절반 시간에 다시 목마르다', () => {
      const half = { plotId: 'plot-1', waterCount: 1, wateredAt: NOW - GARDEN_GROW_MS / 2 - 10 };
      expect(gardenWaterNeighbor('plot-0', [seed('plot-0'), half], NOW)).toBeNull();
      expect(gardenWaterNeighbor('plot-0', [seed('plot-0'), { ...half, inSeason: true }], NOW)).toBe('plot-1');
    });
  });

  describe('발코니의 옆 칸', () => {
    it(`${WATERING_CAN_REACH}m 안의 가장 가까운 칸 (앞뒤 → 옆 → 대각선). 먼 칸은 고르지 않는다`, () => {
      expect(homeWaterNeighbor('hp-0', [seed('hp-0'), seed('hp-1'), seed('hp-3')], 6, NOW)).toBe('hp-3');
      expect(homeWaterNeighbor('hp-0', [seed('hp-0'), seed('hp-1'), wet('hp-3')], 6, NOW)).toBe('hp-1');
      expect(homeWaterNeighbor('hp-0', [seed('hp-0'), seed('hp-4')], 6, NOW)).toBe('hp-4');
      expect(homeWaterNeighbor('hp-0', [seed('hp-0'), seed('hp-2'), seed('hp-5')], 6, NOW)).toBeNull();
      // 가운데 칸의 양옆은 같은 거리 → 번호가 작은 칸
      expect(homeWaterNeighbor('hp-1', [seed('hp-1'), seed('hp-2'), seed('hp-0')], 6, NOW)).toBe('hp-0');
    });

    it('아직 열리지 않은 칸은 고르지 않는다', () => {
      const plots = [seed('hp-0'), seed('hp-6')];
      expect(homeWaterNeighbor('hp-0', plots, 6, NOW)).toBeNull();
      expect(homeWaterNeighbor('hp-0', plots, 8, NOW)).toBe('hp-6');
    });

    it('자라는 시간은 발코니 시간(HOME_GROW_MS)으로 본다', () => {
      const at = (ago: number) => [seed('hp-0'), { plotId: 'hp-3', waterCount: 1, wateredAt: NOW - ago }];
      expect(homeWaterNeighbor('hp-0', at(HOME_GROW_MS - 1000), 6, NOW)).toBeNull();
      expect(homeWaterNeighbor('hp-0', at(HOME_GROW_MS + 1000), 6, NOW)).toBe('hp-3');
    });
  });
});
