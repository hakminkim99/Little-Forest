/**
 * 업데이트 1: 광장 분수에 은색 동전 던지기 (소원 빌기).
 * 거리·쿨다운·멘트·"분수의 선물" 확률은 여기 한 곳에 두고, 판단은 모두 서버가 한다.
 * 동전 차감과 선물 지급은 DB 함수 한 트랜잭션 (사건 id 로 두 번 차감되지 않는다).
 * 업데이트 24-C: 쿨타임 1분, 선물 = 다이아 5% · 아무 아이템 45% · 꽝 50%. DB 는 새 함수 lf_throw_coin2
 *   (예전 lf_throw_coin 은 'none'·'acorn'·'clover' 만 받아서 DB 에 그대로 두고, 서버는 더 쓰지 않는다).
 */
import { PLAZA } from '../world/layout';
import type { Random } from './activities';
import { CURRENCY, getCollectible, type CollectibleId, type Reward } from './items';

export const SILVER_COIN_ITEM = 'silver_coin';

export const WISH = {
  /** 분수 중심에서 이 거리 사이에 서 있어야 던질 수 있다 (분수 반지름 + 0.3 ~ + 2.0) */
  minDist: PLAZA.fountainRadius + 0.3,
  maxDist: PLAZA.fountainRadius + 2.0,
  /** 연속으로 던지려면 이만큼 기다린다 (사람별, 서버 시계). 업데이트 24-C: 3초 → 1분 */
  cooldownMs: 60_000,
  /**
   * DB 가 다시 확인하는 쿨타임 (서버를 다시 켜도 분당 한 번). 서버·DB 시계 차이를 감안해 2초 짧게 —
   * supabase/migrations/20270115000000_wish_gifts.sql 의 lf_throw_coin2 와 같은 값 (테스트로 확인)
   */
  dbCooldownMs: 58_000,
  /** 던지는 동작 시간 */
  actionMs: 2000,
} as const;

/** 업데이트 24-C: "분수의 선물" 확률 (합 100% = 다이아 + 아이템 + 꽝) */
export const WISH_GIFT = {
  /** 💎 다이아몬드 1개 */
  diamondChance: 0.05,
  /** 아무 아이템 (WISH_GIFT_ITEMS 중 하나) */
  itemChance: 0.45,
  // 나머지 50% 는 꽝 (멘트만)
} as const;

/**
 * 업데이트 24-C: "아무 아이템" 표 — 같은 확률로 하나를 고르고, 개수는 범위 안에서 굴린다.
 * 가방에 들어가는 평범한 것들만. 다이아·은색 동전·금 광석·옷·한정품·씨앗·요리·장비 재료 희귀품은 넣지 않는다.
 * itemId 'acorn' = 도토리 묶음 (화폐로 지급). DB 의 wish_gift_items 표와 같아야 한다 (테스트로 확인).
 */
export const WISH_GIFT_ITEMS: readonly { itemId: CollectibleId | typeof CURRENCY.id; min: number; max: number }[] = [
  // 과일
  { itemId: 'apple', min: 1, max: 3 },
  { itemId: 'raspberry', min: 1, max: 3 },
  { itemId: 'peach', min: 1, max: 2 },
  { itemId: 'lemon', min: 1, max: 2 },
  // 자연
  { itemId: 'mushroom', min: 1, max: 3 },
  { itemId: 'branch', min: 1, max: 3 },
  { itemId: 'pinecone', min: 1, max: 2 },
  { itemId: 'shell', min: 1, max: 2 },
  { itemId: 'clover', min: 1, max: 1 },
  // 물고기
  { itemId: 'minnow', min: 1, max: 2 },
  { itemId: 'crucian', min: 1, max: 1 },
  // 벌레
  { itemId: 'ladybug', min: 1, max: 1 },
  { itemId: 'caterpillar', min: 1, max: 1 },
  // 광석
  { itemId: 'stone', min: 1, max: 3 },
  { itemId: 'coal', min: 1, max: 3 },
  { itemId: 'copper_ore', min: 1, max: 2 },
  { itemId: 'iron_ore', min: 1, max: 2 },
  // 도토리 묶음 (예전 선물과 같은 3~8)
  { itemId: CURRENCY.id, min: 3, max: 8 },
];

