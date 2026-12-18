/**
 * 업데이트 21-B DB 작업: 마을 이벤트.
 * supabase/migrations/20270107000000_village_events.sql 의 lf_event_* 호출 (service_role 전용).
 * 점수는 서버 메모리에서 쌓고, 여기서는 읽기·저장·단계 보상만 부른다.
 * 점수가 줄지 않는 것·같은 요청 한 번만·단계 순서·한정 장식 중복 처리는 DB 가 맡는다. 금액은 게임 서버(shared 의 EVENTS)가 정한다.
 * userId 는 게임 서버가 인증한 사용자 id 만 넣는다.
 */
import type { PlayerProgress } from '@little-forest/shared';
import type { Db } from './db';

export interface EventProgressRow {
  points: number;
  /** 마지막으로 점수를 올린 한국 시간 날짜 'YYYY-MM-DD' (없으면 null) */
  day: string | null;
  dayPoints: number;
  claimedStage: number;
}

export type EventRewardResult =
  /** decoration: 'given' 한정 장식을 받음 / 'dup' 이미 있어서 도토리로 대체 / null 장식 없는 단계. duplicate: 같은 요청이 이미 처리됨 */
  | { ok: true; stage: number; acorns: number; decoration: 'given' | 'dup' | null; progress: PlayerProgress; duplicate?: boolean }
  /** code: already_claimed | wrong_stage | not_enough_points | no_progress | bad_request — 아무것도 바뀌지 않음 */
  | { ok: false; code: string };

interface RewardRaw {
  ok: boolean;
  code?: string;
  duplicate?: boolean;
  stage?: number;
  acorns?: number;
  decoration?: 'given' | 'dup' | null;
  progress?: PlayerProgress;
}

export function eventRepo(db: Db) {
  return {
    /** 입장할 때 내 진행 읽기 (행이 없으면 모두 0) */
    get: (userId: string, eventId: string, period: string) =>
      db.rpc<EventProgressRow>('lf_event_progress_get', { p_user: userId, p_event: eventId, p_period: period }),

    /** 점수 저장 (DB 의 값보다 작아지지 않는다). day 는 한국 시간 날짜 'YYYY-MM-DD' */
    save: async (userId: string, eventId: string, period: string, points: number, day: string, dayPoints: number): Promise<boolean> => {
      const r = await db.rpc<{ ok: boolean }>('lf_event_progress_save', {
        p_user: userId,
        p_event: eventId,
        p_period: period,
        p_points: points,
        p_day: day,
        p_day_points: dayPoints,
      });
      return r.ok;
    },

    /** 단계 보상 받기 (한 단계씩, 요청 id 한 번만) */
    reward: async (
      userId: string,
      requestId: string,
      eventId: string,
      period: string,
      stage: number,
      points: number,
      need: number,
      acorns: number,
      decoration: string | null,
      dupAcorns: number,
    ): Promise<EventRewardResult> => {
      const r = await db.rpc<RewardRaw>('lf_event_reward', {
        p_user: userId,
        p_request: requestId,
        p_event: eventId,
        p_period: period,
        p_stage: stage,
        p_points: points,
        p_need: need,
        p_acorns: acorns,
        p_decoration: decoration,
        p_dup_acorns: dupAcorns,
      });
      if (!r.ok || !r.progress) return { ok: false, code: r.code ?? 'unknown' };
      return {
        ok: true,
        stage: r.stage ?? stage,
        acorns: r.acorns ?? acorns,
        decoration: r.decoration ?? null,
        progress: r.progress,
        ...(r.duplicate ? { duplicate: true } : {}),
      };
    },
  };
}

export type EventRepo = ReturnType<typeof eventRepo>;
