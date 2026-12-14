/**
 * 업데이트 8-3B DB 작업: 몬스터를 잡았을 때 보상 받기.
 * supabase/migrations/20261224000000_adventure_combat.sql 의 lf_monster_reward 호출 (service_role 전용).
 * 보상 지급 + 퀘스트 사건('hunt') 기록이 한 트랜잭션이고, 같은 사건 id 가 다시 와도 한 번만 들어간다.
 * userId 는 게임 서버가 인증한 사용자 id 만 넣는다. 사건 id 와 보상 내용도 게임 서버가 정한다.
 */
import { randomUUID } from 'node:crypto';
import type { MonsterKind, PlayerProgress, QuestState, Reward } from '@little-forest/shared';
import type { Db } from './db';

export type MonsterRewardResult =
  /** duplicate: 같은 사건 id 가 이미 처리돼 있었다 — 이번에는 아무것도 바뀌지 않았다 */
  | { ok: true; newEntries: string[]; progress: PlayerProgress; duplicate?: boolean; quest?: QuestState }
  /** not_member: 마을 구성원 아님 / bad_request: 잘못된 보상 값 */
  | { ok: false; code: string };

export function monsterRepo(db: Db) {
  return {
    grantReward: (userId: string, villageId: string, kind: MonsterKind, reward: Reward, eventId: string = randomUUID()) =>
      db.rpc<MonsterRewardResult>('lf_monster_reward', {
        p_user: userId,
        p_village: villageId,
        p_event: eventId,
        p_kind: kind,
        p_reward: { items: reward.items, currency: 0 },
      }),
  };
}

export type MonsterRepo = ReturnType<typeof monsterRepo>;
