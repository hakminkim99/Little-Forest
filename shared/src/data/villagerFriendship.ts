/**
 * 업데이트 26-B: 주민 친밀도 — 단계 · 점수 · 좋아하는 선물 · 단계 보상 (서버·클라 공용).
 *
 * - 이야기(+2, 하루 1번)·선물(+5/+2, 하루 1번)·오늘의 부탁(+4)·이야기 퀘스트(+10)로 ♥ 가 오른다. 내려가지 않는다.
 * - 점수는 사용자 + 마을 + 주민마다 (villager_friendship.points). 단계 보상은 계정마다 주민·단계별로 한 번
 *   (마을을 새로 만들어 또 받을 수 없게).
 * - 하루 = 한국 시간 자정 (lf_daily_today). `visits`(만난 횟수)는 말을 걸 때마다 늘어나므로 점수로 쓰지 않는다.
 * - 한도·차감·보상의 최종 판단은 DB(supabase/migrations/20270118000000_villager_friendship_points.sql)가 한다.
 *   단계·점수·좋아하는 것·줄 수 없는 것은 DB 와 같아야 한다 (server/src/db/friendshipRepo.test.ts).
 * - 싫어하는 선물이나 점수가 깎이는 일은 없다.
 */
import { heartsOf, levelOf, progressOf, type AffinityProgress } from './affinity';
import { isCollectibleId, type CollectibleId, type Reward } from './items';
import type { VillagerId } from './villagers';

/** 이 점수 이상이면 그 단계 (♥ 1~5) */
export const FRIEND_LEVELS = [0, 15, 45, 100, 200] as const;
export const MAX_FRIEND_LEVEL = FRIEND_LEVELS.length;

export const FRIEND_TALK_GAIN = 2;
export const FRIEND_GIFT_GAIN = { love: 5, ok: 2 } as const;
export const FRIEND_DAILY_GAIN = 4;
export const FRIEND_QUEST_GAIN = 10;

export function friendLevel(points: number): number {
  return levelOf(FRIEND_LEVELS, points);
}
export function friendProgress(points: number): AffinityProgress {
  return progressOf(FRIEND_LEVELS, points);
}
export function friendHearts(level: number): string {
  return heartsOf(level, MAX_FRIEND_LEVEL);
}

// ───────────── 선물 ─────────────

/** 주민마다 좋아하는 것 (어느 계절에나 구할 수 있는 것을 2가지 이상 넣는다) */
export const VILLAGER_FAVORITES: Record<VillagerId, readonly CollectibleId[]> = {
  momo: ['carrot', 'tulip', 'sunflower', 'berry_cake'],
  gomdol: ['raspberry_jam', 'pumpkin_porridge', 'sunflower', 'apple_bread'],
  yeoul: ['koi', 'minnow', 'grilled_fish', 'apple'],
  naru: ['crucian', 'sweetfish', 'fish_soup', 'cosmos'],
  bori: ['pinecone', 'mushroom', 'wildflower', 'maple_leaf'],
  pogeun: ['peach', 'lemon', 'apple_bread', 'daisy'],
  hodu: ['copper_ore', 'gold_ore', 'rice_ball', 'tomato_soup'],
  coco: ['clover', 'peach', 'cosmos', 'pumpkin_porridge'],
  lulu: ['wildflower', 'lemonade', 'carrot', 'yellow_butterfly'],
  mango: ['apple', 'raspberry', 'peach', 'fruit_punch'],
  ttukttak: ['branch', 'iron_ore', 'coal', 'mushroom_saute'],
  duri: ['berry_cake', 'raspberry', 'cricket', 'firefly'],
};

/** 가방에 있어도 주민에게 줄 수 없는 것 (돈처럼 쓰거나 아주 귀한 것) */
export const VILLAGER_GIFT_BLOCKED: readonly CollectibleId[] = ['silver_coin', 'diamond'];

export function isVillagerGiftItem(itemId: unknown): itemId is CollectibleId {
  return isCollectibleId(itemId) && !VILLAGER_GIFT_BLOCKED.includes(itemId);
}
export function isVillagerFavorite(villagerId: VillagerId, itemId: string): boolean {
  return (VILLAGER_FAVORITES[villagerId] as readonly string[]).includes(itemId);
}

// ───────────── 단계 보상 ─────────────

/** 보상이 있는 단계 (♥2 새 인사 · ♥3 작은 선물 · ♥4 속 이야기 · ♥5 칭호와 도토리) */
export const FRIEND_REWARD_LEVELS = [2, 3, 4, 5] as const;
export const FRIEND_MAX_ACORNS = 50;

