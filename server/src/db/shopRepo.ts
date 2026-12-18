/**
 * Stage 5-3 DB 작업: 포근이의 도토리 상점 (채집물 판매 · 가구 구매).
 * supabase/migrations/20261215000000_acorn_shop.sql 의 lf_shop_* 함수 호출 (service_role 전용).
 * 업데이트 8-4: 은색 동전 잡화(lf_coin_shop_buy, 20261226000000_peach_lemon.sql).
 * Stage 5-4 부터는 20261216000000_npc_quests.sql 의 *_tracked (거래 + 퀘스트 기록을 한 트랜잭션) 를 부른다.
 * 가격은 넘기지 않는다 — DB 가 상품표(shop_products)에서 읽어 계산한다.
 * userId 는 게임 서버가 인증한 사용자 id 만 넣는다.
 */
import { parseHomeStorage, parseMyPets, type HomeStorageItem, type MyPets, type PetKind, type PlayerProgress, type QuestState, type ShopResultType } from '@little-forest/shared';
import type { Db } from './db';

export interface ShopTradeRecord {
  requestId: string;
  type: ShopResultType;
  productId: string;
  quantity: number;
  unitPrice: number;
  total: number;
  /** 같은 요청 id 가 이미 처리되어 있어 기록된 결과만 돌려받았음 (두 번째로 바뀐 것은 없음) */
  duplicate: boolean;
}

export type ShopTradeResult =
  /** quest: 이 거래로 퀘스트 진행도가 바뀌었으면 새 상태 (Stage 5-4) */
  | { ok: true; trade: ShopTradeRecord & { boughtToday?: number }; progress: PlayerProgress; storage?: HomeStorageItem[]; quest?: QuestState; pets?: MyPets; newEntries?: string[] }
  | { ok: false; code: string };

interface Raw {
  ok: boolean;
  code?: string;
  trade?: ShopTradeRecord & { boughtToday?: number };
  progress?: PlayerProgress;
  storage?: unknown;
  quest?: QuestState;
  pets?: unknown;
  newEntries?: unknown;
  goods?: unknown;
}

function parse(r: Raw): ShopTradeResult {
  if (!r.ok || !r.trade || !r.progress) return { ok: false, code: r.code ?? 'unknown' };
  return {
    ok: true,
    trade: r.trade,
    progress: r.progress,
    ...(r.storage !== undefined ? { storage: parseHomeStorage(r.storage) } : {}),
    ...(r.quest ? { quest: r.quest } : {}),
    ...(r.pets !== undefined ? { pets: parseMyPets(r.pets) } : {}),
    ...(Array.isArray(r.newEntries) ? { newEntries: r.newEntries.filter((e): e is string => typeof e === 'string') } : {}),
  };
}

export function shopRepo(db: Db) {
  return {
    sell: async (userId: string, villageId: string, requestId: string, itemId: string, quantity: number): Promise<ShopTradeResult> =>
      parse(
        await db.rpc<Raw>('lf_shop_sell_tracked', { p_user: userId, p_village: villageId, p_request: requestId, p_item: itemId, p_quantity: quantity }),
      ),
    buy: async (userId: string, villageId: string, requestId: string, kind: string, quantity: number): Promise<ShopTradeResult> =>
      parse(
        await db.rpc<Raw>('lf_shop_buy_tracked', { p_user: userId, p_village: villageId, p_request: requestId, p_kind: kind, p_quantity: quantity }),
      ),
    /**
     * 업데이트 6-1A: 반려동물 사기 (lf_shop_buy_pet, 20261222000000_pets.sql). 한 마리씩, 같은 종류는 한 번만.
     * 퀘스트 기록은 하지 않는다 (가구 구매 퀘스트와 섞이지 않게).
     */
    buyPet: async (userId: string, villageId: string, requestId: string, kind: PetKind): Promise<ShopTradeResult> =>
      parse(await db.rpc<Raw>('lf_shop_buy_pet', { p_user: userId, p_village: villageId, p_request: requestId, p_kind: kind })),
    /**
     * 업데이트 8-4: 포근이 잡화점 — 은색 동전으로 복숭아·레몬·씨앗 사기 (lf_coin_shop_buy). 가격은 DB 의 coin_shop_products.
     * 퀘스트 기록은 하지 않는다 (가구 구매 퀘스트와 섞이지 않게).
     */
    coinBuy: async (userId: string, villageId: string, requestId: string, itemId: string, quantity: number): Promise<ShopTradeResult> =>
      parse(await db.rpc<Raw>('lf_coin_shop_buy', { p_user: userId, p_village: villageId, p_request: requestId, p_item: itemId, p_quantity: quantity })),
    /**
     * 업데이트 20-B: 도토리 실용품 사기 (lf_shop_buy_goods, 20270104000000_acorn_goods.sql). 가격·하루 한도는 DB 의 acorn_goods.
     * 퀘스트 기록은 하지 않는다 (가구 구매 퀘스트와 섞이지 않게).
     */
    buyGoods: async (userId: string, villageId: string, requestId: string, itemId: string, quantity: number): Promise<ShopTradeResult> =>
      parse(await db.rpc<Raw>('lf_shop_buy_goods', { p_user: userId, p_village: villageId, p_request: requestId, p_item: itemId, p_quantity: quantity })),
    /** 오늘 산 실용품 개수 {상품 id: 개수} (하루 한도가 있는 상품만). 못 읽으면 빈 객체 */
    goodsToday: async (userId: string): Promise<Record<string, number>> => {
      const r = await db.rpc<Record<string, unknown>>('lf_goods_today', { p_user: userId });
      const out: Record<string, number> = {};
      for (const [k, v] of Object.entries(r ?? {})) if (typeof v === 'number' && Number.isInteger(v) && v >= 0) out[k] = v;
      return out;
    },
  };
}

export type ShopRepo = ReturnType<typeof shopRepo>;
