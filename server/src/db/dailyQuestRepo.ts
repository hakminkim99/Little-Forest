/**
 * 업데이트 8-2 DB 작업: 오늘의 부탁 (개인별 진행).
 * supabase/migrations/20261227000000_daily_quests.sql 의 lf_daily_* 함수 호출 (service_role 전용).
 * 서버가 넘기는 것: 인증된 사용자 id·마을·날짜(한국 시간)·주민 id, 받기 때는 pickDailyBoard 로 정한 템플릿 id.
 * 진행도 기록은 사건 함수(*_tracked, lf_monster_reward …)가 부르는 lf_quest_record 안에서 같은 트랜잭션으로 일어난다.
 */
import type { DailyStatus, DailyTemplateId, PlayerProgress } from '@little-forest/shared';
import type { Db } from './db';

/** DB 에 있는 내 부탁 행 (받은 것만) */
export interface DailyRow {
  villagerId: string;
  templateId: DailyTemplateId;
  status: Exclude<DailyStatus, 'not_started'>;
  progress: Record<string, number>;
}

export type DailyStartResult = { ok: true; templateId: DailyTemplateId; board: DailyRow[] } | { ok: false; code: string };
export type DailyClaimResult =
  | {
      ok: true;
      templateId: DailyTemplateId;
      reward: { currency: number; coins: number };
      newEntries: string[];
      progress: PlayerProgress;
      board: DailyRow[];
    }
  | { ok: false; code: string; itemId?: string };

export function dailyQuestRepo(db: Db) {
  return {
    getRows: async (userId: string, day: string): Promise<DailyRow[]> =>
      (await db.rpc<{ ok: true; board: DailyRow[] }>('lf_daily_get_state', { p_user: userId, p_day: day })).board,
    start: (userId: string, villageId: string, day: string, villagerId: string, templateId: DailyTemplateId) =>
      db.rpc<DailyStartResult>('lf_daily_start', { p_user: userId, p_village: villageId, p_day: day, p_villager: villagerId, p_template: templateId }),
    claim: (userId: string, villageId: string, day: string, villagerId: string) =>
      db.rpc<DailyClaimResult>('lf_daily_claim', { p_user: userId, p_village: villageId, p_day: day, p_villager: villagerId }),
  };
}

export type DailyQuestRepo = ReturnType<typeof dailyQuestRepo>;
