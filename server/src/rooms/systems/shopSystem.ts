/**
 * Stage 5-3: 포근이의 도토리 상점 — 서버 권한 거래.
 *
 * - 누가 거래하는지는 입장 때 인증된 사용자(player.userId)로 정한다. 메시지의 userId·가격·잔액은 읽지 않는다.
 * - 거래 전에 서버가 확인: 마을(집 밖)인지, 포근이와 가까운지(서버가 아는 위치), 앉거나 낚시 중이 아닌지,
 *   상품이 있고 거래 종류가 맞는지, 수량이 범위 안의 정수인지. 보유량·잔액·보관함 한도는 DB 가 잠근 뒤 확인한다.
 * - 같은 사용자의 거래는 한 번에 하나씩 (DB 응답을 기다리는 동안 온 거래는 거절). 같은 요청 id 는 DB 가 한 번만 처리한다.
 * - 거래가 DB 에 실제로 반영된 경우에만(중복 요청 제외) 내부 이벤트(onTradeCompleted)를 낸다 → Stage 5-4 퀘스트가 여기에 연결된다.
 *   클라이언트 메시지로는 이 이벤트를 만들 수 없다.
 */
import type { Client } from '@colyseus/core';
import {
  COIN_SHOP_GREETING,
  EVENT,
  isCoinShopItemId,
  type CoinShopBuyMessage,
  type GoodsBuyMessage,
  getAcornGoods,
  SHOP_KEEPER_ID,
  SHOP_MAX_BUY,
  SHOP_MAX_SELL,
  SHOP_RANGE,
  SHOP_KEEPER_INSIDE,
  SHOP_SPACE,
  getCollectible,
  isSellableItemId,
  isShopFurnitureKind,
  isPetKind,
  PET_SHOP_THANKS,
  PETS,
  type MyPets,
  type PetBuyMessage,
  type HomeStorageItem,
  type PlayerProgress,
  type QuestStateEvent,
  type ShopResultEvent,
  type ShopStateEvent,
  type ShopTradeMessage,
  type ShopTradeType,
  type ShopResultType,
  villageOnlyReason,
} from '@little-forest/shared';
import type { ShopRepo, ShopTradeRecord, ShopTradeResult } from '../../db/shopRepo';
import type { PlayerState } from '../schema/VillageState';

/** 실제로 DB 에 반영된 거래 (Stage 5-4 퀘스트 진행도가 이것만 센다) */
export interface ShopTradeCompleted {
  userId: string;
  villageId: string;
  /** 거래 요청 id = 이벤트 id (DB 의 shop_trades 기본 키와 같음 → 퀘스트도 이 id 로 중복을 막을 수 있다) */
  requestId: string;
  type: ShopTradeType;
  productId: string;
  quantity: number;
  unitPrice: number;
  total: number;
}

export interface ShopHost {
  villageId: string;
  repo: ShopRepo;
  /** 내 가구 보관함 읽기 (상점을 열 때 보여 줄 보유 수량). 못 읽으면 null */
  readStorage: (userId: string) => Promise<HomeStorageItem[] | null>;
  /** 주민의 지금 위치 (서버가 움직이는 값) */
  villagerPosition: (id: string) => { x: number; z: number } | null;
  sendProgress: (userId: string, progress: PlayerProgress) => void;
  /** 업데이트 8-2: 퀘스트 사건(채집·판매·낚시·소원·사냥)이 저장된 뒤 — 오늘의 부탁 상태를 다시 보낼지 정한다 */
  afterTrackedEvent?: (userId: string) => void;
  /** 업데이트 6-1A: 반려동물을 산 뒤 바뀐 내 반려동물 목록 (그 사람의 모든 창에) */
  sendPets?: (userId: string, pets: MyPets) => void;
}

const ERRORS: Record<string, string> = {
  not_enough_items: '가방에 그만큼 없어요.',
  not_enough_currency: '도토리가 모자라요.',
  storage_full: '가구 보관함이 가득 찼어요. (종류마다 999개까지)',
  currency_full: '도토리를 더 가질 수 없어요.',
  not_for_sale: '포근이가 다루지 않는 물건이에요.',
  bad_quantity: '수량을 다시 골라 주세요.',
  request_conflict: '이미 다른 거래에 쓴 요청이에요. 다시 시도해 주세요.',
  not_member: '이 마을 구성원만 거래할 수 있어요.',
  no_progress: '캐릭터 정보를 불러오지 못했어요.',
  bad_request: '거래 요청이 올바르지 않아요.',
  already_owned: '이미 함께하고 있는 친구예요.',
  not_enough_coins: '은색 동전이 조금 모자라요.',
  bag_full: '가방이 가득 찼어요. (종류마다 9999개까지)',
  daily_limit: '오늘은 이 물건을 더 살 수 없어요. 내일 또 와 주세요.',
};

