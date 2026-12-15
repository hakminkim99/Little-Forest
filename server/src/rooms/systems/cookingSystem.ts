/**
 * 업데이트 10: 모닥불 부엌 요리 — 서버 권한.
 *
 * - 누가 요리하는지는 입장 때 인증된 사용자(player.userId)로 정한다. 메시지는 요리법 id·요청 id(의도)만 읽는다.
 * - 요리 전에 서버가 확인: 마을인지, 솥과 가까운지(COOK_RANGE, 서버가 아는 위치), 앉기·낚시·다른 동작 중이 아닌지, 아는 요리법인지.
 * - 요리 동작('cook')을 COOK_ACTION_MS 동안 모두에게 보이고 서버 시계로 기다린다. 그동안 걷거나 떠나면 멈추고 재료는 그대로.
 * - 다 기다리면 DB(lf_cook)가 재료를 잠그고 확인·차감한 뒤 요리를 가방·도감에 넣는다 (같은 요청 id 는 한 번만).
 * - 같은 사용자의 요리는 한 번에 하나씩.
 */
import type { Client } from '@colyseus/core';
import {
  COOK_ACTION_MS,
  COOK_RANGE,
  COOK_SHORT_MESSAGE,
  EVENT,
  getCollectible,
  isCookRecipeId,
  isNearKitchen,
  villageOnlyReason,
  type CookMessage,
  type CookResultEvent,
  type PlayerAction,
  type PlayerProgress,
} from '@little-forest/shared';
import type { CookingRepo } from '../../db/cookingRepo';
import type { PlayerState } from '../schema/VillageState';

export interface CookingHost {
  villageId: string;
  repo: CookingRepo;
  sendProgress: (userId: string, progress: PlayerProgress) => void;
  setAction: (sessionId: string, player: PlayerState, action: PlayerAction | '', ms: number) => void;
  /** ms 뒤에 끝나는 기다림 (방 시계 — 테스트에서 바꿀 수 있다) */
  wait: (ms: number) => Promise<void>;
}

const ERRORS: Record<string, string> = {
  not_enough_items: COOK_SHORT_MESSAGE,
  unknown_recipe: '모르는 요리예요.',
  request_conflict: '이미 다른 요청에 쓴 번호예요. 다시 시도해 주세요.',
  not_member: '이 마을 구성원만 요리할 수 있어요.',
  no_progress: '캐릭터 정보를 불러오지 못했어요.',
  bad_request: '요청이 올바르지 않아요.',
};

/** 기다리는 동안 이만큼 넘게 움직였으면 멈춘 것으로 본다 */
const COOK_MOVE_TOLERANCE = 0.4;

export class CookingSystem {
  private pending = new Set<string>();
  /** 테스트에서 짧게 바꿀 수 있다 */
  static actionMs = COOK_ACTION_MS;

  constructor(private host: CookingHost) {}

  private blocked(player: PlayerState): string | null {
    if (player.space) return villageOnlyReason(player.space, '요리할 수');
    if (player.furnitureAction) return '앉거나 누운 채로는 요리할 수 없어요.';
    if (player.action === 'fishing' || player.action === 'fishBite') return '낚시를 마친 뒤에 요리해 주세요.';
    if (player.action && player.action !== 'cook') return '하던 일을 마친 뒤에 요리해 주세요.';
    if (!isNearKitchen(player.x, player.z, COOK_RANGE)) return '모닥불 솥에 조금 더 가까이 가 주세요.';
    return null;
  }

  async cook(client: Client, player: PlayerState, msg: CookMessage): Promise<void> {
    const fail = (code: string, message: string) =>
      client.send(EVENT.COOK_RESULT, { ok: false, requestId: msg.requestId, recipeId: msg.recipeId, code, message } satisfies CookResultEvent);

    if (!isCookRecipeId(msg.recipeId)) return fail('unknown_recipe', ERRORS.unknown_recipe);
    const why = this.blocked(player);
    if (why) return fail('not_allowed', why);
    const userId = player.userId;
    if (this.pending.has(userId)) return fail('busy', '보글보글… 앞의 요리를 만드는 중이에요.');
    this.pending.add(userId);
    const sessionId = client.sessionId;
    try {
      const start = { x: player.x, z: player.z };
      this.host.setAction(sessionId, player, 'cook', CookingSystem.actionMs + 400);
      await this.host.wait(CookingSystem.actionMs);
      const still =
        player.connected &&
        !player.space &&
        player.action === 'cook' &&
        Math.hypot(player.x - start.x, player.z - start.z) <= COOK_MOVE_TOLERANCE &&
        isNearKitchen(player.x, player.z, COOK_RANGE + 0.5);
      if (!still) {
        if (player.action === 'cook') this.host.setAction(sessionId, player, '', 0);
        return fail('moved', '움직여서 요리를 멈췄어요. 재료는 그대로예요.');
      }
      let r;
      try {
        r = await this.host.repo.cook(userId, this.host.villageId, msg.requestId, msg.recipeId);
      } catch (e) {
        console.error(`[village ${this.host.villageId}] 요리 저장 실패:`, e);
        return fail('save_failed', '저장하지 못했어요. 재료는 그대로예요. 잠시 후 다시 해 주세요.');
      } finally {
        if (player.action === 'cook') this.host.setAction(sessionId, player, '', 0);
      }
      if (!r.ok) return fail(r.code, ERRORS[r.code] ?? '요리하지 못했어요.');
      this.host.sendProgress(userId, r.progress);
      const def = getCollectible(r.recipeId);
      client.send(EVENT.COOK_RESULT, {
        ok: true,
        requestId: msg.requestId,
        recipeId: r.recipeId,
        newEntries: r.newEntries,
        message: r.duplicate ? '벌써 만들었어요. 가방을 확인해 보세요.' : `${def?.emoji ?? '🍳'} ${def?.name ?? r.recipeId} 완성! 가방에 넣었어요.`,
      } satisfies CookResultEvent);
    } finally {
      this.pending.delete(userId);
    }
  }
}