/** 분수 가운데 */
export const FOUNTAIN = { x: PLAZA.x, z: PLAZA.z } as const;

/** 여기에서 분수에 동전을 던질 수 있는지 (서버·클라 같은 규칙) */
export function canThrowCoinFrom(x: number, z: number): boolean {
  const d = Math.hypot(x - FOUNTAIN.x, z - FOUNTAIN.z);
  return d >= WISH.minDist && d <= WISH.maxDist;
}

/** 동전을 던질 때 나오는 멘트 (서버가 하나를 무작위로 고른다) */
export const WISH_LINES = [
  '퐁! 은색 동전이 반짝이며 가라앉았어요. 소원이 이루어지길…✨',
  '분수가 살랑 물방울을 튀겼어요. 소원을 들은 것 같아요!',
  '오늘도 행복한 하루가 되게 해 주세요… 🙏',
  '은색 동전이 물속에서 별처럼 반짝여요.',
  '좋은 친구들을 많이 만나게 해 주세요!',
  '쪼르르… 분수가 대답하듯 노래해요.',
  '내일은 비단잉어를 낚게 해 주세요! 🎏',
  '숲속 모두가 건강하길!',
  '도토리가 주렁주렁 열리게 해 주세요! 🌰',
] as const;

export const NO_COIN_MESSAGE = '은색 동전이 없어요. 집 안을 찾아보세요!';

export type WishGift =
  | { kind: 'none' }
  | { kind: 'diamond' }
  | { kind: 'item'; itemId: CollectibleId; quantity: number }
  | { kind: 'acorn'; amount: number };

/** [0, 1) 로 눌러 둔 무작위 값 (주입한 random 이 범위를 벗어나도 안전하게) */
function unit(random: Random): number {
  return Math.min(Math.max(random(), 0), 0.999999);
}

/** 분수의 선물 (업데이트 24-C): 다이아 5% · 아무 아이템 45% · 꽝 50% */
export function rollWishGift(random: Random): WishGift {
  const r = random();
  if (r >= WISH_GIFT.diamondChance + WISH_GIFT.itemChance) return { kind: 'none' };
  if (r < WISH_GIFT.diamondChance) return { kind: 'diamond' };
  const pick = WISH_GIFT_ITEMS[Math.floor(unit(random) * WISH_GIFT_ITEMS.length)];
  const n = pick.min + Math.floor(unit(random) * (pick.max - pick.min + 1));
  const quantity = Math.min(Math.max(n, pick.min), pick.max);
  if (pick.itemId === CURRENCY.id) return { kind: 'acorn', amount: quantity };
  return { kind: 'item', itemId: pick.itemId as CollectibleId, quantity };
}

/** 선물 → 지급할 보상 (DB 함수가 같은 표로 한 번 더 확인한다) */
export function wishGiftReward(gift: WishGift): Reward {
  if (gift.kind === 'acorn') return { items: [], currency: gift.amount };
  if (gift.kind === 'diamond') return { items: [{ itemId: 'diamond', quantity: 1 }], currency: 0 };
  if (gift.kind === 'item') return { items: [{ itemId: gift.itemId, quantity: gift.quantity }], currency: 0 };
  return { items: [], currency: 0 };
}

/** 던진 뒤 멘트: 선물이 나오면 선물 멘트, 아니면 WISH_LINES 중 하나 */
export function wishMessage(gift: WishGift, random: Random): string {
  if (gift.kind === 'diamond') return '✨💎 분수가 다이아몬드를 돌려줬어요!';
  if (gift.kind === 'acorn') return `어? 분수 바닥에서 무언가 반짝여요! ${CURRENCY.emoji} ${CURRENCY.name} ${gift.amount}개를 받았어요!`;
  if (gift.kind === 'item') {
    const c = getCollectible(gift.itemId);
    return `어? 분수 바닥에서 무언가 반짝여요! ${c?.emoji ?? '🎁'} ${c?.name ?? gift.itemId} ${gift.quantity}개를 받았어요!`;
  }
  const i = Math.min(Math.floor(unit(random) * WISH_LINES.length), WISH_LINES.length - 1);
  return WISH_LINES[i];
}

/** 남은 대기 시간 → "0:42" (버튼에 보여 준다). 0 이하면 "0:00" */
export function formatWishWait(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}
