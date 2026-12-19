/**
 * 업데이트 22-A: 옷 가게·옷 입기 창의 화면 계산 (순수 함수 — 테스트하기 쉽게).
 * 보여 주기만 한다. 실제로 살 수 있는지·입을 수 있는지는 서버·DB 가 다시 확인한다.
 */
import { OUTFIT_SLOTS, canWearOutfit, getOutfit, outfitsOfSlot, type OutfitDef, type OutfitSlot, type OutfitState } from '@little-forest/shared';

export type OutfitShopStatus = 'free' | 'owned' | 'buyable' | 'short';

export interface OutfitShopRow {
  def: OutfitDef;
  status: OutfitShopStatus;
  /** 버튼·이름 옆에 쓸 짧은 글 */
  label: string;
}

/** 가게 한 줄: 무료(처음부터 가짐) · 가짐 · 살 수 있음 · 도토리 모자람 */
export function outfitShopRow(def: OutfitDef, owned: readonly string[], currency: number | null): OutfitShopRow {
  if (def.price === 0) return { def, status: 'free', label: '처음부터 가짐' };
  if (owned.includes(def.id)) return { def, status: 'owned', label: '가짐' };
  if (currency !== null && currency < def.price) return { def, status: 'short', label: `🌰 ${def.price}` };
  return { def, status: 'buyable', label: `🌰 ${def.price}` };
}

export function outfitShopRows(slot: OutfitSlot, owned: readonly string[], currency: number | null): OutfitShopRow[] {
  return outfitsOfSlot(slot).map((def) => outfitShopRow(def, owned, currency));
}

/** 옷 입기 창에서 고를 수 있는 옷 (무료 + 산 것) */
export function wearableOutfits(slot: OutfitSlot, owned: readonly string[]): OutfitDef[] {
  return outfitsOfSlot(slot).filter((d) => canWearOutfit(d.id, owned));
}

/** 미리보기: 지금 옷에 고른 옷 하나를 그 칸에 입혀 본 모습 (고른 것이 없으면 그대로) */
export function previewOutfit(current: OutfitState, tryId: string | null): OutfitState {
  const def = tryId ? getOutfit(tryId) : undefined;
  if (!def) return current;
  return { ...current, [def.slot]: def.id };
}

/** 입기 창에서 고른 것이 지금 입은 것과 다른가 (입기 버튼 켜기) */
export function outfitChanged(a: OutfitState, b: OutfitState): boolean {
  return OUTFIT_SLOTS.some((s) => a[s] !== b[s]);
}

/** 이름 한 줄 ("👒 밀짚모자 · 👕 줄무늬 티", 아무것도 없으면 "옷 없음") */
export function outfitSummary(o: OutfitState): string {
  const parts = OUTFIT_SLOTS.map((s) => getOutfit(o[s])).filter((d): d is OutfitDef => !!d).map((d) => `${d.emoji} ${d.name}`);
  return parts.length ? parts.join(' · ') : '옷 없음';
}
