/**
 * 업데이트 6-1A DB 작업: 내 반려동물 읽기·데리고 다닐 반려동물 고르기.
 * supabase/migrations/20261222000000_pets.sql 의 lf_my_pets / lf_set_active_pet 호출 (service_role 전용).
 * 반려동물 사기는 상점 거래라 shopRepo.buyPet (lf_shop_buy_pet) 에 있다.
 * userId 는 게임 서버가 인증한 사용자 id 만 넣는다.
 */
import { parseMyPets, type MyPets, type PetKind, type PlayerProgress, type TreasureReward } from '@little-forest/shared';
import type { Db } from './db';

export type SetActivePetResult = { ok: true; pets: MyPets } | { ok: false; code: string };

/** 업데이트 19-A: 간식 주기. duplicate = 같은 요청 id 가 이미 처리돼 있었다 (이번에는 간식이 줄지 않았다) */
export type FeedPetResult =
  | { ok: true; itemId: string; gain: number; pets: MyPets; progress: PlayerProgress; duplicate?: boolean }
  | { ok: false; code: string };
/** 쓰다듬기·공놀이 친밀도. gain 0 = 오늘 한도가 찼다 (오류가 아님) */
export type TouchPetResult = { ok: true; gain: number; affinity: number; used: number } | { ok: false; code: string };
/** 업데이트 19-B: 보물 줍기. fresh = 도감에 처음 오른 아이템. duplicate = 같은 요청 id 가 이미 처리돼 있었다 */
export type TreasurePetResult =
  | { ok: true; reward: TreasureReward; fresh: string[]; gain: number; pets: MyPets; progress: PlayerProgress; duplicate?: boolean }
  | { ok: false; code: string };
export type RenamePetResult = { ok: true; pets: MyPets } | { ok: false; code: string };

export function petRepo(db: Db) {
  return {
    myPets: async (userId: string): Promise<MyPets> => parseMyPets(await db.rpc<unknown>('lf_my_pets', { p_user: userId })),
    setActive: async (userId: string, kind: PetKind | null): Promise<SetActivePetResult> => {
      const r = await db.rpc<{ ok: boolean; code?: string; pets?: unknown }>('lf_set_active_pet', { p_user: userId, p_kind: kind });
      return r.ok ? { ok: true, pets: parseMyPets(r.pets) } : { ok: false, code: r.code ?? 'unknown' };
    },
    /** 업데이트 19-A: lf_pet_feed — 가방 1개 차감 + 친밀도 + 오늘 기록 (한 트랜잭션, 같은 요청 id 는 한 번만) */
    feed: async (userId: string, requestId: string, kind: PetKind, itemId: string, gain: number, cap: number): Promise<FeedPetResult> => {
      const r = await db.rpc<{ ok: boolean; code?: string; duplicate?: boolean; itemId?: string; gain?: number; pets?: unknown; progress?: PlayerProgress }>(
        'lf_pet_feed',
        { p_user: userId, p_request: requestId, p_pet: kind, p_item: itemId, p_gain: gain, p_cap: cap },
      );
      if (!r.ok || !r.itemId || !r.progress) return { ok: false, code: r.code ?? 'unknown' };
      return { ok: true, itemId: r.itemId, gain: r.gain ?? 0, pets: parseMyPets(r.pets), progress: r.progress, ...(r.duplicate ? { duplicate: true } : {}) };
    },
    /** 업데이트 19-A: lf_pet_touch — 쓰다듬기(touch)·공놀이(play) 친밀도, 하루 한도(cap)까지만 */
    touch: async (userId: string, kind: PetKind, how: 'touch' | 'play', gain: number, cap: number): Promise<TouchPetResult> => {
      const r = await db.rpc<{ ok: boolean; code?: string; gain?: number; affinity?: number; used?: number }>('lf_pet_touch', {
        p_user: userId,
        p_pet: kind,
        p_kind: how,
        p_gain: gain,
        p_cap: cap,
      });
      return r.ok ? { ok: true, gain: r.gain ?? 0, affinity: r.affinity ?? 0, used: r.used ?? 0 } : { ok: false, code: r.code ?? 'unknown' };
    },
    /** 업데이트 19-B: lf_pet_treasure — 보상 지급 + 친밀도 + 오늘 줍기 기록 (한 트랜잭션, 같은 요청 id 는 한 번만). 보상은 게임 서버가 뽑아서 넘긴다 */
    treasure: async (userId: string, requestId: string, kind: PetKind, reward: TreasureReward, cap: number, gain: number): Promise<TreasurePetResult> => {
      const r = await db.rpc<{ ok: boolean; code?: string; duplicate?: boolean; reward?: TreasureReward; fresh?: string[]; gain?: number; pets?: unknown; progress?: PlayerProgress }>(
        'lf_pet_treasure',
        { p_user: userId, p_request: requestId, p_pet: kind, p_reward: reward, p_cap: cap, p_gain: gain },
      );
      if (!r.ok || !r.progress) return { ok: false, code: r.code ?? 'unknown' };
      return {
        ok: true,
        reward: r.reward && Array.isArray(r.reward.items) ? { items: r.reward.items, currency: r.reward.currency ?? 0 } : reward,
        fresh: Array.isArray(r.fresh) ? r.fresh : [],
        gain: r.gain ?? 0,
        pets: parseMyPets(r.pets),
        progress: r.progress,
        ...(r.duplicate ? { duplicate: true } : {}),
      };
    },
    /** 업데이트 19-A: lf_pet_rename — name null 이면 이름 지우기. 글자 규칙은 서버(validatePetName)가 먼저 검사한다 */
    rename: async (userId: string, kind: PetKind, name: string | null): Promise<RenamePetResult> => {
      const r = await db.rpc<{ ok: boolean; code?: string; pets?: unknown }>('lf_pet_rename', { p_user: userId, p_pet: kind, p_name: name });
      return r.ok ? { ok: true, pets: parseMyPets(r.pets) } : { ok: false, code: r.code ?? 'unknown' };
    },
  };
}

export type PetRepo = ReturnType<typeof petRepo>;
