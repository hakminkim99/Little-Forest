import { describe, expect, it } from 'vitest';
import {
  ENHANCE_COSTS,
  MAX_PLUS,
  MAGIC_SWORD_NAME,
  canEnhance,
  enhanceAttackBonus,
  enhanceCost,
  enhanceCostItems,
  enhanceFailMessage,
  enhanceOutcome,
  enhanceSuccessMessage,
  expectedCostToMax,
  failPlus,
  isMagicSword,
  rollEnhance,
  toWeaponPlus,
  weaponPlusName,
} from './enhance';
import { WEAPON_ATTACK, combatStats } from './equipment';
import { WHIRL, attackTargets, combatStatsFor, whirlRadiusFor } from './combat';
import { isCollectibleId } from './items';

describe('23-D 칼 강화 표', () => {
  it('+1 ~ +10 열 단계, 다이아몬드 1~10개', () => {
    expect(ENHANCE_COSTS).toHaveLength(MAX_PLUS);
    ENHANCE_COSTS.forEach((c, i) => {
      expect(c.toPlus).toBe(i + 1);
      expect(c.diamonds).toBe(i + 1);
    });
  });
  it('은색 동전은 사용자가 정한 값, 오름차순', () => {
    expect(ENHANCE_COSTS.map((c) => c.coins)).toEqual([20, 30, 40, 50, 60, 70, 80, 90, 100, 120]);
  });
  it('성공 확률은 90% 에서 시작해 마지막 60%, 내림차순', () => {
    const ps = ENHANCE_COSTS.map((c) => c.successPermille);
    expect(ps[0]).toBe(900);
    expect(ps[MAX_PLUS - 1]).toBe(600);
    for (let i = 1; i < ps.length; i++) expect(ps[i]).toBeLessThan(ps[i - 1]);
  });
  it('재료는 실제 아이템', () => {
    for (const c of ENHANCE_COSTS) for (const it of enhanceCostItems(c)) expect(isCollectibleId(it.itemId)).toBe(true);
  });
  it('+10 이면 비용 없음', () => {
    expect(enhanceCost(MAX_PLUS)).toBeNull();
    expect(enhanceCost(0)?.toPlus).toBe(1);
  });
});

describe('실패 규칙', () => {
  it('+0·+1 은 그대로, 그 위는 한 단계 아래', () => {
    expect(failPlus(0)).toBe(0);
    expect(failPlus(1)).toBe(1);
    expect(failPlus(2)).toBe(1);
    expect(failPlus(9)).toBe(8);
    expect(enhanceOutcome(5, true)).toBe(6);
    expect(enhanceOutcome(5, false)).toBe(4);
    expect(enhanceOutcome(9, true)).toBe(10);
  });
  it('굴림은 주입한 random 으로 정해진다', () => {
    expect(rollEnhance(0, () => 0.899)).toBe(true);
    expect(rollEnhance(0, () => 0.9)).toBe(false);
    expect(rollEnhance(9, () => 0.599)).toBe(true);
    expect(rollEnhance(9, () => 0.6)).toBe(false);
    expect(rollEnhance(10, () => 0)).toBe(false);
  });
  it('다이아 칼이고 +10 이 아닐 때만 강화', () => {
    expect(canEnhance(5, 0)).toBe(true);
    expect(canEnhance(5, 9)).toBe(true);
    expect(canEnhance(5, 10)).toBe(false);
    expect(canEnhance(4, 0)).toBe(false);
    expect(toWeaponPlus(11)).toBe(0);
    expect(toWeaponPlus('3')).toBe(0);
  });
});

describe('공격력·마검', () => {
  it('강화 0 이면 지금과 똑같다', () => {
    for (let w = 0; w <= 5; w++) {
      expect(combatStats(w, 0).attack).toBe(WEAPON_ATTACK[w]);
      expect(combatStats(w, 0, 0)).toEqual(combatStats(w, 0));
      expect(combatStatsFor(w, 2)).toEqual(combatStats(w, 2));
    }
  });
  it('한 단계마다 +2, +10 은 마검 보너스까지 54', () => {
    expect(combatStats(5, 0, 7).attack).toBe(28 + 14);
    expect(combatStats(5, 0, 10).attack).toBe(54);
    expect(enhanceAttackBonus(4, 7)).toBe(0);
  });
  it('회오리 베기는 마검만 조금 넓다', () => {
    expect(whirlRadiusFor(5, 9)).toBe(WHIRL.radius);
    expect(whirlRadiusFor(5, 10)).toBeCloseTo(WHIRL.radius * 1.15);
    const far = [{ id: 'm', x: WHIRL.radius + 0.5 + 0.2, z: 0, radius: 0.5, hp: 10 }];
    const pose = { x: 0, z: 0, rotY: 0 };
    expect(attackTargets(pose, far, 'whirl')).toEqual([]);
    expect(attackTargets(pose, far, 'whirl', whirlRadiusFor(5, 10))).toEqual(['m']);
  });
  it('이름', () => {
    expect(weaponPlusName('다이아몬드 칼', 5, 0)).toBe('다이아몬드 칼');
    expect(weaponPlusName('다이아몬드 칼', 5, 7)).toBe('다이아몬드 칼 +7');
    expect(weaponPlusName('다이아몬드 칼', 5, 10)).toBe(MAGIC_SWORD_NAME);
    expect(isMagicSword(5, 10)).toBe(true);
    expect(isMagicSword(4, 10)).toBe(false);
  });
  it('문구', () => {
    expect(enhanceSuccessMessage(7)).toContain('+7');
    expect(enhanceFailMessage(6, 5)).toContain('+5 로 내려갔어요');
    expect(enhanceFailMessage(1, 1)).toContain('그대로');
  });
});

describe('기대 비용', () => {
  it('+0 → +10 평균 💎 약 126 · 🪙 약 1490 (실패 없을 때의 합보다 크다)', () => {
    const e = expectedCostToMax();
    expect(e.diamonds).toBeGreaterThan(55);
    expect(Math.round(e.diamonds)).toBe(126);
    expect(Math.round(e.coins)).toBe(1491);
    expect(expectedCostToMax(MAX_PLUS)).toEqual({ diamonds: 0, coins: 0 });
  });
});
