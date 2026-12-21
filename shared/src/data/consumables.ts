/**
 * 업데이트 8-4: 먹어서 HP·MP 를 채우는 과일 (복숭아 🍑 = HP, 레몬 🍋 = MP).
 * 업데이트 10: 모닥불 부엌 요리 8가지도 여기서 먹는다 (HP·MP 를 둘 다 채우는 요리는 둘 다 가득일 때만 막는다).
 * 회복량·쿨다운·거절 판단은 여기 한 곳에 두고 서버(최종 판단)와 클라(버튼·안내)가 같이 쓴다.
 * 클라는 "이걸 먹을래요"(USE_ITEM) 의도만 보내고, 회복량은 언제나 서버가 이 표로 정한다.
 */
import { getCollectible, type CollectibleId } from './items';

export interface ConsumableDef {
  hp?: number;
  mp?: number;
}

export const CONSUMABLES = {
  peach: { hp: 40 },
  lemon: { mp: 25 },
  // 업데이트 10: 모닥불 부엌 요리 (과일보다 많이 찬다 — 재료를 모아 만든 수고만큼)
  mushroom_saute: { hp: 60 },
  grilled_fish: { hp: 80 },
  fish_soup: { hp: 50, mp: 15 },
  apple_pie: { hp: 70 },
  raspberry_jam: { mp: 30 },
  lemonade: { mp: 40 },
  fruit_punch: { hp: 60, mp: 30 },
  forest_bento: { hp: 150, mp: 20 },
  // 업데이트 20-B: 도토리 실용품 (은색 동전 과일보다 조금 적게 찬다 — 편한 대신 효율은 낮다) + 새 요리 3가지
  potion_hp: { hp: 30 },
  potion_mp: { mp: 20 },
  rice_ball: { hp: 50 },
  salt_mushroom: { hp: 70 },
  apple_bread: { hp: 90 },
  berry_cake: { hp: 50, mp: 40 },
  // 업데이트 22-B: 채소 요리
  carrot_stirfry: { hp: 60 },
  tomato_soup: { hp: 60, mp: 20 },
  pumpkin_porridge: { hp: 80 },
} as const satisfies Partial<Record<CollectibleId, ConsumableDef>>;
export type ConsumableId = keyof typeof CONSUMABLES;
export const CONSUMABLE_IDS = Object.keys(CONSUMABLES) as ConsumableId[];

/**
 * 업데이트 20-B: 쓰면 한동안 힘이 세지는 아이템 (HP·MP 는 안 찬다). 효과는 서버 메모리에만 있고 저장하지 않는다
 * (접속이 끊기거나 방이 바뀌면 사라져도 된다). 1개 차감은 먹기와 같은 DB 함수(lf_use_consumable)가 한다.
 */
export const BUFF_ITEMS = {
  /** 날 세우는 숫돌: 10분 동안 공격 ×1.15 */
  whetstone: { durationMs: 10 * 60_000, attackMultiplier: 1.15 },
} as const;
export type BuffItemId = keyof typeof BUFF_ITEMS;
export const BUFF_ITEM_IDS = Object.keys(BUFF_ITEMS) as BuffItemId[];
export function isBuffItemId(v: unknown): v is BuffItemId {
  return typeof v === 'string' && Object.hasOwn(BUFF_ITEMS, v);
}
/** 먹거나 쓸 수 있는 모든 아이템 (DB consumable_items 와 같다) */
export type UsableItemId = ConsumableId | BuffItemId;
export function isUsableItemId(v: unknown): v is ConsumableId | BuffItemId {
  return isConsumableId(v) || isBuffItemId(v);
}

/** 한 번 먹고 다음에 먹을 수 있을 때까지 */
export const EAT_COOLDOWN_MS = 1000;
/** 먹는 동작(PlayerState.action = 'eat')이 보이는 시간 */
export const EAT_ACTION_MS = 900;

export const EAT_OUTSIDE_MESSAGE = '과일과 요리는 모험의 숲·수정 동굴에서 먹을 수 있어요.';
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

/** 지금 먹을 수 없으면 그 이유 (이미 가득), 먹을 수 있으면 null. HP·MP 를 둘 다 채우는 요리는 둘 다 가득일 때만 막는다 */
export function eatBlockedReason(item: ConsumableId, v: Vitals): string | null {
  const def: ConsumableDef = CONSUMABLES[item];
  const hpFull = v.hp >= v.maxHp;
  const mpFull = v.mp >= v.maxMp;
  if (def.hp && def.mp) return hpFull && mpFull ? 'HP 와 MP 가 모두 가득 차 있어요!' : null;
  if (def.hp && hpFull) return 'HP 가 가득 차 있어요!';
  if (def.mp && mpFull) return 'MP 가 가득 차 있어요!';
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
  if (item === 'lemon') return `아삭! 정신이 번쩍 🍋 MP +${gainedMp} 💙`;
  const def = getCollectible(item);
  const gains = [gainedHp > 0 ? `HP +${gainedHp} 💗` : '', gainedMp > 0 ? `MP +${gainedMp} 💙` : ''].filter(Boolean).join(' · ');
  return `맛있다! ${def?.name ?? item} ${def?.emoji ?? ''} ${gains}`.replace(/\s+/g, ' ').trim();
}
