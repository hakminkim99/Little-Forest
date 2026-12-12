/**
 * 업데이트 1 DB 작업: 광장 분수에 은색 동전 던지기.
 * supabase/migrations/20261219000000_wish_fountain.sql 의 lf_throw_coin 을 감싼 lf_throw_coin_tracked 호출 (service_role 전용).
 * 업데이트 2: 실제로 동전이 줄어든 던지기는 같은 트랜잭션에서 퀘스트('wish')로도 센다 (20261221000000_more_npc_quests.sql).
 * 동전 1개 차감과 "분수의 선물" 지급이 한 트랜잭션이고, 같은 사건 id 가 다시 와도 한 번만 차감된다.
 * userId 는 게임 서버가 인증한 사용자 id 만 넣는다. 사건 id 와 선물도 게임 서버가 정한다.
 */
import { randomUUID } from 'node:crypto';
import type { PlayerProgress, QuestState, WishGift } from '@little-forest/shared';
import type { Db } from './db';

export type ThrowCoinResult =
  /** duplicate: 같은 사건 id 가 이미 처리돼 있었다 — 이번에는 아무것도 바뀌지 않았다 */
  /** quest: 이 던지기로 퀘스트 진행도가 바뀌었으면 새 상태 (업데이트 2) */
  | { ok: true; gift: { kind: WishGift['kind']; amount: number }; newEntries: string[]; progress: PlayerProgress; duplicate?: boolean; quest?: QuestState }
  /** no_coin: 은색 동전이 없음 / not_member: 마을 구성원 아님 / bad_request: 잘못된 선물 값 */
  | { ok: false; code: string };

export function wishRepo(db: Db) {
  return {
    throwCoin: (userId: string, villageId: string, gift: WishGift, eventId: string = randomUUID()) =>
      db.rpc<ThrowCoinResult>('lf_throw_coin_tracked', {
        p_user: userId,
        p_village: villageId,
        p_event: eventId,
        p_gift_kind: gift.kind,
        p_gift_acorns: gift.kind === 'acorn' ? gift.amount : 0,
      }),
  };
}

export type WishRepo = ReturnType<typeof wishRepo>;
