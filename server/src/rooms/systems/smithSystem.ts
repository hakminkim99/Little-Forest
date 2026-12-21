/**
 * 업데이트 8-3C: 뚝딱의 대장간 — 서버 권한 장비 만들기·업그레이드.
 *
 * - 누가 만드는지는 입장 때 인증된 사용자(player.userId)로 정한다. 메시지는 칸·등급(의도)만 읽는다.
 * - 만들기 전에 서버가 확인: 마을(집·광산·모험의 숲 밖)인지, 뚝딱과 가까운지(서버가 아는 주민 위치),
 *   앉거나 낚시 중이 아닌지, 칸·등급 형식, 지금 등급 + 1 인지. 재료는 DB 가 가방을 잠근 뒤 확인·차감한다.
 * - 같은 사용자의 만들기는 한 번에 하나씩. 같은 요청 id 는 DB 가 한 번만 처리한다.
 * - 성공하면 PlayerState 의 등급·최대 HP 를 바로 바꾼다 → 다른 사람 화면에도 새 칼·갑옷이 보인다.
 *
 * 업데이트 23-D: 다이아 칼 강화.
 * - 메시지는 요청 id 만 읽는다. 지금 수치(PlayerState.weaponPlus)·비용·확률은 서버가 정하고 host.random 으로 굴린다.
 * - 같은 확인(뚝딱 거리·마을·앉기·낚시) + 다이아 칼 + +10 아님 + 쿨다운(연타 방지). 재료 확인·차감은 DB 가 잠근 뒤에.
 * - +10 이 되는 순간 마을 모두에게 알린다 (+10 에서는 더 강화할 수 없으니 저절로 한 번).
 *
 * 업데이트 25-B: 구리·철 도구·장식물 만들기.
 * - 메시지는 요청 id·물건 id 만 읽는다. 같은 확인(뚝딱 거리·마을·앉기·낚시) + 아는 물건 + (도구면) 아직 없는지.
 * - 재료 확인·차감, 도구 기록·장식물 지급은 DB(lf_smith_make)가 한 트랜잭션으로. 성공하면 PlayerState.tools 를 바로 바꾼다.
 */
import type { Client } from '@colyseus/core';
import {
  ENHANCE_COOLDOWN_MS,
  EVENT,
  MAX_PLUS,
  SMITH_ID,
  canEnhance,
  enhanceFailMessage,
  enhanceSuccessMessage,
  rollEnhance,
  toWeaponPlus,
  type EnhanceResultEvent,
  type SwordEnhanceMessage,
  SMITH_RANGE,
  SMITH_THANKS,
  equipmentName,
  isEquipmentSlot,
  isEquipmentTier,
  villageOnlyReason,
  type Equipment,
  type PlayerProgress,
  type SmithCraftMessage,
  type SmithResultEvent,
  type SmithStateEvent,
  ORE_CRAFT_THANKS,
  getOreCraft,
  hasTool,
  isToolId,
  maskToTools,
  withJosa,
  type SmithMakeMessage,
  type SmithMakeResultEvent,
} from '@little-forest/shared';
import type { SmithRepo } from '../../db/smithRepo';
import type { PlayerState } from '../schema/VillageState';

export interface SmithHost {
  villageId: string;
  repo: SmithRepo;
  /** 주민의 지금 위치 (서버가 움직이는 값) */
  villagerPosition: (id: string) => { x: number; z: number } | null;
  sendProgress: (userId: string, progress: PlayerProgress) => void;
  /** 이 사용자의 캐릭터(들)에 새 장비 반영 (등급·최대 HP) */
  applyEquipment: (userId: string, equipment: Equipment) => void;
  /** 업데이트 23-D: 강화 굴림 (테스트는 고정값) */
  random?: () => number;
  /** 업데이트 23-D: 마검이 되었을 때 마을 모두에게 알림 */
  announceMagicSword?: (sessionId: string, player: PlayerState) => void;
  now?: () => number;
}

const ERRORS: Record<string, string> = {
  not_enough_items: '재료가 조금 모자라요.',
  wrong_tier: '바로 아래 단계 장비가 있어야 만들 수 있어요.',
  max_tier: '이미 최고의 장비예요!',
  request_conflict: '이미 다른 요청에 쓴 번호예요. 다시 시도해 주세요.',
  not_member: '이 마을 구성원만 장비를 만들 수 있어요.',
  no_progress: '캐릭터 정보를 불러오지 못했어요.',
  bad_request: '요청이 올바르지 않아요.',
  not_diamond: '다이아몬드 칼만 강화할 수 있어요.',
  max_plus: '이미 마검이에요! 더 강해질 수 없어요 ✨',
  plus_mismatch: '칼 상태가 바뀌었어요. 다시 열어 주세요.',
  unknown_item: '뚝딱이 만들 수 없는 물건이에요.',
  already_have: '이미 가지고 있는 도구예요. 하나면 충분해요!',
  too_many: '장식물을 더 가질 수 없어요. 마을에 놓거나 치워 주세요.',
};
const MAKE_ITEMS_SHORT = '재료가 조금 모자라요.';
const ENHANCE_ITEMS_SHORT = '다이아몬드나 은색 동전이 조금 모자라요.';

