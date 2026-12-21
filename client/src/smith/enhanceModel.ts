import {
  ENHANCE_TIER,
  ENHANCE_WARNING,
  MAX_PLUS,
  combatStats,
  enhanceCost,
  enhanceCostItems,
  failPlus,
  getCollectible,
  toWeaponPlus,
  weaponPlusName,
  type Equipment,
} from '@little-forest/shared';

/**
 * 업데이트 23-D: 대장간 칼 탭의 "✨ 강화" 구역에 보여 줄 내용 (순수 함수 — 테스트 가능).
 * 진짜 비용·확률·성공 여부는 서버가 정한다. 여기서는 가방을 보고 미리 보여 주기만 한다.
 */
export interface EnhanceCostLine {
  itemId: string;
  name: string;
  emoji: string;
  quantity: number;
  have: number;
  enough: boolean;
}

export interface EnhanceCard {
  plus: number;
  name: string;
  attack: number;
  /** +10 이면 null (더 강화할 수 없음) */
  next: {
    toPlus: number;
    name: string;
    attack: number;
    successPct: number;
    /** "실패하면 한 단계 내려가요" / +0·+1 은 "실패해도 내려가지 않아요" */
    warning: string;
    costs: EnhanceCostLine[];
    canEnhance: boolean;
  } | null;
}

/** 다이아몬드 칼이 아니면 null (강화 구역을 그리지 않는다) */
export function enhanceCard(gear: Equipment, have: (itemId: string) => number): EnhanceCard | null {
  if (gear.weapon !== ENHANCE_TIER) return null;
  const plus = toWeaponPlus(gear.weaponPlus);
  const base = { plus, name: weaponPlusName('다이아몬드 칼', ENHANCE_TIER, plus), attack: combatStats(ENHANCE_TIER, 0, plus).attack };
  const cost = plus < MAX_PLUS ? enhanceCost(plus) : null;
  if (!cost) return { ...base, next: null };
  const costs = enhanceCostItems(cost).map((c) => {
    const def = getCollectible(c.itemId);
    const n = have(c.itemId);
    return { itemId: c.itemId, name: def?.name ?? c.itemId, emoji: def?.emoji ?? '❔', quantity: c.quantity, have: n, enough: n >= c.quantity };
  });
  return {
    ...base,
    next: {
      toPlus: cost.toPlus,
      name: weaponPlusName('다이아몬드 칼', ENHANCE_TIER, cost.toPlus),
      attack: combatStats(ENHANCE_TIER, 0, cost.toPlus).attack,
      successPct: Math.round(cost.successPermille / 10),
      warning: failPlus(plus) === plus ? '실패해도 내려가지 않아요 (재료는 들어요)' : ENHANCE_WARNING,
      costs,
      canEnhance: costs.every((c) => c.enough),
    },
  };
}
