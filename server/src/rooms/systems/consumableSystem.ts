/**
 * 업데이트 8-4: 복숭아 🍑 · 레몬 🍋 먹기 — 서버 권한.
 *
 * 클라가 보내는 것은 "이걸 먹을래요"(USE_ITEM {requestId, itemId}) 뿐이다. 나머지는 서버가 정한다.
 *  - 확인: 먹을 수 있는 아이템 → 모험의 숲 안 (HP·MP 가 숲에서만 보이므로 먹기도 숲에서만) → 기절 아님 → 앉기·눕기 아님
 *    → 쿨다운(EAT_COOLDOWN_MS) → 이미 가득이면 거절 (DB 를 부르지 않는다) → 같은 사람은 한 번에 하나
 *  - DB(lf_use_consumable): 1개 차감, 같은 요청 id 는 한 번만
 *  - 성공(중복 아님)하면 CONSUMABLES 표의 회복량만큼 HP/MP 를 올린다 (최대치까지). DB 를 기다리는 동안 기절했거나
 *    숲을 나갔으면 과일은 이미 먹은 것이라 회복은 하지 않는다 (HP 0 을 되살리지 않는다).
 *  - 다른 사람에게도 먹는 모습이 보이게 PlayerState.action 을 잠깐 'eat' 로.
 * 업데이트 20-B: 같은 흐름에 "한동안 힘이 세지는 아이템"(숫돌)이 있다. 1개 차감은 같은 DB 함수가 하고, 효과(공격 배율·남은 시간)는
 *  서버 메모리에만 둔다 (저장하지 않는다 — 접속이 끊기면 사라져도 된다). CombatSystem 이 attackMultiplier 를 데미지 배율에만 곱한다.
 * HP·MP 는 DB 에 저장하지 않는다 (CombatSystem 과 같다). 시각은 밖에서 넣는다 (테스트에서 시계 주입).
 */
import type { Client } from '@colyseus/core';
import {
  EAT_ACTION_MS,
  EAT_COOLDOWN_MESSAGE,
  EAT_COOLDOWN_MS,
  EAT_FAINTED_MESSAGE,
  EAT_OUTSIDE_MESSAGE,
  EAT_SEATED_MESSAGE,
  BUFF_ITEMS,
  EVENT,
  applyConsumable,
  eatBlockedReason,
  eatMessage,
  getCollectible,
  isAdventureSpace,
  isBuffItemId,
  isUsableItemId,
  withJosa,
  type PlayerAction,
  type PlayerProgress,
  type UseItemMessage,
  type UseItemResultEvent,
} from '@little-forest/shared';
import type { ConsumableRepo } from '../../db/consumableRepo';
import type { PlayerState } from '../schema/VillageState';

export interface ConsumableHost {
  repo: ConsumableRepo;
  now(): number;
  /** 기절 중인지 (CombatSystem) */
  isFainted(sessionId: string): boolean;
  sendProgress(userId: string, progress: PlayerProgress): void;
  /** 다른 사람에게도 보이는 동작을 잠깐 */
  setAction(sessionId: string, player: PlayerState, action: PlayerAction | '', ms: number): void;
}

const ERRORS: Record<string, string> = {
  no_item: '가방에 없어요.',
  not_consumable: '먹을 수 있는 게 아니에요.',
  request_conflict: '이미 다른 요청에 쓴 id 예요. 다시 시도해 주세요.',
  bad_request: '요청이 올바르지 않아요.',
};

export class ConsumableSystem {
  /** sessionId → 마지막으로 먹은 시각 */
  private lastEat = new Map<string, number>();
  /** DB 응답을 기다리는 사용자 */
  private pending = new Set<string>();
  /** sessionId → 힘이 세지는 효과가 끝나는 시각 (업데이트 20-B, 메모리만) */
  private buffs = new Map<string, { itemId: keyof typeof BUFF_ITEMS; until: number }>();

  constructor(private host: ConsumableHost) {}

  removeSession(sessionId: string): void {
    this.lastEat.delete(sessionId);
    this.buffs.delete(sessionId);
  }

  /** 지금 이 사람의 공격 배율 (숫돌이 듣는 동안 ×1.15, 아니면 1). CombatSystem 의 damageRoll 배율에만 곱한다 */
  attackMultiplier(sessionId: string): number {
    const b = this.buffs.get(sessionId);
    if (!b) return 1;
    if (this.host.now() >= b.until) {
      this.buffs.delete(sessionId);
      return 1;
    }
    return BUFF_ITEMS[b.itemId].attackMultiplier;
  }

  /** 남은 효과 시간 (ms, 없으면 0) */
  buffRemainingMs(sessionId: string): number {
    const b = this.buffs.get(sessionId);
    return b ? Math.max(0, b.until - this.host.now()) : 0;
  }

