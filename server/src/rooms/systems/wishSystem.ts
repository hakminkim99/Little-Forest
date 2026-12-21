/**
 * 업데이트 1: 광장 분수에 은색 동전 던지기 (소원 빌기).
 *
 * 클라가 보내는 것은 "던질래요" 뿐이다. 나머지는 모두 서버가 확인·결정한다.
 *  - 확인: 마을(집 밖)에 있음 → 앉거나 누워 있지 않음 → 서버 위치가 분수 둘레(WISH.minDist~maxDist) 안
 *          → 낚시 중이 아님 → 사람별 연속 던지기 대기 시간(WISH.cooldownMs) → 다른 저장 중이 아님
 *  - 결정: "분수의 선물"(업데이트 24-C: 다이아 5% · 아무 아이템 45% · 꽝 50%)과 멘트는 서버가 무작위로 고른다
 *  - 저장: 동전 1개 차감 + 선물 지급은 DB 함수 lf_throw_coin2 한 트랜잭션. 사건 id 는 서버가 만든다
 *          (같은 요청이 두 번 와도 동전은 한 번만 줄어든다). 동전이 없으면 DB 가 거절한다.
 *  - 쿨타임 1분: 서버 메모리(정확히 60초) + DB(최근 58초 기록) — 서버를 다시 켜도 분당 한 번이 지켜진다.
 *  - 저장에 성공한 뒤에만 던지는 동작(PlayerState.action = 'throwCoin')을 켠다 → 다른 사람에게도 보인다.
 */
import type { Client } from '@colyseus/core';
import {
  EVENT,
  FOUNTAIN,
  NO_COIN_MESSAGE,
  WISH,
  canThrowCoinFrom,
  rollWishGift,
  wishGiftReward,
  wishMessage,
  type ActivityResultEvent,
  type PlayerAction,
  type PlayerProgress,
  type QuestStateEvent,
  type RejectedEvent,
} from '@little-forest/shared';
import type { WishRepo } from '../../db/wishRepo';
import type { PlayerState } from '../schema/VillageState';

export interface WishHost {
  villageId: string;
  /** 없으면 던질 수 없다 (DB 가 연결되지 않은 테스트 등) */
  repo: WishRepo | null;
  now(): number;
  random(): number;
  isFishing(sessionId: string): boolean;
  /** 한 사람의 DB 작업은 한 번에 하나만 (Activities 와 같은 잠금을 쓴다) */
  begin(sessionId: string): boolean;
  end(sessionId: string): void;
  setAction(sessionId: string, player: PlayerState, action: PlayerAction | '', ms: number): void;
  sendProgress(userId: string, progress: PlayerProgress): void;
  /** 업데이트 8-2: 퀘스트 사건(채집·판매·낚시·소원·사냥)이 저장된 뒤 — 오늘의 부탁 상태를 다시 보낼지 정한다 */
  afterTrackedEvent?(userId: string): void;
  saveFailed(client: Client, message: string, e: unknown): void;
}

export class WishSystem {
  /** 사용자별 마지막으로 던진 서버 시각 */
  private lastThrowAt = new Map<string, number>();

  constructor(private host: WishHost) {}

  async throwCoin(client: Client, player: PlayerState): Promise<void> {
    const { host } = this;
    if (!host.repo) return reject(client, '지금은 동전을 던질 수 없어요.');
    if (player.space) return reject(client, '분수는 마을 광장에 있어요. 밖으로 나가서 던져 주세요.');
    if (player.furnitureAction) return reject(client, '앉거나 누운 채로는 던질 수 없어요. 먼저 일어나 주세요.');
    if (!canThrowCoinFrom(player.x, player.z)) return reject(client, '분수 가까이 가서 던져 주세요.');
    if (host.isFishing(client.sessionId)) return reject(client, '낚시를 마친 뒤에 던져 주세요.');
    const prev = this.lastThrowAt.get(player.userId);
    const now = host.now();
    if (prev !== undefined && now - prev < WISH.cooldownMs) {
      const left = prev + WISH.cooldownMs - now;
      return reject(client, '동전이 가라앉을 때까지 잠깐만 기다려 주세요.', left);
    }
    if (!host.begin(client.sessionId)) return;
    this.lastThrowAt.set(player.userId, now);
    let thrown = false;
    try {
      const gift = rollWishGift(() => host.random());
      const r = await host.repo.throwCoin(player.userId, host.villageId, gift);
      if (!r.ok) {
        if (r.code === 'cooldown') {
          // 서버를 다시 켜서 메모리 기록이 없을 때: DB 가 기억하는 시각으로 기다리게 한다 (메모리도 맞춘다)
          const left = r.retryInMs && r.retryInMs > 0 ? r.retryInMs : WISH.cooldownMs;
          this.lastThrowAt.set(player.userId, now + left - WISH.cooldownMs);
          thrown = true; // finally 에서 대기 시간을 되돌리지 않는다
          return reject(client, '동전이 가라앉을 때까지 잠깐만 기다려 주세요.', left);
        }
        if (r.code === 'no_coin') {
          client.send(EVENT.ACTIVITY_RESULT, { kind: 'wish', ok: false, message: NO_COIN_MESSAGE } satisfies ActivityResultEvent);
          return;
        }
        return reject(client, r.code === 'not_member' ? '이 마을 구성원만 동전을 던질 수 있어요.' : '지금은 동전을 던질 수 없어요.');
      }
      thrown = true;
      // 분수를 바라보고 던진다 (모두에게 보이는 동작)
      player.rotY = Math.atan2(FOUNTAIN.x - player.x, FOUNTAIN.z - player.z);
      host.setAction(client.sessionId, player, 'throwCoin', WISH.actionMs);
      host.sendProgress(player.userId, r.progress);
      const reward = wishGiftReward(gift);
      const hasGift = gift.kind !== 'none';
      client.send(EVENT.ACTIVITY_RESULT, {
        kind: 'wish',
        ok: true,
        message: wishMessage(gift, () => host.random()),
        ...(hasGift ? { reward } : {}),
        newEntries: r.newEntries,
      } satisfies ActivityResultEvent);
      // 업데이트 2: 모모의 "분수에 소원 빌기" 진행도 (나에게만)
      if (r.quest) client.send(EVENT.QUEST_STATE, { state: r.quest } satisfies QuestStateEvent);
      host.afterTrackedEvent?.(player.userId);
    } catch (e) {
      host.saveFailed(client, '동전을 던지지 못했어요. 잠시 후 다시 해 주세요.', e);
    } finally {
      // 던지지 못했으면 대기 시간을 되돌린다
      if (!thrown) {
        if (prev === undefined) this.lastThrowAt.delete(player.userId);
        else this.lastThrowAt.set(player.userId, prev);
      }
      host.end(client.sessionId);
    }
  }
}

function reject(client: Client, reason: string, retryInMs?: number) {
  client.send(EVENT.REJECTED, { action: 'wish', reason, ...(retryInMs ? { retryInMs } : {}) } satisfies RejectedEvent);
}
