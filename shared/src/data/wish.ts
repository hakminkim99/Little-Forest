/**
 * 업데이트 1: 광장 분수에 은색 동전 던지기 (소원 빌기).
 * 거리·쿨다운·멘트·"분수의 선물" 확률은 여기 한 곳에 두고, 판단은 모두 서버가 한다.
 * 동전 차감과 선물 지급은 DB 함수 lf_throw_coin 한 트랜잭션 (사건 id 로 두 번 차감되지 않는다).
 */
import { PLAZA } from '../world/layout';
import type { Random } from './activities';
import type { Reward } from './items';

export const SILVER_COIN_ITEM = 'silver_coin';

export const WISH = {
  /** 분수 중심에서 이 거리 사이에 서 있어야 던질 수 있다 (분수 반지름 + 0.3 ~ + 2.0) */
  minDist: PLAZA.fountainRadius + 0.3,
  maxDist: PLAZA.fountainRadius + 2.0,
  /** 연속으로 던지려면 이만큼 기다린다 (사람별, 서버 시계) */
  cooldownMs: 3000,
  /** 던지는 동작 시간 */
  actionMs: 2000,
  /** "분수의 선물" 확률 */
  giftChance: 0.1,
  /** 선물이 나왔을 때 네잎클로버일 확률 (나머지는 도토리) */
  cloverShare: 0.3,
  giftAcornMin: 3,
  giftAcornMax: 8,
} as const;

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

export type WishGift = { kind: 'none' } | { kind: 'acorn'; amount: number } | { kind: 'clover' };

/** 분수의 선물 (10%: 도토리 3~8개 또는 네잎클로버 1개) */
export function rollWishGift(random: Random): WishGift {
  if (random() >= WISH.giftChance) return { kind: 'none' };
  if (random() < WISH.cloverShare) return { kind: 'clover' };
  const n = WISH.giftAcornMin + Math.floor(Math.min(Math.max(random(), 0), 0.999999) * (WISH.giftAcornMax - WISH.giftAcornMin + 1));
  return { kind: 'acorn', amount: Math.min(Math.max(n, WISH.giftAcornMin), WISH.giftAcornMax) };
}

/** 선물 → 지급할 보상 (DB 함수가 같은 범위로 한 번 더 확인한다) */
export function wishGiftReward(gift: WishGift): Reward {
  if (gift.kind === 'acorn') return { items: [], currency: gift.amount };
  if (gift.kind === 'clover') return { items: [{ itemId: 'clover', quantity: 1 }], currency: 0 };
  return { items: [], currency: 0 };
}

/** 던진 뒤 멘트: 선물이 나오면 선물 멘트, 아니면 WISH_LINES 중 하나 */
export function wishMessage(gift: WishGift, random: Random): string {
  if (gift.kind === 'acorn') return `어? 분수 바닥에서 무언가 반짝여요! 🌰 도토리 ${gift.amount}개를 받았어요!`;
  if (gift.kind === 'clover') return '어? 분수 바닥에서 무언가 반짝여요! 🍀 네잎클로버를 받았어요!';
  const i = Math.min(Math.floor(Math.min(Math.max(random(), 0), 0.999999) * WISH_LINES.length), WISH_LINES.length - 1);
  return WISH_LINES[i];
}
