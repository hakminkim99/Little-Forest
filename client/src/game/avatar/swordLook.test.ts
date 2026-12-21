import { describe, expect, it } from 'vitest';
import { plusBadge, swordLook } from './swordLook';

describe('강화 수치별 칼 모습 (업데이트 23-D)', () => {
  it('+0~+2 는 지금 다이아 칼 그대로', () => {
    expect(swordLook(5, 0)).toEqual({ plus: 0, glow: 0.35, sparkles: 0, magic: false });
    expect(swordLook(5, 2).glow).toBe(0.35);
  });
  it('+3 부터 빛이 세지고, +7 부터 반짝이', () => {
    expect(swordLook(5, 3).glow).toBeGreaterThan(0.35);
    expect(swordLook(5, 6).sparkles).toBe(0);
    expect(swordLook(5, 7).sparkles).toBeGreaterThan(0);
    expect(swordLook(5, 9).glow).toBeGreaterThan(swordLook(5, 7).glow);
  });
  it('느린 기기(fx 0)에서는 반짝이를 끈다', () => {
    expect(swordLook(5, 8, 0).sparkles).toBe(0);
    expect(swordLook(5, 10, 0)).toMatchObject({ magic: true, sparkles: 0 });
  });
  it('+10 은 마검, 다이아 칼이 아니면 수치를 무시', () => {
    expect(swordLook(5, 10).magic).toBe(true);
    expect(swordLook(4, 10)).toEqual(swordLook(4, 0));
  });
  it('이름표 표시', () => {
    expect(plusBadge(5, 0)).toBe('');
    expect(plusBadge(5, 7)).toBe('+7');
    expect(plusBadge(5, 10)).toBe('✨+10');
    expect(plusBadge(3, 7)).toBe('');
  });
});
