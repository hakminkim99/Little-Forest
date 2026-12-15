/**
 * 업데이트 8-4: 먹어서 HP·MP 를 채우는 과일 (복숭아 🍑 = HP, 레몬 🍋 = MP).
 * 회복량·쿨다운·거절 판단은 여기 한 곳에 두고 서버(최종 판단)와 클라(버튼·안내)가 같이 쓴다.
 * 클라는 "이걸 먹을래요"(USE_ITEM) 의도만 보내고, 회복량은 언제나 서버가 이 표로 정한다.
 */
import type { CollectibleId } from './items';

export interface ConsumableDef {
  hp?: number;
  mp?: number;
}

export const CONSUMABLES = {
  peach: { hp: 40 },
  lemon: { mp: 25 },
} as const satisfies Partial<Record<CollectibleId, ConsumableDef>>;
export type ConsumableId = keyof typeof CONSUMABLES;
export const CONSUMABLE_IDS = Object.keys(CONSUMABLES) as ConsumableId[];

/** 한 번 먹고 다음에 먹을 수 있을 때까지 */
export const EAT_COOLDOWN_MS = 1000;
/** 먹는 동작(PlayerState.action = 'eat')이 보이는 시간 */
export const EAT_ACTION_MS = 900;

export const EAT_OUTSIDE_MESSAGE = '복숭아·레몬은 모험의 숲에서 먹을 수 있어요.';
export const EAT_FAINTED_MESSAGE = '어질어질… 깨어난 뒤에 먹어요. 💫';
export const EAT_SEATED_MESSAGE = '앉거나 누운 채로는 먹을 수 없어요.';
export const EAT_COOLDOWN_MESSAGE = '천천히 꼭꼭 씹어 먹어요. 😋';

export function isConsumableId(v: unknown): v is ConsumableId {
  return typeof v === 'string' && Object.hasOwn(CONSUMABLES, v);
}

export interface Vitals {
  hp: number;
  maxHp: number;
  mp: number;
  maxMp: number;
}

/** 지금 먹을 수 없으면 그 이유 (이미 가득), 먹을 수 있으면 null */
export function eatBlockedReason(item: ConsumableId, v: Vitals): string | null {
  const def: ConsumableDef = CONSUMABLES[item];
  if (def.hp && v.hp >= v.maxHp) return 'HP 가 가득 차 있어요!';
  if (def.mp && v.mp >= v.maxMp) return 'MP 가 가득 차 있어요!';
  return null;
}

/** 먹은 뒤의 HP·MP (최대치까지) */
export function applyConsumable(item: ConsumableId, v: Vitals): { hp: number; mp: number } {
  const def: ConsumableDef = CONSUMABLES[item];
  return {
    hp: Math.min(v.maxHp, v.hp + (def.hp ?? 0)),
    mp: Math.min(v.maxMp, v.mp + (def.mp ?? 0)),
  };
}

/** 먹은 뒤 안내 */
export function eatMessage(item: ConsumableId, gainedHp: number, gainedMp: number): string {
  if (item === 'peach') return `냠냠! 달콤한 복숭아 🍑 HP +${gainedHp} 💗`;
  return `아삭! 정신이 번쩍 🍋 MP +${gainedMp} 💙`;
}