export class SmithSystem {
  private pending = new Set<string>();
  /** userId → 마지막 강화 시각 (연타 방지) */
  private lastEnhance = new Map<string, number>();

  constructor(private host: SmithHost) {}

  private blocked(player: PlayerState): string | null {
    if (player.space) return villageOnlyReason(player.space, '대장간을 쓸 수');
    if (player.furnitureAction) return '앉거나 누운 채로는 대장간을 쓸 수 없어요.';
    if (player.action === 'fishing' || player.action === 'fishBite') return '낚시를 마친 뒤에 와 주세요.';
    const smith = this.host.villagerPosition(SMITH_ID);
    if (!smith) return '뚝딱을 찾을 수 없어요.';
    if (Math.hypot(player.x - smith.x, player.z - smith.z) > SMITH_RANGE) return '뚝딱에게 조금 더 가까이 가 주세요.';
    return null;
  }

  open(client: Client, player: PlayerState): void {
    const why = this.blocked(player);
    if (why) {
      client.send(EVENT.SMITH_STATE, { ok: false, reason: why } satisfies SmithStateEvent);
      return;
    }
    const equipment: Equipment = {
      weapon: toTier(player.weaponTier),
      armor: toTier(player.armorTier),
      weaponPlus: toWeaponPlus(player.weaponPlus),
      tools: maskToTools(player.tools),
    };
    client.send(EVENT.SMITH_STATE, { ok: true, equipment } satisfies SmithStateEvent);
  }

  async craft(client: Client, player: PlayerState, msg: SmithCraftMessage): Promise<void> {
    const fail = (code: string, message: string) =>
      client.send(EVENT.SMITH_RESULT, { ok: false, requestId: msg.requestId, code, message } satisfies SmithResultEvent);

    const why = this.blocked(player);
    if (why) return fail('not_allowed', why);
    if (!isEquipmentSlot(msg.slot) || !isEquipmentTier(msg.toTier) || msg.toTier < 1) return fail('bad_request', ERRORS.bad_request);
    const current = msg.slot === 'weapon' ? player.weaponTier : player.armorTier;
    if (current >= 5) return fail('max_tier', ERRORS.max_tier);
    if (msg.toTier !== current + 1) return fail('wrong_tier', ERRORS.wrong_tier);

    const userId = player.userId;
    if (this.pending.has(userId)) return fail('busy', '앞의 요청을 처리하는 중이에요.');
    this.pending.add(userId);
    let r;
    try {
      r = await this.host.repo.craft(userId, this.host.villageId, msg.requestId, msg.slot, msg.toTier);
    } catch (e) {
      console.error(`[village ${this.host.villageId}] 장비 만들기 저장 실패:`, e);
      return fail('save_failed', '저장하지 못했어요. 재료와 장비는 그대로예요. 잠시 후 다시 해 주세요.');
    } finally {
      this.pending.delete(userId);
    }
    if (!r.ok) return fail(r.code, ERRORS[r.code] ?? '만들지 못했어요.');

    this.host.applyEquipment(userId, r.equipment);
    this.host.sendProgress(userId, r.progress);
    client.send(EVENT.SMITH_RESULT, {
      ok: true,
      requestId: msg.requestId,
      slot: r.slot,
      tier: r.tier,
      equipment: r.equipment,
      message: `${SMITH_THANKS} (${equipmentName(r.slot, r.tier)})`,
    } satisfies SmithResultEvent);
  }
  /** 업데이트 25-B: 구리·철 도구·장식물 하나 만들기 */
  async make(client: Client, player: PlayerState, msg: SmithMakeMessage): Promise<void> {
    const fail = (code: string, message: string) =>
      client.send(EVENT.SMITH_MAKE_RESULT, { ok: false, requestId: msg.requestId, code, message } satisfies SmithMakeResultEvent);

    const why = this.blocked(player);
    if (why) return fail('not_allowed', why);
    const def = getOreCraft(msg.itemId);
    if (!def) return fail('unknown_item', ERRORS.unknown_item);
    if (isToolId(def.id) && hasTool(player.tools, def.id)) return fail('already_have', ERRORS.already_have);

    const userId = player.userId;
    if (this.pending.has(userId)) return fail('busy', '앞의 요청을 처리하는 중이에요.');
    this.pending.add(userId);
    let r;
    try {
      r = await this.host.repo.make(userId, this.host.villageId, msg.requestId, def.id);
    } catch (e) {
      console.error(`[village ${this.host.villageId}] 도구 만들기 저장 실패:`, e);
      return fail('save_failed', '저장하지 못했어요. 재료는 그대로예요. 잠시 후 다시 해 주세요.');
    } finally {
      this.pending.delete(userId);
    }
    if (!r.ok) return fail(r.code, r.code === 'not_enough_items' ? MAKE_ITEMS_SHORT : (ERRORS[r.code] ?? '만들지 못했어요.'));

    this.host.applyEquipment(userId, r.equipment);
    this.host.sendProgress(userId, r.progress);
    const where = def.kind === 'decoration' ? ' 가방의 장식물에서 마을에 놓아 보세요.' : ' 가지고만 있으면 효과가 나요.';
    client.send(EVENT.SMITH_MAKE_RESULT, {
      ok: true,
      requestId: msg.requestId,
      itemId: def.id,
      equipment: r.equipment,
      message: `${ORE_CRAFT_THANKS} (${def.emoji} ${withJosa(def.name, '을/를')} 만들었어요!${where})`,
    } satisfies SmithMakeResultEvent);
  }

