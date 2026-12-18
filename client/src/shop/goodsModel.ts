/**
 * 업데이트 20-B: 포근이 "🌰 실용품" 탭의 화면 규칙 (테스트할 수 있는 작은 함수들).
 * 가격·하루 한도는 shared(ACORN_GOODS)가 정하고, 최종 확인은 언제나 서버와 DB 가 한다. 여기서는 버튼을 잠그고 문구만 정한다.
 */
import { ACORN_GOODS, SHOP_MAX_BUY, goodsRemainingToday, type AcornGoodsCategory, type AcornGoodsDef } from '@little-forest/shared';

/** 분류별 상품 (표에 적힌 순서 그대로) */
export function goodsOfCategory(category: AcornGoodsCategory): AcornGoodsDef[] {
  return ACORN_GOODS.filter((g) => g.category === category);
}

export interface GoodsRowView {
  /** 오늘 더 살 수 있는 개수 (한도가 없으면 null) */
  remaining: number | null;
  /** 지금 고를 수 있는 최대 수량 (한 번에 SHOP_MAX_BUY 개, 하루 한도·도토리 안에서) */
  maxQty: number;
  /** 고른 수량 (1 ~ maxQty, 살 수 없으면 1) */
  qty: number;
  total: number;
  reason: null | 'soldOut' | 'poor';
  /** 하루 한도 안내 ("오늘 2개 더 살 수 있어요") — 한도가 없으면 '' */
  limitText: string;
}

export function goodsRowView(def: AcornGoodsDef, wanted: number, currency: number, boughtToday: number): GoodsRowView {
  const remaining = goodsRemainingToday(def.id, boughtToday);
  const byLimit = remaining === null ? SHOP_MAX_BUY : Math.min(SHOP_MAX_BUY, remaining);
  const byMoney = Math.floor(Math.max(0, currency) / def.price);
  const maxQty = Math.max(0, Math.min(byLimit, byMoney));
  const qty = Math.min(Math.max(Math.trunc(wanted) || 1, 1), Math.max(maxQty, 1));
  const reason = remaining === 0 ? 'soldOut' : byMoney < 1 ? 'poor' : null;
  const limitText = remaining === null ? '' : remaining === 0 ? '오늘은 다 샀어요' : `오늘 ${remaining}개 더 살 수 있어요`;
  return { remaining, maxQty, qty, total: def.price * qty, reason, limitText };
}
