/**
 * 업데이트 10 DB 작업: 모닥불 부엌 요리.
 * supabase/migrations/20261229000000_cooking_collection_titles.sql 의 lf_cook 호출 (service_role 전용).
 * 재료는 DB 가 cook_ingredients 표와 잠근 가방으로 확인한다 — 여기서는 요리법 id 만 넘긴다.
 * userId 는 게임 서버가 인증한 사용자 id 만 넣는다.
 */
import type { PlayerProgress } from '@little-forest/shared';
import type { Db } from './db';

export type CookResult =
  /** duplicate: 같은 요청 id 가 이미 처리돼 있었다 — 이번에는 아무것도 바뀌지 않았다 */
  | { ok: true; recipeId: string; newEntries: string[]; progress: PlayerProgress; duplicate?: boolean }
  | { ok: false; code: string };

interface Raw {
  ok: boolean;
  code?: string;
  duplicate?: boolean;
  recipeId?: string;
  newEntries?: string[];
  progress?: PlayerProgress;
}

export function cookingRepo(db: Db) {
  return {
    cook: async (userId: string, villageId: string, requestId: string, recipeId: string): Promise<CookResult> => {
      const r = await db.rpc<Raw>('lf_cook', { p_user: userId, p_village: villageId, p_request: requestId, p_recipe: recipeId });
      if (!r.ok || !r.recipeId || !r.progress) return { ok: false, code: r.code ?? 'unknown' };
      return {
        ok: true,
        recipeId: r.recipeId,
        newEntries: Array.isArray(r.newEntries) ? r.newEntries : [],
        progress: r.progress,
        ...(r.duplicate ? { duplicate: true } : {}),
      };
    },
  };
}

export type CookingRepo = ReturnType<typeof cookingRepo>;
