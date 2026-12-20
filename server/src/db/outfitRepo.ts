/**
 * 업데이트 22-A DB 작업: 옷 사기·입기.
 * supabase/migrations/20270109000000_outfits.sql 의 lf_outfit_buy, 20270112000000_outfits_bottom_holiday.sql 의 lf_outfit_wear4 호출 (service_role 전용).
 * 업데이트 23-A: 입기는 바지 칸까지 4칸 (lf_outfit_wear4). 판매 기간 밖 사기는 not_on_sale.
 * 가격·가진 옷·칸이 맞는지는 DB 가 가격표(outfit_prices)로 확인한다. userId 는 게임 서버가 인증한 사용자 id 만 넣는다.
 */
import { sanitizeOutfit, sanitizeOwnedOutfits, type OutfitState, type OutfitStateEvent, type PlayerProgress } from '@little-forest/shared';
import type { Db } from './db';

interface RawOutfitJson {
  outfit?: unknown;
  owned?: unknown;
}

export function parseOutfitState(raw: RawOutfitJson | null | undefined): OutfitStateEvent {
  return { outfit: sanitizeOutfit(raw?.outfit), owned: sanitizeOwnedOutfits(raw?.owned) };
}

export type OutfitBuyResult =
  | { ok: true; outfitId: string; price: number; duplicate?: boolean; progress: PlayerProgress; state: OutfitStateEvent }
  | { ok: false; code: string };

export type OutfitWearResult = { ok: true; state: OutfitStateEvent } | { ok: false; code: string };

interface RawBuy {
  ok: boolean;
  code?: string;
  duplicate?: boolean;
  outfitId?: string;
  price?: number;
  progress?: PlayerProgress;
  outfit?: RawOutfitJson;
}

export function outfitRepo(db: Db) {
  return {
    buy: async (userId: string, requestId: string, outfitId: string): Promise<OutfitBuyResult> => {
      const r = await db.rpc<RawBuy>('lf_outfit_buy', { p_user: userId, p_request: requestId, p_outfit: outfitId });
      if (!r.ok || !r.outfitId || !r.progress) return { ok: false, code: r.code ?? 'unknown' };
      return {
        ok: true,
        outfitId: r.outfitId,
        price: Number(r.price ?? 0),
        progress: r.progress,
        state: parseOutfitState(r.outfit),
        ...(r.duplicate ? { duplicate: true } : {}),
      };
    },
    wear: async (userId: string, outfit: OutfitState): Promise<OutfitWearResult> => {
      const r = await db.rpc<{ ok: boolean; code?: string; outfit?: RawOutfitJson }>('lf_outfit_wear4', {
        p_user: userId,
        p_hat: outfit.hat || null,
        p_top: outfit.top || null,
        p_acc: outfit.acc || null,
        p_bottom: outfit.bottom || null,
      });
      if (!r.ok) return { ok: false, code: r.code ?? 'unknown' };
      return { ok: true, state: parseOutfitState(r.outfit) };
    },
  };
}

export type OutfitRepo = ReturnType<typeof outfitRepo>;
