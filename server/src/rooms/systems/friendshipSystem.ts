/**
 * 업데이트 26-B: 주민 친밀도 (서버 권한).
 *
 * 클라가 보내는 것은 "이 주민에게 이 물건을 선물할래요"(VILLAGER_GIFT {requestId, villagerId, itemId}) 뿐이다.
 * 점수·좋아함·하루 한도·단계 보상은 DB(lf_villager_friend_*)가 정한다.
 *
 *  - 이야기: Activities.talk 이 대화를 저장한 뒤 talk() 을 부른다. 오늘 첫 이야기 점수를 받고, 밀린 단계 보상을 모두 받는다.
 *    오늘 점수를 이미 받았고 밀린 보상이 없으면 DB 를 부르지 않는다. 실패해도 대화는 예전처럼 된다 (null).
 *  - 선물: 같은 공간·거리·앉기·낚시 확인은 퀘스트와 같은 villagerRequestBlocked (포근이는 상점 안에서만).
 *  - 부탁: 퀘스트·오늘의 부탁 보상을 받은 뒤 questDone(). 같은 부탁은 DB 가 한 번만 센다.
 *
 * 상태는 사용자마다 기억해 두고(이 마을 것만), 바뀌면 그 사람의 모든 창에 FRIENDSHIP_STATE 로 보낸다.
 */
import type { Client } from '@colyseus/core';
import {
  EVENT,
  FRIEND_REWARD_LEVELS,
  FRIEND_TEXT,
  dailyKey,
  emptyFriend,
  friendGiftLine,
  friendLevel,
  friendLevelReward,
  getCollectible,
  getVillager,
  isVillagerGiftItem,
  isVillagerId,
  withJosa,
  type FriendUnlock,
  type FriendshipStateEvent,
  type PlayerProgress,
  type VillagerFriend,
  type VillagerGiftMessage,
  type VillagerGiftResultEvent,
  type VillagerId,
} from '@little-forest/shared';
import type { FriendGiftResult, FriendshipRepo } from '../../db/friendshipRepo';
import type { PlayerState } from '../schema/VillageState';
import { villagerRequestBlocked } from './questSystem';

export interface FriendshipHost {
  villageId: string;
  repo: FriendshipRepo;
  now(): number;
  villagerPosition(id: string): { x: number; z: number } | null;
  /** 선물을 받은 주민이 나를 보며 기뻐한다 */
  villagerReact(id: VillagerId, player: PlayerState, love: boolean): void;
  sendProgress(userId: string, progress: PlayerProgress): void;
  sendToUser(userId: string, type: string, payload: unknown): void;
  /** ♥5 칭호를 받으면 받은 칭호 목록·이름표를 다시 읽는다 */
  titleGranted(userId: string): void;
}

/** 대화 한 번으로 생긴 일 */
export interface FriendTalkOutcome {
  level: number;
  gained: number;
  unlocked: FriendUnlock[];
  /** 보상으로 가방·도토리가 바뀌었으면 최신 값 (대화의 첫 선물보다 나중 값) */
  progress: PlayerProgress | null;
}

const ERRORS: Record<string, string> = {
  not_giftable: FRIEND_TEXT.blocked,
  already_today: FRIEND_TEXT.giftedToday,
  not_member: '이 마을 구성원만 선물할 수 있어요.',
  request_conflict: '이미 다른 요청에 쓴 id 예요. 다시 시도해 주세요.',
  bad_request: '요청이 올바르지 않아요.',
};

/** 점수는 닿았는데 아직 받지 않은 단계 보상 */
export function pendingLevels(f: VillagerFriend): number[] {
  const level = friendLevel(f.points);
  return FRIEND_REWARD_LEVELS.filter((l) => l <= level && !f.claimed.includes(l));
}

export class FriendshipSystem {
  private known = new Map<string, Map<VillagerId, VillagerFriend>>();
  /** 선물을 건네는 중인 사용자 (한 번에 하나) */
  private pending = new Set<string>();

  constructor(private host: FriendshipHost) {}

  /** 입장할 때: DB 에서 읽어 그 사람에게 */
  async sendState(userId: string): Promise<void> {
    try {
      const list = await this.host.repo.state(userId, this.host.villageId);
      this.known.set(userId, new Map(list.map((f) => [f.villagerId, f])));
      this.publish(userId);
    } catch (e) {
      console.error(`[village ${this.host.villageId}] 주민 친밀도 읽기 실패:`, e);
    }
  }

  /** 마지막 창이 닫히면 잊는다 (다음 입장 때 다시 읽는다) */
  release(userId: string): void {
    this.known.delete(userId);
  }

  private remember(userId: string, f: VillagerFriend): void {
    // 처음 읽기에 실패한 사람은 일부만 아는 목록을 보내지 않게, 아는 사람만 갱신한다
    this.known.get(userId)?.set(f.villagerId, f);
  }

  private publish(userId: string, gained?: FriendshipStateEvent['gained']): void {
    const mine = this.known.get(userId);
    if (!mine) return;
    this.host.sendToUser(userId, EVENT.FRIENDSHIP_STATE, { villagers: [...mine.values()], ...(gained ? { gained } : {}) } satisfies FriendshipStateEvent);
  }

