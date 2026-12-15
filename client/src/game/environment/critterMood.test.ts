import { describe, expect, it } from 'vitest';
import { butterflyAmount, fireflyAmount } from './critterMood';

describe('나비·반딧불이가 나오는 때 (업데이트 16)', () => {
  it('나비는 맑은 낮에, 반딧불이는 맑은 밤에', () => {
    expect(butterflyAmount(0, 0, 0, 'spring')).toBe(1);
    expect(butterflyAmount(1, 0, 0, 'spring')).toBe(0);
    expect(fireflyAmount(0, 0, 0, 'summer')).toBe(0);
    expect(fireflyAmount(1, 0, 0, 'summer')).toBe(1);
    // 노을(불빛 0.35)에는 반딧불이가 조금씩 나오기 시작
    expect(fireflyAmount(0.35, 0, 0, 'summer')).toBeGreaterThan(0);
    expect(fireflyAmount(0.35, 0, 0, 'summer')).toBeLessThan(0.5);
  });

  it('비·눈이 오거나 겨울이면 쉰다', () => {
    expect(butterflyAmount(0, 1, 0, 'summer')).toBe(0);
    expect(fireflyAmount(1, 0, 1, 'autumn')).toBe(0);
    expect(butterflyAmount(0, 0, 0, 'winter')).toBe(0);
    expect(fireflyAmount(1, 0, 0, 'winter')).toBe(0);
    // 비가 막 그치는 중이면 조금씩 돌아온다
    expect(butterflyAmount(0, 0.3, 0, 'spring')).toBeCloseTo(0.55, 5);
  });
});
