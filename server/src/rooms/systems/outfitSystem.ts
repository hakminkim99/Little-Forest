/**
 * 업데이트 22-A: 옷·모자 — 서버 권한.
 *
 * - 사기(OUTFIT_BUY)·입기(OUTFIT_WEAR)는 의도만 읽는다. 가격·잔액·가진 옷·칸은 DB 가 가격표로 확인한다.
 * - 사기는 포근이 곁에서만 (상점과 같은 규칙). 입기는 어디서나.
 * - 입은 옷은 PlayerState.hat/top/acc (서버만 바꾼다) → 같은 사람의 모든 캐릭터에, 모두의 화면에 보인다.
 *   숨바꼭질에서 숨은 사람은 PlayerState 가 통째로 다른 사람 view 에 없으므로 옷도 새지 않는다.
 * - 내 상태(입은 옷·가진 옷)는 OUTFIT_STATE 로 나에게만 (입장·사기·입기 때, 그 사람의 모든 창).
 * - 업데이트 23-A: 바지 칸(bottom). 예전 화면이 bottom 없이 보내면 지금 바지를 그대로 둔다.
 *   판매 기간이 있는 옷(산타)은 서버 시각(한국 날짜)으로 먼저 거르고, DB 도 다시 확인한다. 클라가 보낸 날짜는 없다.
 */
import type { Client } from '@colyseus/core';
import {
  EVENT,
  OUTFIT_SLOTS,
  SHOP_KEEPER_ID,
  SHOP_RANGE,
  SHOP_KEEPER_INSIDE,
  SHOP_SPACE,
  getOutfit,
  hasBatchim,
  isOnSale,
  isOutfitId,
  isValidOutfit,
  villageOnlyReason,
  type OutfitBuyMessage,
  type OutfitResultEvent,
  type OutfitState,
  type OutfitStateEvent,
  type OutfitWearMessage,
  type PlayerProgress,
} from '@little-forest/shared';
import type { OutfitRepo } from '../../db/outfitRepo';
import type { PlayerState } from '../schema/VillageState';

export interface OutfitHost {
  villageId: string;
  repo: OutfitRepo;
  villagerPosition: (id: string) => { x: number; z: number } | null | undefined;
  sendProgress: (userId: string, progress: PlayerProgress) => void;
  sendToUser: (userId: string, type: string, payload: unknown) => void;
  /** 이 사용자의 캐릭터(들)에 옷을 입힌다 */
  showOutfit: (userId: string, outfit: OutfitState) => void;
  /** 서버 시각 (테스트에서 바꾼다). 없으면 Date.now */
  now?: () => number;
}

export const OUTFIT_ERRORS: Record<string, string> = {
  not_for_sale: '포근이 가게에 없는 옷이에요.',
  not_on_sale: '🎄 크리스마스 기간에만 살 수 있어요.',
  free: '처음부터 가진 옷이에요. 옷 입기에서 바로 입어 보세요!',
  already_owned: '이미 가진 옷이에요.',
  not_enough_currency: '도토리가 모자라요.',
  not_owned: '아직 가지지 않은 옷이에요.',
  wrong_slot: '그 칸에는 입을 수 없는 옷이에요.',
  no_progress: '캐릭터 정보를 불러오지 못했어요.',
  no_profile: '캐릭터 정보를 불러오지 못했어요.',
  request_conflict: '앞의 요청과 겹쳤어요. 다시 해 주세요.',
  bad_request: '요청이 올바르지 않아요.',
};

export class OutfitSystem {
  private pending = new Set<string>();

  constructor(private host: OutfitHost) {}

  /** 입장할 때: 내 상태를 나에게 (옷은 onJoin 이 PlayerState 를 만들 때 이미 입혔다) */
  sendState(userId: string, state: OutfitStateEvent): void {
    this.host.sendToUser(userId, EVENT.OUTFIT_STATE, state satisfies OutfitStateEvent);
  }

