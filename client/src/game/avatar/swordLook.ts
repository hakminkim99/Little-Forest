import { ENHANCE_TIER, MAX_PLUS, toWeaponPlus } from '@little-forest/shared';

/**
 * 업데이트 23-D: 강화 수치별 칼 모습 고르기 (순수 함수 — 테스트 가능).
 * - +0~+2: 지금 다이아몬드 칼 그대로
 * - +3 부터 칼날이 은은하게 빛난다 (수치가 오를수록 조금씩 더)
 * - +7 부터 칼 둘레에 작은 반짝이가 붙는다 (느린 기기에서는 끈다)
 * - +10 마검: 모양이 바뀐다 (더 길고 가는 칼날, 보랏빛·푸른빛 무늬, 손잡이 보석, 도는 빛, 휘두르면 빛 궤적)
 */
export interface SwordLook {
  plus: number;
  /** 칼날 빛 세기 (emissiveIntensity). 0.35 = 지금 다이아몬드 칼 */
  glow: number;
  /** 반짝이 입자 개수 (0 = 없음) */
  sparkles: number;
  magic: boolean;
}

export function swordLook(weaponTier: number, plus: number, fx = 2): SwordLook {
  const p = weaponTier === ENHANCE_TIER ? toWeaponPlus(plus) : 0;
  if (p >= MAX_PLUS) return { plus: p, glow: 1.1, sparkles: fx >= 1 ? 4 : 0, magic: true };
  const glow = p >= 3 ? 0.35 + (p - 2) * 0.08 : 0.35;
  const sparkles = p >= 7 && fx >= 1 ? p - 5 : 0;
  return { plus: p, glow, sparkles, magic: false };
}

/** 이름표 옆 강화 표시 ("+7", 마검은 "✨+10", 없으면 '') */
export function plusBadge(weaponTier: number, plus: number): string {
  const p = weaponTier === ENHANCE_TIER ? toWeaponPlus(plus) : 0;
  if (p <= 0) return '';
  return p >= MAX_PLUS ? '✨+10' : `+${p}`;
}
