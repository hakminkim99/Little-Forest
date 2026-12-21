/**
 * 업데이트 8-3B DB 작업: 몬스터를 잡았을 때 보상 받기.
 * supabase/migrations/20261224000000_adventure_combat.sql 의 lf_monster_reward 호출 (service_role 전용).
 * 보상 지급 + 퀘스트 사건('hunt') 기록이 한 트랜잭션이고, 같은 사건 id 가 다시 와도 한 번만 들어간다.
 * userId 는 게임 서버가 인증한 사용자 id 만 넣는다. 사건 id 와 보상 내용도 게임 서버가 정한다.
 * 업데이트 23-C: 동굴 보상이 커서 한도만 넓힌 새 함수(lf_monster_reward2 · lf_boss_reward2, 20270113000000_crystal_cave.sql)를 부른다.
 *   같은 표·같은 규칙이라 예전 함수와 결과가 같다 (예전 함수는 예전 서버 코드를 위해 그대로 남아 있다).
 */
import { randomUUID } from 'node:crypto';
import type { MonsterKind, PlayerProgress, QuestState, Reward } from '@little-forest/shared';
import type { Db } from './db';

export type MonsterRewardResult =
  /** duplicate: 같은 사건 id 가 이미 처리돼 있었다 — 이번에는 아무것도 바뀌지 않았다 */
  | { ok: true; newEntries: string[]; progress: PlayerProgress; duplicate?: boolean; quest?: QuestState }
  /** not_member: 마을 구성원 아님 / bad_request: 잘못된 보상 값 */
  | { ok: false; code: string };

/** 업데이트 17: 보스 보상 결과. already: 이 사람은 오늘 이미 보스 보상을 받았다 (아무것도 바뀌지 않음) */
export type BossRewardResult =
  | { ok: true; newEntries: string[]; progress: PlayerProgress; already?: boolean; quest?: QuestState; title?: string }
  | { ok: false; code: string };

export function monsterRepo(db: Db) {
  return {
    grantReward: (userId: string, villageId: string, kind: MonsterKind, reward: Reward, eventId: string = randomUUID()) =>
      db.rpc<MonsterRewardResult>('lf_monster_reward2', {
        p_user: userId,
        p_village: villageId,
        p_event: eventId,
        p_kind: kind,
        p_reward: { items: reward.items, currency: 0 },
      }),
    /**
     * 업데이트 17: 보스 보상 (lf_boss_reward, 20261230000000_forest_boss.sql). 한 사람당 하루(p_day, KST 날짜) 한 번.
     * 같은 트랜잭션에서 "이 마을 보스는 오늘 잡힘"도 기록한다 (서버가 다시 켜져도 같은 날 다시 나오지 않게).
     */
    grantBossReward: (
      userId: string,
      villageId: string,
      day: string,
      kind: MonsterKind,
      reward: Reward,
      together: boolean,
      eventId: string = randomUUID(),
      title: string | null = null,
    ) =>
      db.rpc<BossRewardResult>('lf_boss_reward2', {
        p_user: userId,
        p_village: villageId,
        p_day: day,
        p_event: eventId,
        p_kind: kind,
        p_reward: { items: reward.items, currency: reward.currency },
        p_together: together,
        p_title: title,
      }),
    /** 업데이트 17: 이 마을의 보스가 그날(KST 날짜) 이미 잡혔는지 (서버가 켜질 때 한 번) */
    bossDefeated: (villageId: string, day: string, kind: MonsterKind) =>
      db.rpc<boolean>('lf_boss_defeated', { p_village: villageId, p_day: day, p_kind: kind }),
  };
}

export type MonsterRepo = ReturnType<typeof monsterRepo>;
