/**
 * 업데이트 8-4 DB 작업: 복숭아·레몬 먹기.
 * supabase/migrations/20261226000000_peach_lemon.sql 의 lf_use_consumable 호출 (service_role 전용).
 * DB 는 1개 차감과 같은 요청 id 한 번만을 맡는다. 회복량·"이미 가득" 확인은 게임 서버(ConsumableSystem)가 한다.
 * userId 는 게임 서버가 인증한 사용자 id 만 넣는다.
 */
import type { PlayerProgress } from '@little-forest/shared';
import type { Db } from './db';

export type UseConsumableResult =
  /** duplicate: 같은 요청 id 가 이미 처리돼 있었다 — 이번에는 아무것도 줄지 않았다 */
  | { ok: true; itemId: string; progress: PlayerProgress; duplicate?: boolean }
  | { ok: false; code: string };

interface Raw {
  ok: boolean;
  code?: string;
  duplicate?: boolean;
  itemId?: string;
  progress?: PlayerProgress;
}

export function consumableRepo(db: Db) {
  return {
    use: async (userId: string, requestId: string, itemId: string): Promise<UseConsumableResult> => {
      const r = await db.rpc<Raw>('lf_use_consumable', { p_user: userId, p_request: requestId, p_item: itemId });
      if (!r.ok || !r.itemId || !r.progress) return { ok: false, code: r.code ?? 'unknown' };
      return { ok: true, itemId: r.itemId, progress: r.progress, ...(r.duplicate ? { duplicate: true } : {}) };
    },
  };
}

export type ConsumableRepo = ReturnType<typeof consumableRepo>;
