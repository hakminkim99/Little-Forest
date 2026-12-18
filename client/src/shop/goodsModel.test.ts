import { describe, expect, it } from 'vitest';
import { ACORN_GOODS, ACORN_GOODS_CATEGORIES, SHOP_MAX_BUY, getAcornGoods } from '@little-forest/shared';
import { goodsOfCategory, goodsRowView } from './goodsModel';

const def = (id: string) => getAcornGoods(id)!;

describe('업데이트 20-B: 실용품 탭 모델', () => {
  it('분류 3갈래(몬스터·농사·요리)에 상품이 모두 나뉘어 있다', () => {
    expect(ACORN_GOODS_CATEGORIES.map((c) => c.id)).toEqual(['monster', 'farm', 'cook']);
    const all = ACORN_GOODS_CATEGORIES.flatMap((c) => goodsOfCategory(c.id).map((g) => g.id));
    expect(all.sort()).toEqual(ACORN_GOODS.map((g) => g.id).sort());
    expect(goodsOfCategory('monster').map((g) => g.id)).toEqual(['potion_hp', 'potion_mp', 'rice_ball', 'whetstone']);
    expect(goodsOfCategory('cook').map((g) => g.id)).toEqual(['salt', 'flour', 'sugar']);
  });

  it('한도 없는 상품: 한 번에 SHOP_MAX_BUY 개까지, 도토리 안에서 (합계 = 개당 × 수량)', () => {
    const v = goodsRowView(def('potion_hp'), 3, 1000, 0);
    expect(v).toMatchObject({ remaining: null, maxQty: SHOP_MAX_BUY, qty: 3, total: 45, reason: null, limitText: '' });
    expect(goodsRowView(def('potion_hp'), 99, 1000, 0).qty).toBe(SHOP_MAX_BUY);
    expect(goodsRowView(def('potion_hp'), 0, 1000, 0).qty).toBe(1);
  });

  it('도토리가 모자라면 살 수 있는 만큼까지만, 하나도 못 사면 "poor"', () => {
    const some = goodsRowView(def('rice_ball'), 5, 60, 0);
    expect(some).toMatchObject({ maxQty: 2, qty: 2, total: 50, reason: null });
    expect(goodsRowView(def('rice_ball'), 1, 24, 0)).toMatchObject({ maxQty: 0, reason: 'poor', qty: 1 });
  });

  it('숫돌은 하루 3개: 남은 개수 안내, 다 사면 "soldOut"', () => {
    expect(goodsRowView(def('whetstone'), 5, 1000, 0)).toMatchObject({ remaining: 3, maxQty: 3, qty: 3, limitText: '오늘 3개 더 살 수 있어요' });
    expect(goodsRowView(def('whetstone'), 1, 1000, 2)).toMatchObject({ remaining: 1, maxQty: 1, limitText: '오늘 1개 더 살 수 있어요' });
    expect(goodsRowView(def('whetstone'), 1, 1000, 3)).toMatchObject({ remaining: 0, maxQty: 0, reason: 'soldOut', limitText: '오늘은 다 샀어요' });
    // 도토리가 있어도 한도가 우선
    expect(goodsRowView(def('whetstone'), 1, 5, 3).reason).toBe('soldOut');
  });
});
