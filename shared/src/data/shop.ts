/**
 * 포근이의 도토리 상점 (Stage 5-3) — 상품·가격의 한 곳.
 *
 * 상품 수: 전체 상품 55개 = 채집물·요리·곤충 판매 상품 42개(SELL_PRICES) + 개인 집 가구 구매 상품 13개(FURNITURE_PRICES).
 * (업데이트 22-C: 곤충 10종 판매가 추가 → 42개)
 * (업데이트 22-B: 채소 4종·채소 요리 3종 판매가 추가 → 32개. 채소 씨앗 4개는 ACORN_GOODS 농사 탭)
 * (업데이트 20-B: 새 요리 3종 판매가 추가 → 25개. 도토리 실용품 9개는 ACORN_GOODS_PRICES, 따로 센다)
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
  // 업데이트 20-B: 새 요리 3종. 판매가는 재료값 합(채집물은 판매가, 사는 재료는 구매가)보다 낮다 → 사서 만들어 팔아도 도토리가 늘지 않는다.
  //   salt_mushroom: 버섯 5×2 + 소금 4 + 나뭇가지 2 = 16 → 14 / apple_bread: 사과 4×2 + 밀가루 5 + 나뭇가지 2 = 15 → 14
  //   berry_cake: 산딸기 2×3 + 밀가루 5 + 설탕 6 = 17 → 16
  salt_mushroom: 14,
  apple_bread: 14,
  berry_cake: 16,
  // 업데이트 22-B: 텃밭 채소 (판매가 = 씨앗값 + 2 → 사서 심어 파는 것만으로는 칸마다 2, 제철이면 하나 더 거둬 12~18 남는다)
  carrot: 10,
  tomato: 12,
  pumpkin: 16,
  cabbage: 12,
  // 채소 요리 (재료값보다 낮다) — carrot_stirfry: 당근 10×2 + 나뭇가지 2 = 22 → 20
  //   tomato_soup: 토마토 12×2 + 소금 4 + 나뭇가지 2 = 30 → 26 / pumpkin_porridge: 호박 16 + 설탕 6 + 나뭇가지 2 = 24 → 22
  carrot_stirfry: 20,
  tomato_soup: 26,
  pumpkin_porridge: 22,
  // 업데이트 22-C: 마을 곤충 (드물수록 비싸게). 한 마을에 동시에 최대 8마리 → 채집과 비슷한 벌이. 물고기는 예전처럼 팔지 않는다
  yellow_butterfly: 5,
  ladybug: 5,
  honeybee: 6,
  caterpillar: 5,
  cicada: 8,
  rhino_beetle: 25,
  firefly: 15,
  dragonfly: 8,
  cricket: 6,
  snow_moth: 18,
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

/**
 * 업데이트 20-B: 포근이의 도토리 실용품 — 도토리로 사는 쓸모 있는 물건 (개당 도토리).
 * 은색 동전 잡화점(복숭아·레몬)과 역할이 겹치지만 "편한 대신 조금 비싸고 조금 덜 찬다" — 은색 동전 쪽이 더 효율적이다.
 * - 사는 물건은 되팔 수 없다 (SELL_PRICES 에 없다) → 사서 되팔아 도토리가 느는 구멍이 없다.
 * - 이 표와 DB 의 public.acorn_goods (supabase/migrations/20270104000000_acorn_goods.sql)는 정확히 같아야 한다 (테스트로 확인).
 * - 클라이언트는 상품 id·수량·요청 id 만 보낸다 (GOODS_BUY). 가격·합계·한도는 서버와 DB 가 정한다.
 */
export type AcornGoodsCategory = 'monster' | 'farm' | 'cook';

export interface AcornGoodsDef {
  /** 상품 id (DB acorn_goods.item_id). 꽃씨 꾸러미처럼 가방에 들어가는 아이템과 다를 수 있다 */
  id: string;
  category: AcornGoodsCategory;
  /** 개당 도토리 */
  price: number;
  /** 하루에 살 수 있는 개수 (없으면 한도 없음 — 한 번에 SHOP_MAX_BUY 개까지만) */
  dailyMax?: number;
  /** 사면 가방에 들어오는 것 (한 개당) */
  grant: { itemId: CollectibleId; quantity: number };
}

export const ACORN_GOODS: readonly AcornGoodsDef[] = [
  { id: 'potion_hp', category: 'monster', price: 15, grant: { itemId: 'potion_hp', quantity: 1 } },
  { id: 'potion_mp', category: 'monster', price: 15, grant: { itemId: 'potion_mp', quantity: 1 } },
  { id: 'rice_ball', category: 'monster', price: 25, grant: { itemId: 'rice_ball', quantity: 1 } },
  { id: 'whetstone', category: 'monster', price: 40, dailyMax: 3, grant: { itemId: 'whetstone', quantity: 1 } },
  { id: 'fertilizer', category: 'farm', price: 12, grant: { itemId: 'fertilizer', quantity: 1 } },
  { id: 'flower_seed_pack', category: 'farm', price: 9, grant: { itemId: 'flower_seed', quantity: 3 } },
  // 업데이트 22-B: 제철 채소 씨앗 (한 개씩)
  { id: 'carrot_seed', category: 'farm', price: 8, grant: { itemId: 'carrot_seed', quantity: 1 } },
  { id: 'tomato_seed', category: 'farm', price: 10, grant: { itemId: 'tomato_seed', quantity: 1 } },
  { id: 'pumpkin_seed', category: 'farm', price: 14, grant: { itemId: 'pumpkin_seed', quantity: 1 } },
  { id: 'cabbage_seed', category: 'farm', price: 10, grant: { itemId: 'cabbage_seed', quantity: 1 } },
  { id: 'salt', category: 'cook', price: 4, grant: { itemId: 'salt', quantity: 1 } },
  { id: 'flour', category: 'cook', price: 5, grant: { itemId: 'flour', quantity: 1 } },
  { id: 'sugar', category: 'cook', price: 6, grant: { itemId: 'sugar', quantity: 1 } },
];

export const ACORN_GOODS_PRICES: Readonly<Record<string, number>> = Object.fromEntries(ACORN_GOODS.map((g) => [g.id, g.price]));
export const ACORN_GOODS_DAILY_MAX: Readonly<Record<string, number>> = Object.fromEntries(
  ACORN_GOODS.filter((g) => g.dailyMax !== undefined).map((g) => [g.id, g.dailyMax as number]),
);
export const ACORN_GOODS_IDS: readonly string[] = ACORN_GOODS.map((g) => g.id);
export const ACORN_GOODS_CATEGORIES: readonly { id: AcornGoodsCategory; label: string; emoji: string }[] = [
  { id: 'monster', label: '몬스터', emoji: '⚔️' },
  { id: 'farm', label: '농사', emoji: '🌱' },
  { id: 'cook', label: '요리', emoji: '🍳' },
];

export function getAcornGoods(id: unknown): AcornGoodsDef | undefined {
  return typeof id === 'string' ? ACORN_GOODS.find((g) => g.id === id) : undefined;
}
export function isAcornGoodsId(v: unknown): v is string {
  return getAcornGoods(v) !== undefined;
}

/** 오늘 이 상품을 더 살 수 있는 개수 (한 번에 SHOP_MAX_BUY 개 한도는 따로). 한도가 없으면 null */
export function goodsRemainingToday(id: string, boughtToday: number): number | null {
  const max = ACORN_GOODS_DAILY_MAX[id];
  return max === undefined ? null : Math.max(0, max - Math.max(0, boughtToday));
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