/** ♥3 이 되면 주는 작은 선물 */
export const FRIEND_GIFTS: Record<VillagerId, Reward['items']> = {
  momo: [{ itemId: 'daisy', quantity: 3 }, { itemId: 'carrot_seed', quantity: 2 }],
  gomdol: [{ itemId: 'flower_seed', quantity: 5 }],
  yeoul: [{ itemId: 'minnow', quantity: 3 }, { itemId: 'crucian', quantity: 1 }],
  naru: [{ itemId: 'rice_ball', quantity: 2 }],
  bori: [{ itemId: 'pinecone', quantity: 2 }, { itemId: 'mushroom', quantity: 3 }],
  pogeun: [{ itemId: 'flour', quantity: 2 }, { itemId: 'sugar', quantity: 2 }],
  hodu: [{ itemId: 'copper_ore', quantity: 3 }],
  coco: [{ itemId: 'clover', quantity: 2 }],
  lulu: [{ itemId: 'lemonade', quantity: 2 }],
  mango: [{ itemId: 'apple', quantity: 5 }],
  ttukttak: [{ itemId: 'iron_ore', quantity: 2 }, { itemId: 'whetstone', quantity: 1 }],
  duri: [{ itemId: 'raspberry', quantity: 5 }],
};

export interface FriendTitleDef {
  id: string;
  villagerId: VillagerId;
  title: string;
  emoji: string;
}
const friendTitle = (villagerId: VillagerId, title: string, emoji: string): FriendTitleDef => ({ id: `friend_${villagerId}`, villagerId, title, emoji });

/** ♥5 칭호. 도감 보상과 같은 곳(collection_reward_claims)에 기록되고, 달기도 같은 기능을 쓴다 */
export const FRIEND_TITLES: readonly FriendTitleDef[] = [
  friendTitle('momo', '모모의 단짝', '🐰'),
  friendTitle('gomdol', '텃밭 꿀친구', '🐻'),
  friendTitle('yeoul', '여울의 장난 짝꿍', '🦊'),
  friendTitle('naru', '나루의 산책 친구', '🐱'),
  friendTitle('bori', '보리의 보물 친구', '🐿️'),
  friendTitle('pogeun', '포근한 단골손님', '🦝'),
  friendTitle('hodu', '호두의 용감한 친구', '🐯'),
  friendTitle('coco', '옛이야기 친구', '🐘'),
  friendTitle('lulu', '통통 배달 짝꿍', '🦘'),
  friendTitle('mango', '과일 탐험 짝꿍', '🐵'),
  friendTitle('ttukttak', '대장장이의 벗', '🦫'),
  friendTitle('duri', '숨바꼭질 단짝', '🙈'),
];
export function friendTitleOf(villagerId: VillagerId): FriendTitleDef {
  return FRIEND_TITLES.find((t) => t.villagerId === villagerId)!;
}

/** 이 단계에서 받는 물건과 칭호 (♥2·♥4 는 대사라서 비어 있다) */
export function friendLevelReward(villagerId: VillagerId, level: number): { reward: Reward | null; titleId: string | null } {
  if (level === 3) return { reward: { items: [...FRIEND_GIFTS[villagerId]], currency: 0 }, titleId: null };
  if (level === 5) return { reward: { items: [], currency: FRIEND_MAX_ACORNS }, titleId: friendTitleOf(villagerId).id };
  return { reward: null, titleId: null };
}

// ───────────── 상태 ─────────────

/** 한 주민과 나 사이 (서버가 보낸 값. 만난 적 없는 주민은 목록에 없다 → 0점) */
export interface VillagerFriend {
  villagerId: VillagerId;
  points: number;
  /** 마지막으로 이야기 점수·선물 점수를 받은 날 (YYYY-MM-DD, 한국 시간. 없으면 null) */
  talkDay: string | null;
  giftDay: string | null;
  /** 알아낸 좋아하는 것 */
  found: CollectibleId[];
  /** 받은 단계 보상 (계정 전체) */
  claimed: number[];
}

export function emptyFriend(villagerId: VillagerId): VillagerFriend {
  return { villagerId, points: 0, talkDay: null, giftDay: null, found: [], claimed: [] };
}

export const FRIEND_TEXT = {
  blocked: '그건 선물할 수 없어요.',
  giftedToday: '오늘은 이미 선물했어요. 내일 또 주세요! 🎁',
  pending: '앞의 선물을 건네는 중이에요.',
  unavailable: '지금은 선물할 수 없어요.',
  saveFailed: '선물을 건네지 못했어요. 물건은 그대로 있어요. 잠시 후 다시 해 주세요.',
} as const;
