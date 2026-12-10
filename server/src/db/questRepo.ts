/**
 * Stage 5-4 DB 작업: 주민 연속 퀘스트 (개인별 진행).
 * supabase/migrations/20261216000000_npc_quests.sql 의 lf_quest_* 함수 호출 (service_role 전용).
 * 어떤 퀘스트인지·순서·보상·진행도는 DB 가 정한다. 서버가 넘기는 것은 인증된 사용자 id·마을·말을 건 주민 id 뿐.
 * 진행도 기록은 채집·상점 함수(*_tracked) 안에서 같은 트랜잭션으로 일어난다 (여기서 따로 올리지 않는다).
 */
import type { PlayerProgress, QuestId, QuestState } from '@little-forest/shared';
import type { Db } from './db';

export type QuestStartResult = { ok: true; questId: QuestId; state: QuestState } | { ok: false; code: string };
export type QuestClaimResult =
  | { ok: true; questId: QuestId; reward: number; progress: PlayerProgress; state: QuestState }
  | { ok: false; code: string };

export function questRepo(db: Db) {
  return {
    getState: async (userId: string): Promise<QuestState> =>
      (await db.rpc<{ ok: true; state: QuestState }>('lf_quest_get_state', { p_user: userId })).state,
    start: (userId: string, villageId: string, villagerId: string) =>
      db.rpc<QuestStartResult>('lf_quest_start', { p_user: userId, p_village: villageId, p_giver: villagerId }),
    claim: (userId: string, villageId: string, villagerId: string) =>
      db.rpc<QuestClaimResult>('lf_quest_claim', { p_user: userId, p_village: villageId, p_giver: villagerId }),
  };
}

export type QuestRepo = ReturnType<typeof questRepo>;