export class ShopSystem {
  /** DB 응답을 기다리는 사용자 (같은 사람의 거래는 한 번에 하나) */
  private pending = new Set<string>();
  private listeners = new Set<(e: ShopTradeCompleted) => void>();

  constructor(private host: ShopHost) {}

  /** Stage 5-4 용: 실제로 반영된 거래를 받아 본다. 돌려받은 함수로 그만 받는다 */
  onTradeCompleted(listener: (e: ShopTradeCompleted) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** 상점을 열 수 있는 상태인지 (안 되면 이유) */
  private blocked(player: PlayerState): string | null {
    // 업데이트 25-C: 포근이는 상점 안에 있다 → 상점 안에서만 (마을이면 안내, 다른 공간은 예전처럼)
    if (player.space !== SHOP_SPACE) return player.space ? villageOnlyReason(player.space, '거래할 수') : SHOP_KEEPER_INSIDE;
    if (player.furnitureAction) return '앉거나 누운 채로는 거래할 수 없어요.';
    if (player.action === 'fishing' || player.action === 'fishBite') return '낚시를 마친 뒤에 거래해 주세요.';
    const keeper = this.host.villagerPosition(SHOP_KEEPER_ID);
    if (!keeper) return '포근이를 찾을 수 없어요.';
    if (Math.hypot(player.x - keeper.x, player.z - keeper.z) > SHOP_RANGE) return '포근이에게 조금 더 가까이 가 주세요.';
    return null;
  }

  async open(client: Client, player: PlayerState): Promise<void> {
    const why = this.blocked(player);
    if (why) {
      client.send(EVENT.SHOP_STATE, { ok: false, reason: why } satisfies ShopStateEvent);
      return;
    }
    const storage = await this.host.readStorage(player.userId).catch(() => null);
    // 업데이트 20-B: 오늘 산 실용품 개수 (하루 한도 표시용). 못 읽어도 상점은 열린다 (한도는 DB 가 지킨다)
    const goodsBought = await this.host.repo.goodsToday(player.userId).catch(() => undefined);
    client.send(EVENT.SHOP_STATE, { ok: true, storage, ...(goodsBought ? { goodsBought } : {}) } satisfies ShopStateEvent);
  }

  async trade(client: Client, player: PlayerState, msg: ShopTradeMessage): Promise<void> {
    const fail = (code: string, message: string) =>
      client.send(EVENT.SHOP_RESULT, { ok: false, requestId: msg.requestId, code, message } satisfies ShopResultEvent);

    const why = this.blocked(player);
    if (why) return fail('not_allowed', why);
    const max = msg.type === 'sell' ? SHOP_MAX_SELL : SHOP_MAX_BUY;
    if (!Number.isInteger(msg.quantity) || msg.quantity < 1 || msg.quantity > max) return fail('bad_quantity', ERRORS.bad_quantity);
    if (msg.type === 'sell' ? !isSellableItemId(msg.productId) : !isShopFurnitureKind(msg.productId)) {
      return fail('not_for_sale', ERRORS.not_for_sale);
    }
    const userId = player.userId;
    if (this.pending.has(userId)) return fail('busy', '앞의 거래를 처리하는 중이에요.');
    this.pending.add(userId);
    let r: ShopTradeResult;
    try {
      r =
        msg.type === 'sell'
          ? await this.host.repo.sell(userId, this.host.villageId, msg.requestId, msg.productId, msg.quantity)
          : await this.host.repo.buy(userId, this.host.villageId, msg.requestId, msg.productId, msg.quantity);
    } catch (e) {
      console.error(`[village ${this.host.villageId}] 상점 거래 저장 실패:`, e);
      return fail('save_failed', '거래를 저장하지 못했어요. 도토리와 가방은 그대로예요. 잠시 후 다시 해 주세요.');
    } finally {
      this.pending.delete(userId);
    }
    if (!r.ok) return fail(r.code, ERRORS[r.code] ?? '거래하지 못했어요.');

    const t = r.trade;
    this.host.sendProgress(userId, r.progress);
    // Stage 5-4: 이 거래로 퀘스트 진행도가 바뀌었으면 (거래와 같은 트랜잭션에서 저장됨) 나에게만
    if (r.quest) client.send(EVENT.QUEST_STATE, { state: r.quest } satisfies QuestStateEvent);
    if (msg.type === 'sell') this.host.afterTrackedEvent?.(userId);
    client.send(EVENT.SHOP_RESULT, {
      ok: true,
      requestId: t.requestId,
      type: t.type,
      productId: t.productId,
      quantity: t.quantity,
      unitPrice: t.unitPrice,
      total: t.total,
      duplicate: t.duplicate,
      message: describe(t.type, t.productId, t.quantity, t.total),
      ...(r.storage ? { storage: r.storage } : {}),
    } satisfies ShopResultEvent);
    this.emit(userId, t);
  }

  /**
   * 업데이트 6-1A: 반려동물 사기. 가구 구매와 같은 확인(마을·포근이 곁·앉기/낚시 아님·한 번에 하나)을 거친 뒤
   * DB(lf_shop_buy_pet)가 도토리·보유 여부를 잠그고 확인한다. 결과는 SHOP_RESULT (type 'pet').
   * 퀘스트 진행도는 오르지 않고, onTradeCompleted 이벤트도 내지 않는다 (가구 구매 퀘스트와 섞이지 않게).
   */
  async buyPet(client: Client, player: PlayerState, msg: PetBuyMessage): Promise<void> {
    const fail = (code: string, message: string) =>
      client.send(EVENT.SHOP_RESULT, { ok: false, requestId: msg.requestId, code, message } satisfies ShopResultEvent);
    const why = this.blocked(player);
    if (why) return fail('not_allowed', why);
    if (!isPetKind(msg.kind)) return fail('not_for_sale', ERRORS.not_for_sale);
    const userId = player.userId;
    if (this.pending.has(userId)) return fail('busy', '앞의 거래를 처리하는 중이에요.');
    this.pending.add(userId);
    let r: ShopTradeResult;
    try {
      r = await this.host.repo.buyPet(userId, this.host.villageId, msg.requestId, msg.kind);
    } catch (e) {
      console.error(`[village ${this.host.villageId}] 반려동물 구매 저장 실패:`, e);
      return fail('save_failed', '거래를 저장하지 못했어요. 도토리는 그대로예요. 잠시 후 다시 해 주세요.');
    } finally {
      this.pending.delete(userId);
    }
    if (!r.ok) return fail(r.code, ERRORS[r.code] ?? '거래하지 못했어요.');
    const t = r.trade;
    this.host.sendProgress(userId, r.progress);
    if (r.pets) this.host.sendPets?.(userId, r.pets);
    client.send(EVENT.SHOP_RESULT, {
      ok: true,
      requestId: t.requestId,
      type: 'pet',
      productId: t.productId,
      quantity: t.quantity,
      unitPrice: t.unitPrice,
      total: t.total,
      duplicate: t.duplicate,
      message: `${PETS[msg.kind].emoji} ${PETS[msg.kind].name}를 도토리 ${t.total}개에 데려왔어요. ${PET_SHOP_THANKS}`,
    } satisfies ShopResultEvent);
  }

  /**
   * 업데이트 8-4: 잡화(은색 동전) 사기. 가구 구매와 같은 확인(마을·포근이 곁·앉기/낚시 아님·한 번에 하나)을 거친 뒤
   * DB(lf_coin_shop_buy)가 동전을 잠그고 확인한다. 결과는 SHOP_RESULT (type 'coin').
   * 퀘스트 진행도는 오르지 않고 onTradeCompleted 이벤트도 내지 않는다 (가구 구매 퀘스트와 섞이지 않게).
   */
  async buyWithCoins(client: Client, player: PlayerState, msg: CoinShopBuyMessage): Promise<void> {
    const fail = (code: string, message: string) =>
      client.send(EVENT.SHOP_RESULT, { ok: false, requestId: msg.requestId, code, message } satisfies ShopResultEvent);
    const why = this.blocked(player);
    if (why) return fail('not_allowed', why);
    if (!Number.isInteger(msg.quantity) || msg.quantity < 1 || msg.quantity > SHOP_MAX_BUY) return fail('bad_quantity', ERRORS.bad_quantity);
    if (!isCoinShopItemId(msg.itemId)) return fail('not_for_sale', ERRORS.not_for_sale);
    const userId = player.userId;
    if (this.pending.has(userId)) return fail('busy', '앞의 거래를 처리하는 중이에요.');
    this.pending.add(userId);
    let r: ShopTradeResult;
    try {
      r = await this.host.repo.coinBuy(userId, this.host.villageId, msg.requestId, msg.itemId, msg.quantity);
    } catch (e) {
      console.error(`[village ${this.host.villageId}] 잡화 구매 저장 실패:`, e);
      return fail('save_failed', '거래를 저장하지 못했어요. 은색 동전은 그대로예요. 잠시 후 다시 해 주세요.');
    } finally {
      this.pending.delete(userId);
    }
    if (!r.ok) return fail(r.code, ERRORS[r.code] ?? '거래하지 못했어요.');
    const t = r.trade;
    this.host.sendProgress(userId, r.progress);
    const item = getCollectible(t.productId);
    client.send(EVENT.SHOP_RESULT, {
      ok: true,
      requestId: t.requestId,
      type: 'coin',
      productId: t.productId,
      quantity: t.quantity,
      unitPrice: t.unitPrice,
      total: t.total,
      duplicate: t.duplicate,
      message: `${item?.emoji ?? ''} ${item?.name ?? t.productId} ${t.quantity}개를 은색 동전 ${t.total}개에 샀어요. ${COIN_SHOP_GREETING}`,
    } satisfies ShopResultEvent);
  }

  /**
   * 업데이트 20-B: 도토리 실용품 사기. 가구 구매와 같은 확인(마을·포근이 곁·앉기/낚시 아님·한 번에 하나)을 거친 뒤
   * DB(lf_shop_buy_goods)가 상품표·하루 한도·도토리를 잠그고 확인한다. 결과는 SHOP_RESULT (type 'goods').
   * 가격·합계는 클라이언트가 보내도 읽지 않는다. 퀘스트 진행도는 오르지 않고 onTradeCompleted 이벤트도 내지 않는다.
   */
  async buyGoods(client: Client, player: PlayerState, msg: GoodsBuyMessage): Promise<void> {
    const fail = (code: string, message: string) =>
      client.send(EVENT.SHOP_RESULT, { ok: false, requestId: msg.requestId, code, message } satisfies ShopResultEvent);
    const why = this.blocked(player);
    if (why) return fail('not_allowed', why);
    if (!Number.isInteger(msg.quantity) || msg.quantity < 1 || msg.quantity > SHOP_MAX_BUY) return fail('bad_quantity', ERRORS.bad_quantity);
    const goods = getAcornGoods(msg.itemId);
    if (!goods) return fail('not_for_sale', ERRORS.not_for_sale);
    const userId = player.userId;
    if (this.pending.has(userId)) return fail('busy', '앞의 거래를 처리하는 중이에요.');
    this.pending.add(userId);
    let r: ShopTradeResult;
    try {
      r = await this.host.repo.buyGoods(userId, this.host.villageId, msg.requestId, goods.id, msg.quantity);
    } catch (e) {
      console.error(`[village ${this.host.villageId}] 실용품 구매 저장 실패:`, e);
      return fail('save_failed', '거래를 저장하지 못했어요. 도토리는 그대로예요. 잠시 후 다시 해 주세요.');
    } finally {
      this.pending.delete(userId);
    }
    if (!r.ok) return fail(r.code, ERRORS[r.code] ?? '거래하지 못했어요.');
    const t = r.trade;
    this.host.sendProgress(userId, r.progress);
    const item = getCollectible(goods.grant.itemId);
    const count = goods.grant.quantity * t.quantity;
    client.send(EVENT.SHOP_RESULT, {
      ok: true,
      requestId: t.requestId,
      type: 'goods',
      productId: t.productId,
      quantity: t.quantity,
      unitPrice: t.unitPrice,
      total: t.total,
      duplicate: t.duplicate,
      message: `${item?.emoji ?? ''} ${item?.name ?? t.productId} ${count}개를 도토리 ${t.total}개에 샀어요.`,
      ...(typeof t.boughtToday === 'number' ? { boughtToday: t.boughtToday } : {}),
    } satisfies ShopResultEvent);
  }

  private emit(userId: string, t: ShopTradeRecord): void {
    if (t.type === 'pet' || t.type === 'coin' || t.type === 'goods') return;
    // 실제로 반영된 거래만 (같은 요청 id 를 다시 받은 경우는 이미 한 번 낸 이벤트라 다시 내지 않는다)
    if (!t.duplicate) {
      const { requestId, productId, quantity, unitPrice, total } = t;
      const type = t.type;
      const event: ShopTradeCompleted = { userId, villageId: this.host.villageId, requestId, type, productId, quantity, unitPrice, total };
      for (const l of this.listeners) {
        try {
          l(event);
        } catch (e) {
          console.error('[shop] 거래 이벤트 처리 실패:', e);
        }
      }
    }
  }
}

function describe(type: ShopResultType, productId: string, quantity: number, total: number): string {
  if (type === 'sell') return `${getCollectible(productId)?.name ?? productId} ${quantity}개를 팔고 도토리 ${total}개를 받았어요.`;
  return `가구 ${quantity}개를 도토리 ${total}개에 샀어요. 내 집 꾸미기의 보관함에 넣어 두었어요.`;
}