  /** 포근이 곁이 아니면 이유 */
  private shopBlocked(player: PlayerState): string | null {
    // 업데이트 25-C: 상점 안에서만 (포근이가 계산대 뒤에 있다)
    if (player.space !== SHOP_SPACE) return player.space ? villageOnlyReason(player.space, '옷을 살 수') : SHOP_KEEPER_INSIDE;
    if (player.furnitureAction) return '앉거나 누운 채로는 옷을 살 수 없어요.';
    if (player.action === 'fishing' || player.action === 'fishBite') return '낚시를 마친 뒤에 옷을 사 주세요.';
    const keeper = this.host.villagerPosition(SHOP_KEEPER_ID);
    if (!keeper) return '포근이를 찾을 수 없어요.';
    if (Math.hypot(player.x - keeper.x, player.z - keeper.z) > SHOP_RANGE) return '포근이에게 조금 더 가까이 가 주세요.';
    return null;
  }

  async buy(client: Client, player: PlayerState, msg: OutfitBuyMessage): Promise<void> {
    const fail = (code: string, message: string) =>
      client.send(EVENT.OUTFIT_RESULT, { ok: false, action: 'buy', code, message } satisfies OutfitResultEvent);
    if (!isOutfitId(msg.outfitId)) return fail('not_for_sale', OUTFIT_ERRORS.not_for_sale);
    if (!isOnSale(getOutfit(msg.outfitId)!, (this.host.now ?? Date.now)())) return fail('not_on_sale', OUTFIT_ERRORS.not_on_sale);
    const why = this.shopBlocked(player);
    if (why) return fail('too_far', why);
    const userId = player.userId;
    if (this.pending.has(userId)) return fail('busy', '앞의 요청을 처리하는 중이에요.');
    this.pending.add(userId);
    let r;
    try {
      r = await this.host.repo.buy(userId, msg.requestId, msg.outfitId);
    } catch (e) {
      console.error(`[village ${this.host.villageId}] 옷 사기 저장 실패:`, e);
      return fail('save_failed', '저장하지 못했어요. 잠시 후 다시 해 주세요.');
    } finally {
      this.pending.delete(userId);
    }
    if (!r.ok) return fail(r.code, OUTFIT_ERRORS[r.code] ?? '사지 못했어요.');
    this.host.sendProgress(userId, r.progress);
    this.sendState(userId, r.state);
    const def = getOutfit(r.outfitId);
    const name = def ? `${def.emoji} ${def.name}` : r.outfitId;
    client.send(EVENT.OUTFIT_RESULT, {
      ok: true,
      action: 'buy',
      outfitId: r.outfitId,
      message: r.duplicate ? '이미 산 옷이에요.' : `${name}${objectJosa(def?.name ?? r.outfitId)} 도토리 ${r.price}개에 샀어요. 옷 입기에서 입어 보세요!`,
    } satisfies OutfitResultEvent);
  }

  async wear(client: Client, player: PlayerState, msg: OutfitWearMessage): Promise<void> {
    const fail = (code: string, message: string) =>
      client.send(EVENT.OUTFIT_RESULT, { ok: false, action: 'wear', code, message } satisfies OutfitResultEvent);
    // bottom 이 없으면(예전 화면) 지금 입은 바지 그대로
    const outfit: OutfitState = { hat: msg.hat, top: msg.top, acc: msg.acc, bottom: typeof msg.bottom === 'string' ? msg.bottom : player.bottom };
    for (const slot of OUTFIT_SLOTS) {
      if (outfit[slot] !== '' && !isValidOutfit(slot, outfit[slot])) return fail('wrong_slot', OUTFIT_ERRORS.wrong_slot);
    }
    const userId = player.userId;
    if (this.pending.has(userId)) return fail('busy', '앞의 요청을 처리하는 중이에요.');
    this.pending.add(userId);
    let r;
    try {
      r = await this.host.repo.wear(userId, outfit);
    } catch (e) {
      console.error(`[village ${this.host.villageId}] 옷 입기 저장 실패:`, e);
      return fail('save_failed', '저장하지 못했어요. 잠시 후 다시 해 주세요.');
    } finally {
      this.pending.delete(userId);
    }
    if (!r.ok) return fail(r.code, OUTFIT_ERRORS[r.code] ?? '입지 못했어요.');
    this.host.showOutfit(userId, r.state.outfit);
    this.sendState(userId, r.state);
    const none = OUTFIT_SLOTS.every((slot) => !r.state.outfit[slot]);
    client.send(EVENT.OUTFIT_RESULT, { ok: true, action: 'wear', message: none ? '옷을 모두 벗었어요.' : '옷을 갈아입었어요! 👕' } satisfies OutfitResultEvent);
  }
}

function objectJosa(word: string): string {
  return hasBatchim(word) ? '을' : '를';
}
