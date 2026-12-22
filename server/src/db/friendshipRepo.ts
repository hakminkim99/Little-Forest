/**
 * 업데이트 26-B DB 작업: 주민 친밀도.
 * supabase/migrations/20270118000000_villager_friendship_points.sql 의 lf_villager_friend_* 호출 (service_role 전용).
 * 점수·하루 한도·차감·보상 한 번은 모두 DB 가 정한다. userId 는 게임 서버가 인증한 사용자 id 만 넣는다.
 */
import { isCollectibleId, isVillagerId, type PlayerProgress, type Reward, type VillagerFriend, type VillagerId } from '@little-forest/shared';
import type { Db } from './db';

export type FriendTalkResult = { ok: true; gain: number; friend: VillagerFriend } | { ok: false; code: string };
/** duplicate = 같은 요청 id 가 이미 처리돼 있었다 (이번에는 가방이 줄지 않았다) */
export type FriendGiftResult =
  | { ok: true; gain: number; love: boolean; friend: VillagerFriend; progress: PlayerProgress; duplicate?: boolean }
  | { ok: false; code: string };
export type FriendClaimResult = { ok: true; friend: VillagerFriend; progress: PlayerProgress } | { ok: false; code: string };

interface Raw {
  ok: boolean;
  code?: string;
  gain?: number;
  love?: boolean;
  duplicate?: boolean;
  friend?: unknown;
  progress?: PlayerProgress;
}

export function parseFriend(raw: unknown): VillagerFriend | null {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  if (!isVillagerId(r.villagerId)) return null;
  const day = (v: unknown) => (typeof v === 'string' ? v : null);
  return {
    villagerId: r.villagerId,
    points: typeof r.points === 'number' ? r.points : 0,
    talkDay: day(r.talkDay),
    giftDay: day(r.giftDay),
    found: Array.isArray(r.found) ? r.found.filter(isCollectibleId) : [],
    claimed: Array.isArray(r.claimed) ? r.claimed.filter((v): v is number => typeof v === 'number') : [],
  };
}

export function friendshipRepo(db: Db) {
  const talkLike = (r: Raw): FriendTalkResult => {
    const friend = parseFriend(r.friend);
    return r.ok && friend ? { ok: true, gain: r.gain ?? 0, friend } : { ok: false, code: r.code ?? 'unknown' };
  };
  return {
    state: async (userId: string, villageId: string): Promise<VillagerFriend[]> => {
      const rows = await db.rpc<unknown>('lf_villager_friend_state', { p_user: userId, p_village: villageId });
      return Array.isArray(rows) ? rows.map(parseFriend).filter((f): f is VillagerFriend => f !== null) : [];
    },
    /** 오늘 첫 이야기 점수 (이미 받았으면 gain 0) */
    talk: async (userId: string, villageId: string, villagerId: VillagerId): Promise<FriendTalkResult> =>
      talkLike(await db.rpc<Raw>('lf_villager_friend_talk', { p_user: userId, p_village: villageId, p_villager: villagerId })),
    /** 선물 1개 (가방 차감 + 점수, 한 트랜잭션, 같은 요청 id 는 한 번만) */
    gift: async (userId: string, villageId: string, requestId: string, villagerId: VillagerId, itemId: string): Promise<FriendGiftResult> => {
      const r = await db.rpc<Raw>('lf_villager_friend_gift', { p_user: userId, p_village: villageId, p_request: requestId, p_villager: villagerId, p_item: itemId });
      const friend = parseFriend(r.friend);
      if (!r.ok || !friend || !r.progress) return { ok: false, code: r.code ?? 'unknown' };
      return { ok: true, gain: r.gain ?? 0, love: r.love === true, friend, progress: r.progress, ...(r.duplicate ? { duplicate: true } : {}) };
    },
    /** 끝낸 부탁 점수: 이야기 퀘스트(questId) 또는 오늘의 부탁(day). DB 가 정말 끝냈는지 다시 확인한다 */
    quest: async (userId: string, villageId: string, villagerId: VillagerId, done: { questId: string } | { day: string }): Promise<FriendTalkResult> =>
      talkLike(
        await db.rpc<Raw>('lf_villager_friend_quest', {
          p_user: userId,
          p_village: villageId,
          p_villager: villagerId,
          p_quest: 'questId' in done ? done.questId : null,
          p_day: 'day' in done ? done.day : null,
        }),
      ),
    /** 단계 보상 (계정마다 주민·단계별로 한 번) */
    claim: async (userId: string, villageId: string, villagerId: VillagerId, level: number, reward: Reward | null, titleId: string | null): Promise<FriendClaimResult> => {
      const r = await db.rpc<Raw>('lf_villager_friend_claim', {
        p_user: userId,
        p_village: villageId,
        p_villager: villagerId,
        p_level: level,
        p_reward: reward,
        p_title: titleId,
      });
      const friend = parseFriend(r.friend);
      return r.ok && friend && r.progress ? { ok: true, friend, progress: r.progress } : { ok: false, code: r.code ?? 'unknown' };
    },
  };
}
export type FriendshipRepo = ReturnType<typeof friendshipRepo>;
