/**
 * 업데이트 23-D: 다이아몬드 칼 강화 (+1 ~ +10) · 마검.
 *
 * - 칼 등급 5(다이아몬드)일 때만 강화한다. 갑옷·다른 등급은 안 된다.
 * - 강화할 때마다 다이아몬드와 은색 동전이 든다. 실패해도 재료는 든다.
 * - 실패하면 지금 수치에서 한 단계 내려간다. 단 +0·+1 에서는 내려가지 않는다. 칼(등급 5) 자체는 절대 사라지지 않는다.
 * - +10 은 "마검" — 모양이 바뀌고 공격력이 조금 더 오르며 회오리 베기 범위가 조금 넓어진다.
 * - 비용·확률은 DB 표 enhance_costs 와 똑같아야 한다 (server/src/db/swordEnhance.test.ts 에서 확인).
 *   성공·실패는 언제나 서버가 굴린다 (클라가 보낸 수치·결과·확률은 읽지 않는다).
 *
 * 수치는 사용자 요청으로 문서 예시에서 바꿨다: 은색 동전 20·30·40·50·60·70·80·90·100·120,
 * 성공 확률은 처음 90% 에서 마지막(+9→+10) 60% 까지 고르게 내려간다.
 */
import type { CollectibleId } from './items';

/** 강화할 수 있는 칼 등급 (다이아몬드) */
export const ENHANCE_TIER = 5;
export const MAX_PLUS = 10;

export interface EnhanceCost {
  /** 올라갈 수치 (지금 +n → toPlus = n+1) */
  toPlus: number;
  diamonds: number;
  coins: number;
  /** 성공 확률 (천분율, 900 = 90%) */
  successPermille: number;
}

const COINS = [20, 30, 40, 50, 60, 70, 80, 90, 100, 120] as const;
const SUCCESS = [900, 870, 830, 800, 770, 730, 700, 670, 630, 600] as const;

export const ENHANCE_COSTS: readonly EnhanceCost[] = COINS.map((coins, i) => ({
  toPlus: i + 1,
  diamonds: i + 1,
  coins,
  successPermille: SUCCESS[i],
}));

/** 서버·DB 에서 온 값을 안전한 강화 수치로 (이상하면 0) */
export function toWeaponPlus(v: unknown): number {
  return Number.isInteger(v) && (v as number) >= 0 && (v as number) <= MAX_PLUS ? (v as number) : 0;
}

/** 지금 +plus 에서 한 번 강화하는 비용 (+10 이면 null) */
export function enhanceCost(plus: number): EnhanceCost | null {
  return ENHANCE_COSTS[plus] ?? null;
}

/** 실패하면 몇이 되는지: +0·+1 은 그대로, 그 위는 한 단계 아래 */
export function failPlus(plus: number): number {
  return plus <= 1 ? plus : plus - 1;
}

/** 강화할 수 있는 칼인지 (다이아몬드 칼이고 +10 이 아님) */
export function canEnhance(weaponTier: number, plus: number): boolean {
  return weaponTier === ENHANCE_TIER && toWeaponPlus(plus) < MAX_PLUS;
}

/** 굴림: random() < 성공 확률이면 성공. 서버가 random 을 넣는다 (테스트는 고정값) */
export function rollEnhance(plus: number, random: () => number): boolean {
  const cost = enhanceCost(plus);
  if (!cost) return false;
  return random() * 1000 < cost.successPermille;
}

/** 굴림 결과로 정해지는 다음 수치 */
export function enhanceOutcome(plus: number, success: boolean): number {
  return success ? Math.min(MAX_PLUS, plus + 1) : failPlus(plus);
}

export function isMagicSword(weaponTier: number, plus: number): boolean {
  return weaponTier === ENHANCE_TIER && plus >= MAX_PLUS;
}

export const MAGIC_SWORD_NAME = '마검 별가름';
/** 강화 한 단계마다 오르는 공격력 / 마검이 되면 더 오르는 공격력 */
export const ENHANCE_ATTACK_PER_PLUS = 2;
export const MAGIC_SWORD_ATTACK_BONUS = 6;
/** 마검의 회오리 베기 범위 배율 */
export const MAGIC_SWORD_WHIRL_SCALE = 1.15;

/** 강화로 더해지는 공격력 (다이아 칼이 아니거나 +0 이면 0 → 지금과 똑같다) */
export function enhanceAttackBonus(weaponTier: number, plus: number): number {
  if (weaponTier !== ENHANCE_TIER) return 0;
  const p = toWeaponPlus(plus);
  return p * ENHANCE_ATTACK_PER_PLUS + (p >= MAX_PLUS ? MAGIC_SWORD_ATTACK_BONUS : 0);
}

/** 칼 이름: "다이아몬드 칼 +7", +10 은 마검 이름 */
export function weaponPlusName(baseName: string, weaponTier: number, plus: number): string {
  if (isMagicSword(weaponTier, plus)) return MAGIC_SWORD_NAME;
  const p = weaponTier === ENHANCE_TIER ? toWeaponPlus(plus) : 0;
  return p > 0 ? `${baseName} +${p}` : baseName;
}

/** 강화 재료 목록 (다이아몬드 · 은색 동전) */
export function enhanceCostItems(cost: EnhanceCost): { itemId: CollectibleId; quantity: number }[] {
  return [
    { itemId: 'diamond', quantity: cost.diamonds },
    { itemId: 'silver_coin', quantity: cost.coins },
  ];
}

/**
 * +0 에서 +10 까지 가는 데 드는 평균 재료 (실패해서 내려가는 것까지 포함한 기대값).
 * E[n] = 비용[n] + p·E[n+1] + (1−p)·E[실패(n)] 를 되풀이해서 푼다 (수렴할 때까지).
 * 지금 표로 약 💎 126 · 🪙 1490 (실패가 없으면 💎 55 · 🪙 660).
 */
export function expectedCostToMax(from = 0): { diamonds: number; coins: number } {
  const solve = (pick: (c: EnhanceCost) => number) => {
    const e = new Array<number>(MAX_PLUS + 1).fill(0);
    for (let iter = 0; iter < 5000; iter++) {
      let delta = 0;
      for (let n = MAX_PLUS - 1; n >= 0; n--) {
        const c = ENHANCE_COSTS[n];
        const p = c.successPermille / 1000;
        const v = pick(c) + p * e[n + 1] + (1 - p) * e[failPlus(n)];
        delta = Math.max(delta, Math.abs(v - e[n]));
        e[n] = v;
      }
      if (delta < 1e-9) break;
    }
    return e[Math.max(0, Math.min(MAX_PLUS, from))];
  };
  return { diamonds: solve((c) => c.diamonds), coins: solve((c) => c.coins) };
}

export const ENHANCE_COOLDOWN_MS = 1500;
export const ENHANCE_FAIL_LINE = '흠… 다음엔 될 거다.';
export const ENHANCE_WARNING = '실패하면 한 단계 내려가요';

export function enhanceSuccessMessage(toPlus: number): string {
  return toPlus >= MAX_PLUS ? `✨ 땅! ${MAGIC_SWORD_NAME}이 태어났어요!` : `땅! +${toPlus} 이 되었어요 ✨`;
}
export function enhanceFailMessage(fromPlus: number, toPlus: number): string {
  return toPlus === fromPlus ? `앗… +${toPlus} 그대로예요. ${ENHANCE_FAIL_LINE}` : `앗… +${toPlus} 로 내려갔어요. ${ENHANCE_FAIL_LINE}`;
}
export function magicSwordNotice(name: string): string {
  return `✨ ${name}님의 칼이 마검이 되었어요!`;
}
