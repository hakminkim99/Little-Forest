/**
 * 업데이트 10: 모닥불 부엌 요리 — 만드는 법의 한 곳.
 *
 * - 요리 하나 = 재료 몇 가지 → 요리 1개. 장작으로 나뭇가지(branch)를 쓰는 요리가 많다.
 * - 재료 확인·차감·요리 지급의 최종 판단은 DB(lf_cook)가 한다. DB 의 표(public.cook_recipes · cook_ingredients,
 *   supabase/migrations/20261229000000_cooking_collection_titles.sql)는 이 파일과 정확히 같아야 한다 (테스트로 확인).
 * - 클라이언트는 "이 요리를 만들래요"(COOK {requestId, recipeId}) 의도만 보낸다.
 * - 먹었을 때 회복량은 consumables.ts, 판매가는 shop.ts 의 SELL_PRICES.
 */
import type { CollectibleId } from './items';

export interface CookIngredient {
  itemId: CollectibleId;
  quantity: number;
}

export interface CookRecipe {
  /** 만들어지는 요리의 아이템 id (= 요리법 id) */
  id: CollectibleId;
  ingredients: readonly CookIngredient[];
}

export const COOK_RECIPES = [
  { id: 'mushroom_saute', ingredients: [{ itemId: 'mushroom', quantity: 3 }, { itemId: 'branch', quantity: 1 }] },
  { id: 'grilled_fish', ingredients: [{ itemId: 'crucian', quantity: 1 }, { itemId: 'branch', quantity: 2 }] },
  { id: 'fish_soup', ingredients: [{ itemId: 'minnow', quantity: 2 }, { itemId: 'mushroom', quantity: 1 }, { itemId: 'branch', quantity: 1 }] },
  { id: 'apple_pie', ingredients: [{ itemId: 'apple', quantity: 3 }, { itemId: 'branch', quantity: 1 }] },
  { id: 'raspberry_jam', ingredients: [{ itemId: 'raspberry', quantity: 4 }, { itemId: 'branch', quantity: 1 }] },
  { id: 'lemonade', ingredients: [{ itemId: 'lemon', quantity: 2 }] },
  { id: 'fruit_punch', ingredients: [{ itemId: 'peach', quantity: 1 }, { itemId: 'lemon', quantity: 1 }, { itemId: 'raspberry', quantity: 2 }] },
  {
    id: 'forest_bento',
    ingredients: [
      { itemId: 'crucian', quantity: 1 },
      { itemId: 'mushroom', quantity: 2 },
      { itemId: 'apple', quantity: 2 },
      { itemId: 'branch', quantity: 2 },
    ],
  },
  // 업데이트 20-B: 포근이 실용품(소금·밀가루·설탕)을 쓰는 쉬운 요리 3가지 — 재료는 2~3종
  { id: 'salt_mushroom', ingredients: [{ itemId: 'mushroom', quantity: 2 }, { itemId: 'salt', quantity: 1 }, { itemId: 'branch', quantity: 1 }] },
  { id: 'apple_bread', ingredients: [{ itemId: 'apple', quantity: 2 }, { itemId: 'flour', quantity: 1 }, { itemId: 'branch', quantity: 1 }] },
  { id: 'berry_cake', ingredients: [{ itemId: 'raspberry', quantity: 3 }, { itemId: 'flour', quantity: 1 }, { itemId: 'sugar', quantity: 1 }] },
  // 업데이트 22-B: 텃밭 채소 요리 3가지
  { id: 'carrot_stirfry', ingredients: [{ itemId: 'carrot', quantity: 2 }, { itemId: 'branch', quantity: 1 }] },
  { id: 'tomato_soup', ingredients: [{ itemId: 'tomato', quantity: 2 }, { itemId: 'salt', quantity: 1 }, { itemId: 'branch', quantity: 1 }] },
  { id: 'pumpkin_porridge', ingredients: [{ itemId: 'pumpkin', quantity: 1 }, { itemId: 'sugar', quantity: 1 }, { itemId: 'branch', quantity: 1 }] },
] as const satisfies readonly CookRecipe[];

export type CookRecipeId = (typeof COOK_RECIPES)[number]['id'];
export const COOK_RECIPE_IDS = COOK_RECIPES.map((r) => r.id) as CookRecipeId[];

/** 요리하는 동작(PlayerState.action = 'cook')이 보이는 시간. 서버는 이 시간만큼 기다린 뒤 요리를 준다 */
export const COOK_ACTION_MS = 1800;
export const COOK_SHORT_MESSAGE = '재료가 조금 모자라요.';

export function isCookRecipeId(v: unknown): v is CookRecipeId {
  return typeof v === 'string' && (COOK_RECIPE_IDS as readonly string[]).includes(v);
}

export function getCookRecipe(id: string): CookRecipe | undefined {
  return (COOK_RECIPES as readonly CookRecipe[]).find((r) => r.id === id);
}

export interface CookCheck {
  canCook: boolean;
  costs: { itemId: string; need: number; have: number; enough: boolean }[];
}

/** 가방으로 이 요리를 만들 수 있는지 (화면 표시용. 최종 판단은 DB) */
export function checkCookRecipe(recipe: CookRecipe, inventory: readonly { itemId: string; quantity: number }[]): CookCheck {
  const costs = recipe.ingredients.map((g) => {
    const have = inventory.find((i) => i.itemId === g.itemId)?.quantity ?? 0;
    return { itemId: g.itemId, need: g.quantity, have, enough: have >= g.quantity };
  });
  return { canCook: costs.every((c) => c.enough), costs };
}
