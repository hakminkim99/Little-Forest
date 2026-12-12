import { getCollectible } from '@little-forest/shared';

/**
 * 가방 '가방' 탭을 구역으로 나눈다 (업데이트 3-C): 광석(분류 'ore')은 아래의 '⛏️ 광석' 구역에 따로 모은다.
 * 순서는 서버가 보낸 순서 그대로. 광석이 없으면 ores 는 빈 배열 (구역을 그리지 않는다).
 */
export function splitBagSections<T extends { itemId: string }>(inventory: readonly T[]): { items: T[]; ores: T[] } {
  const items: T[] = [];
  const ores: T[] = [];
  for (const it of inventory) (getCollectible(it.itemId)?.category === 'ore' ? ores : items).push(it);
  return { items, ores };
}
