/**
 * 업데이트 20-C DB 작업: 숨바꼭질 보상.
 * supabase/migrations/20270105000000_hide_and_seek.sql 의 lf_hide_seek_reward 호출 (service_role 전용).
 * 판의 진행은 서버 메모리에서만 하고, DB 는 판이 끝난 뒤 보상을 줄 때 한 번만 부른다.
 * 하루 한도·같은 요청 한 번만·처음 한 판 칭호는 DB 가 맡는다. 보상 금액은 게임 서버(shared 의 hideRewardFor)가 정한다.
 * userId 는 게임 서버가 인증한 사용자 id 만 넣는다.
 */
import type { PlayerProgress } from '@little-forest/shared';
import type { Db } from './db';

export type HideSeekRewardResult =
  /** duplicate: 같은 요청 id 가 이미 처리돼 있었다 — 이번에는 아무것도 줄지 않았다 */
  | { ok: true; acorns: number; first: boolean; progress: PlayerProgress; duplicate?: boolean }
  /** code 'full' = 오늘 보상 한도를 채웠다 (아무것도 바뀌지 않음) */
  | { ok: false; code: string };

interface Raw {
  ok: boolean;
  code?: string;
  duplicate?: boolean;
  acorns?: number;
  first?: boolean;
  progress?: PlayerProgress;
}

export function hideSeekRepo(db: Db) {
  return {
    reward: async (userId: string, requestId: string, acorns: number, cap: number): Promise<HideSeekRewardResult> => {
      const r = await db.rpc<Raw>('lf_hide_seek_reward', { p_user: userId, p_request: requestId, p_acorns: acorns, p_cap: cap });
      if (!r.ok || !r.progress) return { ok: false, code: r.code ?? 'unknown' };
      return { ok: true, acorns: r.acorns ?? 0, first: !!r.first, progress: r.progress, ...(r.duplicate ? { duplicate: true } : {}) };
    },
  };
}

export type HideSeekRepo = ReturnType<typeof hideSeekRepo>;
