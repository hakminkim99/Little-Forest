/**
 * 업데이트 21-C DB 작업: 방문 놀이(가위바위보·주사위) 보상.
 * supabase/migrations/20270108000000_visit_games.sql 의 lf_visit_game_reward 호출 (service_role 전용).
 * 판의 진행은 서버 메모리에서만 하고, DB 는 판이 끝까지 진행된 뒤 보상을 줄 때 한 번만 부른다.
 * 하루 한도·같은 요청 한 번만은 DB 가 맡는다. 보상 금액·한도는 게임 서버(shared)가 정한다.
 * userId 는 게임 서버가 인증한 사용자 id 만 넣는다.
 */
import type { PlayerProgress } from '@little-forest/shared';
import type { Db } from './db';

export type VisitGameRewardResult =
  /** duplicate: 같은 요청 id 가 이미 처리돼 있었다 — 이번에는 아무것도 줄지 않았다 */
  | { ok: true; acorns: number; progress: PlayerProgress; duplicate?: boolean }
  /** code 'full' = 오늘 보상 한도를 채웠다 (아무것도 바뀌지 않음) */
  | { ok: false; code: string };

interface Raw {
  ok: boolean;
  code?: string;
  duplicate?: boolean;
  acorns?: number;
  progress?: PlayerProgress;
}

export function visitGameRepo(db: Db) {
  return {
    reward: async (userId: string, requestId: string, acorns: number, cap: number): Promise<VisitGameRewardResult> => {
      const r = await db.rpc<Raw>('lf_visit_game_reward', { p_user: userId, p_request: requestId, p_acorns: acorns, p_cap: cap });
      if (!r.ok || !r.progress) return { ok: false, code: r.code ?? 'unknown' };
      return { ok: true, acorns: r.acorns ?? 0, progress: r.progress, ...(r.duplicate ? { duplicate: true } : {}) };
    },
  };
}

export type VisitGameRepo = ReturnType<typeof visitGameRepo>;