  async use(client: Client, player: PlayerState, msg: UseItemMessage): Promise<void> {
    const { host } = this;
    const sessionId = client.sessionId;
    const fail = (code: string, message: string) =>
      client.send(EVENT.USE_ITEM_RESULT, { ok: false, requestId: msg.requestId, itemId: msg.itemId, code, message } satisfies UseItemResultEvent);

    const itemId = msg.itemId;
    if (!isUsableItemId(itemId)) return fail('not_consumable', ERRORS.not_consumable);
    if (!isAdventureSpace(player.space)) return fail('outside', EAT_OUTSIDE_MESSAGE);
    if (player.hp <= 0 || host.isFainted(sessionId)) return fail('fainted', EAT_FAINTED_MESSAGE);
    if (player.furnitureAction) return fail('seated', EAT_SEATED_MESSAGE);
    const now = host.now();
    const last = this.lastEat.get(sessionId);
    if (last !== undefined && now - last < EAT_COOLDOWN_MS) return fail('cooldown', EAT_COOLDOWN_MESSAGE);
    if (isBuffItemId(itemId)) {
      // 이미 듣고 있으면 DB 를 부르지 않고 안내만 (숫돌을 헛되이 쓰지 않게)
      if (this.buffRemainingMs(sessionId) > 0) return fail('buffed', '이미 날이 서 있어요. 효과가 끝나면 다시 써 주세요. 🗡️');
    } else {
      const full = eatBlockedReason(itemId, player);
      if (full) return fail('full', full);
    }
    const userId = player.userId;
    if (this.pending.has(userId)) return fail('busy', '앞에 먹던 걸 마저 먹는 중이에요.');

    this.pending.add(userId);
    this.lastEat.set(sessionId, now);
    let r: Awaited<ReturnType<ConsumableRepo['use']>>;
    try {
      r = await host.repo.use(userId, msg.requestId, itemId);
    } catch (e) {
      console.error('[consumable] 먹기 저장 실패', e);
      this.lastEat.delete(sessionId);
      return fail('save_failed', '저장하지 못했어요. 가방은 그대로예요. 잠시 후 다시 해 주세요.');
    } finally {
      this.pending.delete(userId);
    }
    if (!r.ok) {
      this.lastEat.delete(sessionId);
      const name = getCollectible(itemId)?.name ?? itemId;
      return fail(r.code, r.code === 'no_item' ? `가방에 ${withJosa(name, '이/가')} 없어요.` : (ERRORS[r.code] ?? '먹지 못했어요.'));
    }
    host.sendProgress(userId, r.progress);

    if (isBuffItemId(itemId)) {
      const def = BUFF_ITEMS[itemId];
      // 같은 요청을 다시 받은 경우(duplicate)나 기다리는 동안 숲을 나간 경우에는 효과를 주지 않는다 (숫돌은 이미 쓴 것)
      const active = !r.duplicate && player.connected && player.hp > 0 && isAdventureSpace(player.space);
      if (active) this.buffs.set(sessionId, { itemId, until: host.now() + def.durationMs });
      const name = getCollectible(itemId);
      return void client.send(EVENT.USE_ITEM_RESULT, {
        ok: true,
        requestId: msg.requestId,
        itemId,
        hp: player.hp,
        mp: player.mp,
        gainedHp: 0,
        gainedMp: 0,
        buffMs: active ? def.durationMs : this.buffRemainingMs(sessionId),
        message: r.duplicate
          ? '벌써 갈았어요. 🗡️'
          : active
            ? `슥삭슥삭! ${name?.name ?? itemId} ${name?.emoji ?? ''} ${Math.round(def.durationMs / 60_000)}분 동안 공격이 ${Math.round((def.attackMultiplier - 1) * 100)}% 세져요.`.replace(/\s+/g, ' ')
            : '숫돌을 썼지만 효과는 모험의 숲에서만 쓸 수 있어요.',
      } satisfies UseItemResultEvent);
    }

    let gainedHp = 0;
    let gainedMp = 0;
    // 같은 요청을 다시 받은 경우(duplicate)는 이미 한 번 회복했다 — 다시 올리지 않는다
    if (!r.duplicate && player.connected && player.hp > 0 && isAdventureSpace(player.space)) {
      const next = applyConsumable(itemId, player);
      gainedHp = next.hp - player.hp;
      gainedMp = next.mp - player.mp;
      player.hp = next.hp;
      player.mp = next.mp;
      host.setAction(sessionId, player, 'eat', EAT_ACTION_MS);
    }
    client.send(EVENT.USE_ITEM_RESULT, {
      ok: true,
      requestId: msg.requestId,
      itemId,
      hp: player.hp,
      mp: player.mp,
      gainedHp,
      gainedMp,
      message: r.duplicate ? '벌써 먹었어요. 😋' : eatMessage(itemId, gainedHp, gainedMp),
    } satisfies UseItemResultEvent);
  }
}
