/**
 * 업데이트 10: 도감 보상과 칭호 — 서버 권한.
 *
 * - 받기(COLLECTION_CLAIM)·칭호 고르기(SET_TITLE)는 의도만 읽는다. 조건·중복·받은 칭호인지는 DB 가 도감 표로 확인한다.
 * - 이름표의 칭호는 PlayerState.title (서버만 바꾼다) → 모두의 화면에 보인다. 입장할 때 DB 에서 읽어 넣는다.
 * - 내 상태(받은 보상·지금 칭호)는 COLLECTION_STATE 로 나에게만 (입장·받기·바꾸기 때).
 */
import type { Client } from '@colyseus/core';
import {
  EVENT,
  getCollectionReward,
  getTitleDef,
  isCollectableRewardId,
  hasBatchim,
  isCollectionRewardId,
  type CollectionResultEvent,
  type CollectionStateEvent,
  type PlayerProgress,
} from '@little-forest/shared';
import type { CollectionRepo } from '../../db/collectionRepo';
import type { PlayerState } from '../schema/VillageState';

export interface CollectionHost {
  villageId: string;
  repo: CollectionRepo;
  sendProgress: (userId: string, progress: PlayerProgress) => void;
  sendToUser: (userId: string, type: string, payload: unknown) => void;
  /** 이 사용자의 캐릭터(들) 이름표 칭호 */
  showTitle: (userId: string, titleId: string | null) => void;
}

const ERRORS: Record<string, string> = {
  not_enough_entries: '아직 도감을 조금 더 채워야 해요.',
  unknown_reward: '모르는 보상이에요.',
  not_owned: '아직 받지 않은 칭호예요.',
  not_member: '이 마을 구성원만 받을 수 있어요.',
  no_progress: '캐릭터 정보를 불러오지 못했어요.',
  bad_request: '요청이 올바르지 않아요.',
};

export class CollectionSystem {
  private pending = new Set<string>();

  constructor(private host: CollectionHost) {}

  /** 입장할 때: 내 상태를 보내고 이름표 칭호를 단다 (못 읽으면 칭호 없이) */
  async sendState(userId: string): Promise<void> {
    let state: CollectionStateEvent;
    try {
      state = await this.host.repo.state(userId);
    } catch (e) {
      console.error(`[village ${this.host.villageId}] 도감 보상 불러오기 실패:`, e);
      return;
    }
    this.publish(userId, state);
  }

  private publish(userId: string, state: CollectionStateEvent): void {
    this.host.showTitle(userId, state.activeTitle);
    this.host.sendToUser(userId, EVENT.COLLECTION_STATE, state satisfies CollectionStateEvent);
  }

  async claim(client: Client, player: PlayerState, rewardId: string): Promise<void> {
    const fail = (code: string, message: string) =>
      client.send(EVENT.COLLECTION_RESULT, { ok: false, action: 'claim', code, message } satisfies CollectionResultEvent);
    // 특별 칭호(숨바꼭질 꿈나무 등)는 도감으로 받을 수 없다
    if (!isCollectableRewardId(rewardId)) return fail('unknown_reward', ERRORS.unknown_reward);
    const userId = player.userId;
    if (this.pending.has(userId)) return fail('busy', '앞의 요청을 처리하는 중이에요.');
    this.pending.add(userId);
    let r;
    try {
      r = await this.host.repo.claim(userId, this.host.villageId, rewardId);
    } catch (e) {
      console.error(`[village ${this.host.villageId}] 도감 보상 저장 실패:`, e);
      return fail('save_failed', '저장하지 못했어요. 잠시 후 다시 해 주세요.');
    } finally {
      this.pending.delete(userId);
    }
    if (!r.ok) return fail(r.code, ERRORS[r.code] ?? '받지 못했어요.');
    this.host.sendProgress(userId, r.progress);
    this.publish(userId, r.state);
    const def = getCollectionReward(r.rewardId);
    const gifts = def ? [def.acorns > 0 ? `🌰 ${def.acorns}` : '', def.coins > 0 ? `🪙 ${def.coins}` : ''].filter(Boolean).join(' · ') : '';
    client.send(EVENT.COLLECTION_RESULT, {
      ok: true,
      action: 'claim',
      rewardId: r.rewardId,
      newEntries: r.newEntries,
      message: r.duplicate
        ? '이미 받은 보상이에요.'
        : `🎉 칭호 「${def?.emoji ?? ''} ${def?.title ?? r.rewardId}」${objectJosa(def?.title ?? r.rewardId)} 얻었어요!${gifts ? ` (${gifts})` : ''}`,
    } satisfies CollectionResultEvent);
  }

  async setTitle(client: Client, player: PlayerState, titleId: string | null): Promise<void> {
    const fail = (code: string, message: string) =>
      client.send(EVENT.COLLECTION_RESULT, { ok: false, action: 'title', code, message } satisfies CollectionResultEvent);
    if (titleId !== null && !isCollectionRewardId(titleId)) return fail('not_owned', ERRORS.not_owned);
    const userId = player.userId;
    if (this.pending.has(userId)) return fail('busy', '앞의 요청을 처리하는 중이에요.');
    this.pending.add(userId);
    let r;
    try {
      r = await this.host.repo.setTitle(userId, titleId);
    } catch (e) {
      console.error(`[village ${this.host.villageId}] 칭호 저장 실패:`, e);
      return fail('save_failed', '저장하지 못했어요. 잠시 후 다시 해 주세요.');
    } finally {
      this.pending.delete(userId);
    }
    if (!r.ok) return fail(r.code, ERRORS[r.code] ?? '바꾸지 못했어요.');
    this.publish(userId, r.state);
    const def = titleId ? getTitleDef(titleId) : null;
    client.send(EVENT.COLLECTION_RESULT, {
      ok: true,
      action: 'title',
      rewardId: titleId,
      newEntries: [],
      message: def ? `이름표에 「${def.emoji} ${def.title}」${objectJosa(def.title)} 달았어요.` : '칭호를 뗐어요.',
    } satisfies CollectionResultEvent);
  }
}

function objectJosa(word: string): string {
  return hasBatchim(word) ? '을' : '를';
}
