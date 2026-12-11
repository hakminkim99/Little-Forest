import { describe, expect, it } from 'vitest';
import { HOME_FURNITURE_KINDS } from '../world/homeFurniture';
import { getCollectible } from './items';
import {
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
  it('판매가는 들꽃 3 · 버섯 5 · 나뭇가지 2 · 사과 4 · 산딸기 2 · 튤립·데이지·코스모스 2', () => {
    expect(SELL_PRICES).toEqual({ wildflower: 3, mushroom: 5, branch: 2, apple: 4, raspberry: 2, tulip: 2, daisy: 2, cosmos: 2 });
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

  it('상품 수: 전체 21개 = 채집물 판매 8개 + 개인 집 가구 구매 13개', () => {
    expect(Object.keys(SELL_PRICES)).toHaveLength(8);
    expect(Object.keys(FURNITURE_PRICES)).toHaveLength(13);
    expect(Object.keys(SELL_PRICES).length + Object.keys(FURNITURE_PRICES).length).toBe(21);
  });
});
