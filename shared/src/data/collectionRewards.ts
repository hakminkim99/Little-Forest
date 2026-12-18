/**
 * 업데이트 10: 도감 보상과 칭호.
 *
 * - 도감에 모은 종류가 조건을 채우면 보상(도토리·은색 동전)과 칭호를 한 번 받는다. 칭호 id = 보상 id.
 * - 조건은 두 가지: 아무 종류나 N 가지 (items 없음) / 정해진 묶음(꽃·물고기·광석·과일·요리·전부)을 모두.
 * - 받았는지·조건을 채웠는지의 최종 판단은 DB(lf_collection_claim)가 도감 표로 한다. DB 의 표
 *   (public.collection_rewards · collection_reward_items, 20261229000000_cooking_collection_titles.sql)는
 *   이 파일과 정확히 같아야 한다 (테스트로 확인).
 * - 받은 칭호 중 하나를 골라 이름표 위에 단다 (PlayerState.title → 모두에게 보인다).
 */
import { COLLECTIBLES, type CollectibleCategory, type CollectibleId } from './items';

export interface CollectionRewardDef {
  id: string;
  /** 칭호 (이름표 위에 보이는 글자) */
  title: string;
  emoji: string;
  /** 조건 설명 */
  goal: string;
  /** 정해진 묶음 (없으면 아무 종류나) */
  items?: readonly CollectibleId[];
  /** 모아야 하는 종류 수 (items 가 있으면 그 묶음의 크기) */
  needCount: number;
  acorns: number;
  coins: number;
}

const idsOf = (category: CollectibleCategory): CollectibleId[] => COLLECTIBLES.filter((c) => c.category === category).map((c) => c.id);
const ALL_IDS: CollectibleId[] = COLLECTIBLES.map((c) => c.id);

function bundle(id: string, title: string, emoji: string, goal: string, items: readonly CollectibleId[], acorns: number, coins: number): CollectionRewardDef {
  return { id, title, emoji, goal, items, needCount: items.length, acorns, coins };
}

export const COLLECTION_REWARDS: readonly CollectionRewardDef[] = [
  { id: 'sprout_collector', title: '새싹 수집가', emoji: '🌱', goal: '도감 5종 모으기', needCount: 5, acorns: 30, coins: 0 },
  { id: 'forest_recorder', title: '숲의 기록가', emoji: '📖', goal: '도감 15종 모으기', needCount: 15, acorns: 80, coins: 5 },
  { id: 'forest_scholar', title: '작은 숲 박사', emoji: '🎓', goal: '도감 25종 모으기', needCount: 25, acorns: 150, coins: 10 },
  bundle('flower_fairy', '꽃밭 요정', '🌷', '꽃 5종 모두 모으기', idsOf('flower'), 60, 0),
  bundle('pond_friend', '연못의 친구', '🎣', '물고기 3종 모두 낚기', idsOf('fish'), 60, 3),
  bundle('fruit_basket', '과일 바구니', '🧺', '과일 4종 모두 모으기', idsOf('fruit'), 60, 3),
  bundle('shiny_miner', '반짝반짝 광부', '💎', '광석 6종 모두 캐기', idsOf('ore'), 100, 5),
  bundle('forest_chef', '작은 숲 셰프', '🧑‍🍳', `요리 ${idsOf('dish').length}종 모두 만들기`, idsOf('dish'), 150, 10),
  bundle('forest_legend', '작은 숲의 전설', '👑', `도감 ${ALL_IDS.length}종 모두 모으기`, ALL_IDS, 500, 30),
];

export type CollectionRewardId = string;
export const COLLECTION_REWARD_IDS: readonly string[] = COLLECTION_REWARDS.map((r) => r.id);

export function isCollectionRewardId(v: unknown): v is CollectionRewardId {
  return typeof v === 'string' && COLLECTION_REWARD_IDS.includes(v);
}

export function getCollectionReward(id: string): CollectionRewardDef | undefined {
  return COLLECTION_REWARDS.find((r) => r.id === id);
}

/** 칭호를 이름표에 쓰는 모양: "🌱 새싹 수집가" (모르는 id 면 '') */
export function titleLabel(id: string | null | undefined): string {
  if (!id) return '';
  const r = getCollectionReward(id);
  return r ? `${r.emoji} ${r.title}` : '';
}

/** 지금 도감으로 이 보상 조건을 얼마나 채웠는지 (화면 표시용. 최종 판단은 DB) */
export function collectionRewardProgress(reward: CollectionRewardDef, collected: Iterable<string>): { have: number; need: number; done: boolean } {
  const set = new Set(collected);
  const have = reward.items ? reward.items.filter((id) => set.has(id)).length : set.size;
  return { have: Math.min(have, reward.needCount), need: reward.needCount, done: have >= reward.needCount };
}
