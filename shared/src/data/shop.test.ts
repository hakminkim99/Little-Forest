import { describe, expect, it } from 'vitest';
import { HOME_FURNITURE_KINDS } from '../world/homeFurniture';
import { getCollectible } from './items';
import { BUFF_ITEMS, CONSUMABLES, isBuffItemId, isUsableItemId } from './consumables';
import { getCookRecipe } from './cooking';
import {
  ACORN_GOODS,
  ACORN_GOODS_DAILY_MAX,
  ACORN_GOODS_IDS,
  ACORN_GOODS_PRICES,
  getAcornGoods,
  goodsRemainingToday,
  isAcornGoodsId,
  COIN_SHOP_ITEM_IDS,
  COIN_SHOP_PRICES,
  isCoinShopItemId,
  FURNITURE_PRICES,
  SELLABLE_ITEM_IDS,
  SELL_PRICES,
  SHOP_KEEPER_ID,
  isSellableItemId,
  isShopFurnitureKind,
  shopTotal,
} from './shop';
import { getVillager, pickDialogue } from './villagers';

// DB 상품표(마이그레이션)와 같은지는 server/src/db/shopRepo.test.ts 가 실제 마이그레이션을 실행해 확인한다

describe('도토리 상점 가격표', () => {
  it('판매가는 들꽃 3 · 버섯 5 · 나뭇가지 2 · 사과 4 · 산딸기 2 · 튤립·데이지·코스모스 2 (+ 광석 6종, 업데이트 3-C · 요리 8종, 업데이트 10)', () => {
    expect(SELL_PRICES).toEqual({
      wildflower: 3, mushroom: 5, branch: 2, apple: 4, raspberry: 2, tulip: 2, daisy: 2, cosmos: 2,
      stone: 1, coal: 2, copper_ore: 3, iron_ore: 6, gold_ore: 20, diamond: 60,
      mushroom_saute: 22, grilled_fish: 18, fish_soup: 20, apple_pie: 20, raspberry_jam: 15, lemonade: 12, fruit_punch: 18, forest_bento: 40,
      salt_mushroom: 14, apple_bread: 14, berry_cake: 16,
      // 업데이트 22-B: 채소 4종 (씨앗값 + 2) · 채소 요리 3종
      carrot: 10, tomato: 12, pumpkin: 16, cabbage: 12, carrot_stirfry: 20, tomato_soup: 26, pumpkin_porridge: 22,
      // 업데이트 22-C: 곤충 10종
      yellow_butterfly: 5, ladybug: 5, honeybee: 6, caterpillar: 5, cicada: 8, rhino_beetle: 25, firefly: 15, dragonfly: 8, cricket: 6, snow_moth: 18,
    });
    for (const id of SELLABLE_ITEM_IDS) expect((getCollectible(id) as { sellable?: boolean } | undefined)?.sellable, id).toBe(true);
    for (const id of SELLABLE_ITEM_IDS) expect(getCollectible(id), id).toBeTruthy();
  });

  it('집에 둘 수 있는 가구 13종 모두 가격이 있고 25~120 도토리', () => {
    expect(Object.keys(FURNITURE_PRICES).sort()).toEqual([...HOME_FURNITURE_KINDS].sort());
    for (const [kind, price] of Object.entries(FURNITURE_PRICES)) {
      expect(Number.isInteger(price), kind).toBe(true);
      expect(price, kind).toBeGreaterThanOrEqual(25);
      expect(price, kind).toBeLessThanOrEqual(120);
    }
  });

  it('상품 확인과 합계', () => {
    expect(isSellableItemId('mushroom')).toBe(true);
    expect(isSellableItemId('apple')).toBe(true);
    expect(isSellableItemId('sunflower')).toBe(false);
    expect(isSellableItemId('koi')).toBe(false);
    expect(isSellableItemId('toString')).toBe(false);
    expect(isShopFurnitureKind('bed')).toBe(true);
    expect(isShopFurnitureKind('fountain')).toBe(false);
    expect(isShopFurnitureKind('constructor')).toBe(false);
    expect(shopTotal('sell', 'wildflower', 4)).toBe(12);
    expect(shopTotal('buy', 'bed', 2)).toBe(240);
    expect(shopTotal('buy', 'wildflower', 1)).toBeNull();
    expect(shopTotal('sell', 'bed', 1)).toBeNull();
  });
});