  /** 업데이트 23-D: 다이아 칼 강화 한 번 */
  async enhance(client: Client, player: PlayerState, msg: SwordEnhanceMessage): Promise<void> {
    const fail = (code: string, message: string) =>
      client.send(EVENT.ENHANCE_RESULT, { ok: false, requestId: msg.requestId, code, message } satisfies EnhanceResultEvent);

    const why = this.blocked(player);
    if (why) return fail('not_allowed', why);
    if (player.weaponTier !== 5) return fail('not_diamond', ERRORS.not_diamond);
    const fromPlus = toWeaponPlus(player.weaponPlus);
    if (fromPlus >= MAX_PLUS) return fail('max_plus', ERRORS.max_plus);
    if (!canEnhance(player.weaponTier, fromPlus)) return fail('bad_request', ERRORS.bad_request);

    const userId = player.userId;
    const now = (this.host.now ?? Date.now)();
    const last = this.lastEnhance.get(userId);
    if (last !== undefined && now - last < ENHANCE_COOLDOWN_MS) return fail('cooldown', '망치를 식히는 중이에요. 조금만 기다려 주세요.');
    if (this.pending.has(userId)) return fail('busy', '앞의 요청을 처리하는 중이에요.');
    // 굴림은 서버가 지금 수치로 (클라가 보낸 결과·확률은 없다)
    const success = rollEnhance(fromPlus, this.host.random ?? Math.random);
    this.pending.add(userId);
    this.lastEnhance.set(userId, now);
    let r;
    try {
      r = await this.host.repo.enhance(userId, this.host.villageId, msg.requestId, fromPlus, success);
    } catch (e) {
      console.error(`[village ${this.host.villageId}] 칼 강화 저장 실패:`, e);
      return fail('save_failed', '저장하지 못했어요. 재료와 칼은 그대로예요. 잠시 후 다시 해 주세요.');
    } finally {
      this.pending.delete(userId);
    }
    if (!r.ok) return fail(r.code, r.code === 'not_enough_items' ? ENHANCE_ITEMS_SHORT : (ERRORS[r.code] ?? '강화하지 못했어요.'));

    this.host.applyEquipment(userId, r.equipment);
    this.host.sendProgress(userId, r.progress);
    const magicSword = r.success && r.toPlus >= MAX_PLUS && !r.duplicate;
    client.send(EVENT.ENHANCE_RESULT, {
      ok: true,
      requestId: msg.requestId,
      success: r.success,
      fromPlus: r.fromPlus,
      toPlus: r.toPlus,
      equipment: r.equipment,
      message: r.success ? enhanceSuccessMessage(r.toPlus) : enhanceFailMessage(r.fromPlus, r.toPlus),
      ...(magicSword ? { magicSword: true } : {}),
    } satisfies EnhanceResultEvent);
    if (magicSword) this.host.announceMagicSword?.(client.sessionId, player);
  }
}

function toTier(n: number): Equipment['weapon'] {
  return (isEquipmentTier(n) ? n : 0) as Equipment['weapon'];
}
