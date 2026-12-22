import { describe, expect, it } from 'vitest';
import {
  ORE_CRAFTS,
  TOOL_IDS,
  getOreCraft,
  hasTool,
  isDecorationId,
  isOreCraftId,
  maskToTools,
  mineActionMsFor,
  reelWindowMsFor,
  toToolList,
  toolsToMask,
  DECORATION_COLLIDER_RADIUS,
  MINE_ACTION_MS,
  FISHING,
  SELL_PRICES,
} from '../index';

describe('구리·철 도구·장식물 (업데이트 25-B)', () => {
  it('도구 3가지 + 장식물 2가지, 모두 구리나 철을 쓴다. 장식물은 장식물 목록에 있고 충돌 반경이 있다', () => {
    expect(ORE_CRAFTS.filter((c) => c.kind === 'tool').map((c) => c.id)).toEqual([...TOOL_IDS]);
    expect(ORE_CRAFTS.filter((c) => c.kind === 'decoration').map((c) => c.id)).toEqual(['copper_lantern', 'iron_weathervane']);
    for (const c of ORE_CRAFTS) {
      expect(c.costs.some((x) => x.itemId === 'copper_ore' || x.itemId === 'iron_ore'), c.id).toBe(true);
      expect(c.costs.every((x) => x.quantity > 0)).toBe(true);
      expect(new Set(c.costs.map((x) => x.itemId)).size).toBe(c.costs.length);
      if (c.kind === 'decoration') {
        expect(isDecorationId(c.id)).toBe(true);
        expect(DECORATION_COLLIDER_RADIUS[c.id]).toBeGreaterThan(0);
      }
    }
    expect(getOreCraft('iron_pickaxe')?.costs).toEqual([
      { itemId: 'iron_ore', quantity: 8 },
      { itemId: 'copper_ore', quantity: 4 },
      { itemId: 'branch', quantity: 4 },
      { itemId: 'silver_coin', quantity: 25 },
    ]);
    expect(isOreCraftId('copper_lantern')).toBe(true);
    expect(isOreCraftId('diamond')).toBe(false);
  });

  it('만든 물건은 포근이에게 팔 수 없다 (되팔기로 도토리 불리기 막기)', () => {
    for (const c of ORE_CRAFTS) expect((SELL_PRICES as Record<string, number>)[c.id], c.id).toBeUndefined();
  });

  it('가진 도구 ↔ 숫자: 아는 도구만, 순서대로, 중복 없이', () => {
    const mask = toolsToMask(['sturdy_rod', 'nope', 'sturdy_rod']);
    expect(maskToTools(mask)).toEqual(['sturdy_rod']);
    expect(hasTool(mask, 'iron_pickaxe')).toBe(false);
    expect(maskToTools(toolsToMask(['sturdy_rod', 'iron_pickaxe']))).toEqual(['iron_pickaxe', 'sturdy_rod']);
    expect(toToolList(['iron_pickaxe', 3, 'iron_pickaxe'])).toEqual(['iron_pickaxe']);
    expect(toToolList(null)).toEqual([]);
    expect(maskToTools(0)).toEqual([]);
  });

  it('곡괭이: 캐는 시간 0.8배, 낚싯대: 입질 창 +0.3초. 없으면 그대로', () => {
    const pick = toolsToMask(['iron_pickaxe']);
    const rod = toolsToMask(['sturdy_rod']);
    expect(mineActionMsFor(MINE_ACTION_MS, pick)).toBe(Math.round(MINE_ACTION_MS * 0.8));
    expect(mineActionMsFor(MINE_ACTION_MS, rod)).toBe(MINE_ACTION_MS);
    expect(reelWindowMsFor(FISHING.reelWindowMs, rod)).toBe(FISHING.reelWindowMs + 300);
    expect(reelWindowMsFor(FISHING.reelWindowMs, 0)).toBe(FISHING.reelWindowMs);
  });
});
