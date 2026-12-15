/**
 * 업데이트 8-3C DB 작업: 뚝딱의 대장간 (칼·갑옷 만들기·업그레이드).
 * supabase/migrations/20261225000000_blacksmith.sql 의 lf_my_equipment · lf_smith_craft 호출 (service_role 전용).
 * 재료와 등급은 DB 가 smith_recipes 표와 잠근 가방으로 확인한다 — 여기서는 칸·등급만 넘긴다.
 * userId 는 게임 서버가 인증한 사용자 id 만 넣는다.
 */
import { toEquipmentTier, type Equipment, type EquipmentSlot, type EquipmentTier, type PlayerProgress } from '@little-forest/shared';
import type { Db } from './db';

export type SmithCraftResult =
  /** duplicate: 같은 요청 id 가 이미 처리돼 있었다 — 이번에는 아무것도 바뀌지 않았다 */
  | { ok: true; slot: EquipmentSlot; tier: EquipmentTier; equipment: Equipment; progress: PlayerProgress; duplicate?: boolean }
  | { ok: false; code: string };

interface RawEquipment {
  weapon?: unknown;
  armor?: unknown;
}
interface RawCraft {
  ok: boolean;
  code?: string;
  duplicate?: boolean;
  slot?: EquipmentSlot;
  tier?: number;
  equipment?: RawEquipment;
  progress?: PlayerProgress;
}

export function parseEquipment(raw: RawEquipment | null | undefined): Equipment {
  return { weapon: toEquipmentTier(raw?.weapon), armor: toEquipmentTier(raw?.armor) };
}

export function smithRepo(db: Db) {
  return {
    equipment: async (userId: string): Promise<Equipment> => parseEquipment(await db.rpc<RawEquipment>('lf_my_equipment', { p_user: userId })),
    craft: async (userId: string, villageId: string, requestId: string, slot: EquipmentSlot, toTier: number): Promise<SmithCraftResult> => {
      const r = await db.rpc<RawCraft>('lf_smith_craft', { p_user: userId, p_village: villageId, p_request: requestId, p_slot: slot, p_to_tier: toTier });
      if (!r.ok || !r.slot || !r.progress) return { ok: false, code: r.code ?? 'unknown' };
      return {
        ok: true,
        slot: r.slot,
        tier: toEquipmentTier(r.tier),
        equipment: parseEquipment(r.equipment),
        progress: r.progress,
        ...(r.duplicate ? { duplicate: true } : {}),
      };
    },
  };
}

export type SmithRepo = ReturnType<typeof smithRepo>;
