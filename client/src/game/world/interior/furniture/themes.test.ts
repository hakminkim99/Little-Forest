import { describe, expect, it } from 'vitest';
import { HOUSE_INTERIORS, getHomeTemplate } from '@little-forest/shared';
import { INTERIOR_THEMES, interiorTheme } from './themes';

describe('집마다 다른 가구 색', () => {
  it('들어갈 수 있는 집마다 색 묶음이 있고, 러그 색도 배치된 러그 수만큼 있다', () => {
    for (const h of HOUSE_INTERIORS) {
      const theme = INTERIOR_THEMES[h.id];
      expect(theme, h.id).toBeDefined();
      const rugs = h.furniture.filter((f) => f.kind === 'rug').length;
      expect(theme.rugs.length, h.id).toBeGreaterThanOrEqual(rugs);
    }
  });

  it('하늘색 집과 복숭아색 집은 이불·소파·원목·포인트 색과 모양이 다르다', () => {
    const sky = interiorTheme('house-sky');
    const peach = interiorTheme('house-peach');
    for (const k of ['blanket', 'sofa', 'wood', 'cushion', 'accent', 'wardrobeDoor', 'counterDoor'] as const) {
      expect(sky[k], k).not.toBe(peach[k]);
    }
    expect(sky.rounded).not.toBe(peach.rounded);
    expect(sky.shelfTop).not.toBe(peach.shelfTop);
  });

  it('개인 집 cozy-basic 템플릿은 자기 색 묶음(공용 두 집과 다른 색)을 쓰고, 러그 수만큼 러그 색이 있다', () => {
    const theme = INTERIOR_THEMES['home-cozy-basic'];
    expect(theme).toBeDefined();
    const rugs = getHomeTemplate('cozy-basic')!.furniture.filter((f) => f.kind === 'rug').length;
    expect(theme.rugs.length).toBeGreaterThanOrEqual(rugs);
    for (const other of ['house-sky', 'house-peach']) expect(theme.blanket).not.toBe(INTERIOR_THEMES[other].blanket);
  });

  it('모르는 집 id 는 기본 색(하늘색 집)으로', () => {
    expect(interiorTheme('house-nope')).toBe(INTERIOR_THEMES['house-sky']);
  });
});
