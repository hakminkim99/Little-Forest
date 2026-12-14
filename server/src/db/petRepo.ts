/**
 * 업데이트 6-1A DB 작업: 내 반려동물 읽기·데리고 다닐 반려동물 고르기.
 * supabase/migrations/20261222000000_pets.sql 의 lf_my_pets / lf_set_active_pet 호출 (service_role 전용).
 * 반려동물 사기는 상점 거래라 shopRepo.buyPet (lf_shop_buy_pet) 에 있다.
 * userId 는 게임 서버가 인증한 사용자 id 만 넣는다.
 */
import { parseMyPets, type MyPets, type PetKind } from '@little-forest/shared';
import type { Db } from './db';

export type SetActivePetResult = { ok: true; pets: MyPets } | { ok: false; code: string };

export function petRepo(db: Db) {
  return {
    myPets: async (userId: string): Promise<MyPets> => parseMyPets(await db.rpc<unknown>('lf_my_pets', { p_user: userId })),
    setActive: async (userId: string, kind: PetKind | null): Promise<SetActivePetResult> => {
      const r = await db.rpc<{ ok: boolean; code?: string; pets?: unknown }>('lf_set_active_pet', { p_user: userId, p_kind: kind });
      return r.ok ? { ok: true, pets: parseMyPets(r.pets) } : { ok: false, code: r.code ?? 'unknown' };
    },
  };
}

export type PetRepo = ReturnType<typeof petRepo>;
