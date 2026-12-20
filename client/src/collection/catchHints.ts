import { bugHint, fishHint, getCollectible, type CollectibleDef } from '@little-forest/shared';

/** 업데이트 22-C: 물고기·곤충의 나오는 때·곳 ("🌸 봄 · 🌙 밤 · 🌊 바다"). 그 밖의 수집품은 '' */
export function catchHint(itemId: string): string {
  return fishHint(itemId) || bugHint(itemId);
}

/**
 * 업데이트 22-C: 도감 칸 하나의 모습.
 * - 모은 것: 그림·이름 그대로
 * - 못 모은 물고기·곤충: 회색 그림자(그림을 흐리게) + "??" + 나오는 때·곳 (찾으러 갈 수 있게)
 * - 못 모은 다른 수집품: 예전처럼 ❔ · ???
 */
export function collectionCell(def: Pick<CollectibleDef, 'id' | 'name' | 'emoji' | 'description' | 'category'>, found: boolean): {
  emoji: string;
  name: string;
  hint: string;
  shadow: boolean;
  title: string;
} {
  const hint = catchHint(def.id);
  if (found) return { emoji: def.emoji, name: def.name, hint, shadow: false, title: hint ? `${def.description} (${hint})` : def.description };
  if (hint) return { emoji: def.emoji, name: '??', hint, shadow: true, title: `아직 못 만났어요 — ${hint}` };
  return { emoji: '❔', name: '???', hint: '', shadow: false, title: '아직 못 찾았어요' };
}

export function collectionCellFor(itemId: string, found: boolean) {
  const def = getCollectible(itemId);
  return def ? collectionCell(def, found) : null;
}