  async talk(userId: string, villagerId: VillagerId): Promise<FriendTalkOutcome | null> {
    const { host } = this;
    const before = this.known.get(userId)?.get(villagerId);
    if (before && before.talkDay === dailyKey(host.now()) && pendingLevels(before).length === 0) {
      return { level: friendLevel(before.points), gained: 0, unlocked: [], progress: null };
    }
    let friend: VillagerFriend;
    let gained: number;
    try {
      const r = await host.repo.talk(userId, host.villageId, villagerId);
      if (!r.ok) return null;
      friend = r.friend;
      gained = r.gain;
    } catch (e) {
      console.error(`[village ${host.villageId}] 친밀도(이야기) 저장 실패:`, e);
      return null;
    }
    const unlocked: FriendUnlock[] = [];
    let progress: PlayerProgress | null = null;
    try {
      for (const level of pendingLevels(friend)) {
        const { reward, titleId } = friendLevelReward(villagerId, level);
        const r = await host.repo.claim(userId, host.villageId, villagerId, level, reward, titleId);
        if (r.ok) {
          friend = r.friend;
          progress = r.progress;
          unlocked.push({ level, ...(reward ? { reward } : {}), ...(titleId ? { titleId } : {}) });
        } else if (r.code === 'already') {
          friend = { ...friend, claimed: [...friend.claimed, level] };
        }
      }
    } catch (e) {
      // 못 받은 보상은 다음에 말을 걸 때 다시 받는다
      console.error(`[village ${host.villageId}] 친밀도 보상 저장 실패:`, e);
    }
    this.remember(userId, friend);
    this.publish(userId);
    if (unlocked.some((u) => u.titleId)) host.titleGranted(userId);
    return { level: friendLevel(friend.points), gained, unlocked, progress };
  }

  async gift(client: Client, player: PlayerState, msg: VillagerGiftMessage): Promise<void> {
    const { host } = this;
    const { villagerId, itemId, requestId } = msg;
    const fail = (message: string) => client.send(EVENT.VILLAGER_GIFT_RESULT, { ok: false, requestId, villagerId, message } satisfies VillagerGiftResultEvent);

    const why = villagerRequestBlocked(player, villagerId, host.villagerPosition);
    if (why) return fail(why);
    if (!isVillagerGiftItem(itemId)) return fail(FRIEND_TEXT.blocked);
    const userId = player.userId;
    if (this.pending.has(userId)) return fail(FRIEND_TEXT.pending);
    this.pending.add(userId);
    let r: FriendGiftResult;
    try {
      r = await host.repo.gift(userId, host.villageId, requestId, villagerId, itemId);
    } catch (e) {
      console.error(`[village ${host.villageId}] 주민 선물 저장 실패:`, e);
      return fail(FRIEND_TEXT.saveFailed);
    } finally {
      this.pending.delete(userId);
    }
    const item = getCollectible(itemId);
    if (!r.ok) {
      if (r.code === 'no_item') return fail(`가방에 ${withJosa(item?.name ?? itemId, '이/가')} 없어요.`);
      return fail(ERRORS[r.code] ?? '선물을 건네지 못했어요.');
    }
    this.remember(userId, r.friend);
    host.sendProgress(userId, r.progress);
    this.publish(userId);
    if (!r.duplicate) host.villagerReact(villagerId, player, r.love);
    client.send(EVENT.VILLAGER_GIFT_RESULT, {
      ok: true,
      requestId,
      villagerId,
      message: `${item?.emoji ?? '🎁'} ${getVillager(villagerId)?.name ?? '주민'}에게 ${withJosa(item?.name ?? itemId, '을/를')} 선물했어요. ♥ +${r.gain}`,
      line: friendGiftLine(villagerId, r.love, player.name),
      gained: r.gain,
      love: r.love,
    } satisfies VillagerGiftResultEvent);
  }

  /** 부탁 보상을 받은 뒤 점수. 저장에 실패하면 한 번만 더 해 본다 (부탁 보상은 이미 받았다) */
  async questDone(userId: string, villagerId: string, done: { questId: string } | { day: string }): Promise<void> {
    if (!isVillagerId(villagerId)) return;
    const { host } = this;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const r = await host.repo.quest(userId, host.villageId, villagerId, done);
        if (!r.ok) return console.error(`[village ${host.villageId}] 부탁 친밀도 거절: ${r.code}`);
        this.remember(userId, r.friend);
        this.publish(userId, r.gain > 0 ? { villagerId, points: r.gain } : undefined);
        return;
      } catch (e) {
        console.error(`[village ${host.villageId}] 부탁 친밀도 저장 실패 (${attempt + 1}번째):`, e);
      }
    }
  }

  /** 테스트용: 기억하고 있는 값 */
  friendOf(userId: string, villagerId: VillagerId): VillagerFriend {
    return this.known.get(userId)?.get(villagerId) ?? emptyFriend(villagerId);
  }
}