describe('포근이', () => {
  it('너구리 상점 주인이고 첫 인사가 정해진 문장', () => {
    const v = getVillager(SHOP_KEEPER_ID)!;
    expect(v).toMatchObject({ name: '포근이', species: 'raccoon' });
    const first = pickDialogue('pogeun', { visits: 0, sinceLastTalkMs: null, hour: 14, playerName: '숲지기', progress: null, gotRefill: false });
    expect(first[0]).toBe('어서 와! 나는 포근이야. 여기는 도토리 상점이야. 필요한 물건이 있으면 천천히 둘러봐!');
    expect(first).toHaveLength(4);
    expect(first.join(' ')).not.toContain('{name}');
  });

  it('상품 수: 전체 55개 = 채집물·요리·곤충 판매 42개 + 개인 집 가구 구매 13개', () => {
    expect(Object.keys(SELL_PRICES)).toHaveLength(42);
    expect(Object.keys(FURNITURE_PRICES)).toHaveLength(13);
    expect(Object.keys(SELL_PRICES).length + Object.keys(FURNITURE_PRICES).length).toBe(55);
  });

  it('업데이트 10: 요리 8종은 모두 팔 수 있고, 요리 분류다', () => {
    for (const id of ['mushroom_saute', 'grilled_fish', 'fish_soup', 'apple_pie', 'raspberry_jam', 'lemonade', 'fruit_punch', 'forest_bento']) {
      expect(SELL_PRICES).toHaveProperty(id);
      expect(getCollectible(id)).toMatchObject({ category: 'dish', sellable: true });
    }
  });

  it('업데이트 3-C: 광석 판매 가격 (돌 1 · 석탄 2 · 구리 3 · 철 6 · 금 20 · 다이아 60), 모두 광석 분류이고 팔 수 있다', () => {
    expect(SELL_PRICES).toMatchObject({ stone: 1, coal: 2, copper_ore: 3, iron_ore: 6, gold_ore: 20, diamond: 60 });
    for (const id of ['stone', 'coal', 'copper_ore', 'iron_ore', 'gold_ore', 'diamond']) {
      expect(getCollectible(id)).toMatchObject({ category: 'ore', sellable: true });
    }
  });
});

describe('업데이트 8-4: 포근이 잡화점 (은색 동전)', () => {
  it('복숭아·레몬 3 · 씨앗 2 동전, 모두 있는 아이템이고 도토리 가격표와 섞이지 않는다', () => {
    expect(COIN_SHOP_PRICES).toEqual({ peach: 3, lemon: 3, peach_seed: 2, lemon_seed: 2 });
    for (const id of COIN_SHOP_ITEM_IDS) {
      expect(getCollectible(id), id).toBeTruthy();
      expect(isSellableItemId(id), id).toBe(false);
      expect(isShopFurnitureKind(id), id).toBe(false);
    }
    expect(isCoinShopItemId('peach')).toBe(true);
    expect(isCoinShopItemId('silver_coin')).toBe(false);
    expect(isCoinShopItemId('toString')).toBe(false);
  });
});

