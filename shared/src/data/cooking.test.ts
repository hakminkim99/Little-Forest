import { describe, expect, it } from 'vitest';
import { COOK_RECIPES, COOK_RECIPE_IDS, checkCookRecipe, getCookRecipe, isCookRecipeId } from './cooking';
import { CONSUMABLES } from './consumables';
import { SELL_PRICES } from './shop';
import { getCollectible } from './items';

describe('업데이트 10: 모닥불 부엌 요리', () => {
  it('요리 14가지 (기존 8 + 업데이트 20-B 새 요리 3 + 22-B 채소 요리 3) — 모두 요리 아이템이고, 먹을 수 있고, 팔 수 있다', () => {
    expect(COOK_RECIPE_IDS).toEqual([
      'mushroom_saute', 'grilled_fish', 'fish_soup', 'apple_pie', 'raspberry_jam', 'lemonade', 'fruit_punch', 'forest_bento',
      'salt_mushroom', 'apple_bread', 'berry_cake', 'carrot_stirfry', 'tomato_soup', 'pumpkin_porridge',
    ]);
    for (const id of COOK_RECIPE_IDS) {
      expect(getCollectible(id)?.category, id).toBe('dish');
      expect(CONSUMABLES, id).toHaveProperty(id);
      expect(SELL_PRICES, id).toHaveProperty(id);
    }
  });

  it('재료는 모두 있는 아이템이고 요리가 아니며, 한 요리법 안에서 겹치지 않는다', () => {
    for (const r of COOK_RECIPES) {
      const ids = r.ingredients.map((g) => g.itemId);
      expect(new Set(ids).size, r.id).toBe(ids.length);
      for (const g of r.ingredients) {
        expect(getCollectible(g.itemId), g.itemId).toBeTruthy();
        expect(getCollectible(g.itemId)?.category).not.toBe('dish');
        expect(g.quantity).toBeGreaterThan(0);
      }
    }
  });

  it('가방으로 만들 수 있는지 (모자라면 어느 재료가 모자란지)', () => {
    const pie = getCookRecipe('apple_pie')!;
    expect(checkCookRecipe(pie, [{ itemId: 'apple', quantity: 3 }, { itemId: 'branch', quantity: 5 }]).canCook).toBe(true);
    const short = checkCookRecipe(pie, [{ itemId: 'apple', quantity: 2 }]);
    expect(short.canCook).toBe(false);
    expect(short.costs).toEqual([
      { itemId: 'apple', need: 3, have: 2, enough: false },
      { itemId: 'branch', need: 1, have: 0, enough: false },
    ]);
    expect(isCookRecipeId('apple_pie')).toBe(true);
    expect(isCookRecipeId('apple')).toBe(false);
  });
});
