/**
 * 업데이트 22-A: 옷 가게·옷 입기 창의 화면 계산 (순수 함수 — 테스트하기 쉽게).
 * 보여 주기만 한다. 실제로 살 수 있는지·입을 수 있는지는 서버·DB 가 다시 확인한다.
 */
import { OUTFIT_SLOTS, canWearOutfit, getOutfit, isOnSale, outfitsOfSlot, type OutfitDef, type OutfitSlot, type OutfitState } from '@little-forest/shared';

/** offSale: 업데이트 23-A — 판매 기간이 아니다 (크리스마스 옷 등) */
export type OutfitShopStatus = 'free' | 'owned' | 'buyable' | 'short' | 'offSale';

export interface OutfitShopRow {
  def: OutfitDef;
  status: OutfitShopStatus;
  /** 버튼·이름 옆에 쓸 짧은 글 */
  label: string;
}

/** 가게 한 줄: 무료(처음부터 가짐) · 가짐 · 기간 아님 · 살 수 있음 · 도토리 모자람. nowMs 는 서버 시각 (없으면 기간을 보지 않는다) */
export function outfitShopRow(def: OutfitDef, owned: readonly string[], currency: number | null, nowMs?: number): OutfitShopRow {
  if (def.price === 0) return { def, status: 'free', label: '처음부터 가짐' };
  if (owned.includes(def.id)) return { def, status: 'owned', label: '가짐' };
  if (nowMs !== undefined && !isOnSale(def, nowMs)) return { def, status: 'offSale', label: `${def.group ? '🎄 ' + def.group : '다음'}에 다시 만나요` };
  if (currency !== null && currency < def.price) return { def, status: 'short', label: `🌰 ${def.price}` };
  return { def, status: 'buyable', label: `🌰 ${def.price}` };
}

/** 칸의 가게 줄. 업데이트 23-A: 지금 파는 기간 한정 옷(크리스마스)은 맨 위, 기간이 지난 옷은 맨 아래 */
export function outfitShopRows(slot: OutfitSlot, owned: readonly string[], currency: number | null, nowMs?: number): OutfitShopRow[] {
  const rank = (r: OutfitShopRow) => (r.def.sale ? (r.status === 'offSale' ? 2 : 0) : 1);
  return outfitsOfSlot(slot)
    .map((def) => outfitShopRow(def, owned, currency, nowMs))
    .map((r, i) => ({ r, i }))
    .sort((a, b) => rank(a.r) - rank(b.r) || a.i - b.i)
    .map(({ r }) => r);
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