describe('업데이트 20-B: 도토리 실용품', () => {
  it('상품 13개 (업데이트 22-B 채소 씨앗 4개 포함), 분류 3갈래, 가격은 예정한 값', () => {
    expect(ACORN_GOODS_PRICES).toEqual({
      potion_hp: 15, potion_mp: 15, rice_ball: 25, whetstone: 40, fertilizer: 12, flower_seed_pack: 9, salt: 4, flour: 5, sugar: 6,
      carrot_seed: 8, tomato_seed: 10, pumpkin_seed: 14, cabbage_seed: 10,
    });
    expect(ACORN_GOODS_DAILY_MAX).toEqual({ whetstone: 3 });
    expect(new Set(ACORN_GOODS.map((g) => g.category))).toEqual(new Set(['monster', 'farm', 'cook']));
    expect(new Set(ACORN_GOODS_IDS).size).toBe(ACORN_GOODS.length);
    for (const g of ACORN_GOODS) expect(g.id, g.id).toMatch(/^[a-z0-9_]{1,40}$/);
  });

  it('사면 들어오는 것은 모두 실제 아이템이다 (꽃씨 꾸러미 = 꽃씨 3개)', () => {
    for (const g of ACORN_GOODS) {
      expect(getCollectible(g.grant.itemId), g.id).toBeTruthy();
      expect(g.grant.quantity).toBeGreaterThan(0);
    }
    expect(getAcornGoods('flower_seed_pack')?.grant).toEqual({ itemId: 'flower_seed', quantity: 3 });
    expect(getAcornGoods('toString')).toBeUndefined();
    expect(isAcornGoodsId('whetstone')).toBe(true);
    expect(isAcornGoodsId('peach')).toBe(false);
  });

  it('사서 되팔아도 도토리가 남지 않는다: 실용품은 팔 수 없다 (사는 값 > 파는 값 0)', () => {
    for (const g of ACORN_GOODS) {
      expect(isSellableItemId(g.id), g.id).toBe(false);
      expect(isSellableItemId(g.grant.itemId), g.grant.itemId).toBe(false);
    }
  });

  it('새 요리는 사서 만들어 팔아도 도토리가 늘지 않는다: 판매가 ≤ 재료값 (채집물은 판매가, 사는 재료는 구매가)', () => {
    for (const id of ['salt_mushroom', 'apple_bread', 'berry_cake'] as const) {
      const recipe = getCookRecipe(id)!;
      const ingredients = recipe.ingredients.reduce((sum, g) => {
        const sell = isSellableItemId(g.itemId) ? SELL_PRICES[g.itemId] : undefined;
        const buy = ACORN_GOODS_PRICES[g.itemId];
        const unit = buy ?? sell;
        expect(unit, `${id} 재료 ${g.itemId} 의 값`).toBeDefined();
        return sum + (unit as number) * g.quantity;
      }, 0);
      expect(SELL_PRICES[id], id).toBeLessThanOrEqual(ingredients);
    }
  });

  it('은색 동전 과일이 더 알차다: 물약은 복숭아·레몬보다 조금 적게 찬다', () => {
    expect(CONSUMABLES.potion_hp.hp).toBeLessThan(CONSUMABLES.peach.hp);
    expect(CONSUMABLES.potion_mp.mp).toBeLessThan(CONSUMABLES.lemon.mp);
    expect(CONSUMABLES.rice_ball.hp).toBeLessThan(CONSUMABLES.mushroom_saute.hp);
  });

  it('하루 한도 남은 개수 (숫돌 3개, 다른 것은 한도 없음)', () => {
    expect(goodsRemainingToday('whetstone', 0)).toBe(3);
    expect(goodsRemainingToday('whetstone', 2)).toBe(1);
    expect(goodsRemainingToday('whetstone', 3)).toBe(0);
    expect(goodsRemainingToday('whetstone', 9)).toBe(0);
    expect(goodsRemainingToday('potion_hp', 99)).toBeNull();
  });

  it('숫돌: 10분 동안 공격 ×1.15, 먹는 아이템이 아니라 쓰는 아이템', () => {
    expect(BUFF_ITEMS.whetstone).toEqual({ durationMs: 600_000, attackMultiplier: 1.15 });
    expect(isBuffItemId('whetstone')).toBe(true);
    expect(isBuffItemId('peach')).toBe(false);
    expect(isUsableItemId('whetstone')).toBe(true);
    expect(isUsableItemId('potion_hp')).toBe(true);
    expect(isUsableItemId('apple')).toBe(false);
  });

  it('새 요리 3개: 재료는 2~3종이고 모두 실제 아이템, 소금·밀가루·설탕은 요리 재료 분류', () => {
    for (const id of ['salt_mushroom', 'apple_bread', 'berry_cake'] as const) {
      const r = getCookRecipe(id)!;
      expect(r.ingredients.length, id).toBeGreaterThanOrEqual(2);
      expect(r.ingredients.length, id).toBeLessThanOrEqual(3);
      for (const g of r.ingredients) expect(getCollectible(g.itemId), g.itemId).toBeTruthy();
      expect(getCollectible(id)).toMatchObject({ category: 'dish', sellable: true });
    }
    for (const id of ['salt', 'flour', 'sugar']) expect(getCollectible(id)).toMatchObject({ category: 'ingredient' });
  });
});
