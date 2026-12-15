/**
 * 포근이의 도토리 상점 (Stage 5-3) — 상품·가격의 한 곳.
 *
 * 상품 수: 전체 상품 35개 = 채집물·요리 판매 상품 22개(SELL_PRICES) + 개인 집 가구 구매 상품 13개(FURNITURE_PRICES).
 * (사과·산딸기·튤립·데이지·코스모스 판매는 20261218000000_shop_sell_fruit_flowers.sql,
 *  광석 6종 판매는 20261220000000_shop_sell_ores.sql, 요리 8종 판매는 20261229000000_cooking_collection_titles.sql 에서 추가)
 *
 * - 가격·판매 가능 여부의 최종 판단은 서버와 DB 가 한다. DB 의 상품표(public.shop_products,
 *   supabase/migrations/20261215000000_acorn_shop.sql)는 이 파일과 정확히 같아야 한다 (테스트로 확인).
 * - items.ts 의 sellable 은 화면용 표시일 뿐이다. 실제로 팔 수 있는 것은 SELL_PRICES 에 있는 것뿐.
 * - 클라이언트는 상품 id·거래 종류·수량·요청 id 만 보낸다. 가격·합계·잔액은 보내지 않는다 (보내도 쓰지 않는다).
 */
import { HOME_FURNITURE_KINDS, type HomeFurnitureKind } from '../world/homeFurniture';
import type { CollectibleId } from './items';
import { TALK_RANGE, type VillagerId } from './villagers';

/** 상점 주인 */
export const SHOP_KEEPER_ID: VillagerId = 'pogeun';
export const SHOP_NAME = '도토리 상점';

/** 포근이에게 사 주는 채집물 (개당 도토리) */
export const SELL_PRICES = {
  wildflower: 3,
  mushroom: 5,
  branch: 2,
  apple: 4,
  raspberry: 2,
  tulip: 2,
  daisy: 2,
  cosmos: 2,
  // 업데이트 3-C: 광산의 광석
  stone: 1,
  coal: 2,
  copper_ore: 3,
  iron_ore: 6,
  gold_ore: 20,
  diamond: 60,
  // 업데이트 10: 모닥불 부엌 요리 (재료를 따로 파는 것보다 조금 더 받는다)
  mushroom_saute: 22,
  grilled_fish: 18,
  fish_soup: 20,
  apple_pie: 20,
  raspberry_jam: 15,
  lemonade: 12,
  fruit_punch: 18,
  forest_bento: 40,
} as const satisfies Partial<Record<CollectibleId, number>>;
export type SellableItemId = keyof typeof SELL_PRICES;
export const SELLABLE_ITEM_IDS = Object.keys(SELL_PRICES) as SellableItemId[];

/**
 * 개인 집 가구 가격 (개당 도토리, 25~120).
 * 작은 소품 < 의자·탁자·수납 < 크고 쓸모 많은 가구(소파·옷장·침대)
 */
export const FURNITURE_PRICES: Record<HomeFurnitureKind, number> = {
  rug: 25,
  plant: 30,
  floorLamp: 35,
  nightstand: 40,
  chair: 45,
  coffeeTable: 55,
  bookshelf: 70,
  desk: 70,
  diningTable: 75,
  kitchenShelf: 85,
  wardrobe: 95,
  sofa: 100,
  bed: 120,
};

/**
 * 업데이트 8-4: 포근이 잡화점 — 은색 동전 🪙(가방 아이템 silver_coin)으로 사는 물건 (개당 동전).
 * 도토리 가격표(SELL_PRICES·FURNITURE_PRICES)와 섞지 않는다. DB 의 public.coin_shop_products
 * (supabase/migrations/20261226000000_peach_lemon.sql)와 정확히 같아야 한다 (테스트로 확인).
 */
export const COIN_SHOP_PRICES = {
  peach: 3,
  lemon: 3,
  peach_seed: 2,
  lemon_seed: 2,
} as const satisfies Partial<Record<CollectibleId, number>>;
export type CoinShopItemId = keyof typeof COIN_SHOP_PRICES;
export const COIN_SHOP_ITEM_IDS = Object.keys(COIN_SHOP_PRICES) as CoinShopItemId[];
export const COIN_SHOP_GREETING = '모험 가는구나? 복숭아랑 레몬 챙겨 가~ 🍑🍋';
export const COIN_SHOP_SHORT_MESSAGE = '은색 동전이 조금 모자라요';

export function isCoinShopItemId(v: unknown): v is CoinShopItemId {
  return typeof v === 'string' && Object.hasOwn(COIN_SHOP_PRICES, v);
}

/** 포근이와 이만큼 가까워야 상점을 열고 거래할 수 있다 (말 걸기와 같은 거리, 서버가 판단) */
export const SHOP_RANGE = TALK_RANGE + 0.6;

/** 한 번에 팔 수 있는 최대 개수 */
export const SHOP_MAX_SELL = 99;
/** 한 번에 살 수 있는 최대 개수 */
export const SHOP_MAX_BUY = 10;
/** 가구 보관함의 종류별 최대 수량 (owned_furniture 의 check 와 같다) */
export const FURNITURE_STORAGE_MAX = 999;

export type ShopTradeType = 'sell' | 'buy';

export function isSellableItemId(v: unknown): v is SellableItemId {
  return typeof v === 'string' && Object.hasOwn(SELL_PRICES, v);
}

export function isShopFurnitureKind(v: unknown): v is HomeFurnitureKind {
  return typeof v === 'string' && (HOME_FURNITURE_KINDS as readonly string[]).includes(v) && Object.hasOwn(FURNITURE_PRICES, v);
}

/** 화면에 보여 줄 예상 금액 (실제 금액은 서버가 계산해 돌려준다) */
export function shopTotal(type: ShopTradeType, productId: string, quantity: number): number | null {
  if (!Number.isInteger(quantity) || quantity < 1) return null;
  if (type === 'sell') return isSellableItemId(productId) ? SELL_PRICES[productId] * quantity : null;
  return isShopFurnitureKind(productId) ? FURNITURE_PRICES[productId] * quantity : null;
}
