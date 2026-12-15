import { describe, expect, it } from 'vitest';
import { WORLD } from '@little-forest/shared';
import { SHADOW_FOLLOW_MAX, shadowWindowCenter } from './shadowWindow';

describe('그림자 범위 따라가기 (업데이트 12)', () => {
  it('섬 가운데 근처에선 내 위치 그대로, 멀리 가면 가운데에서 12m 까지만', () => {
    expect(shadowWindowCenter(3, -4)).toEqual({ x: 3, z: -4 });
    const far = shadowWindowCenter(40, 0);
    expect(far.x).toBeCloseTo(SHADOW_FOLLOW_MAX, 9);
    expect(far.z).toBeCloseTo(0, 9);
    expect(shadowWindowCenter(Number.NaN, 1)).toEqual({ x: 0, z: 0 });
  });

  it('섬 가장자리에 서 있어도 바깥쪽 섬 끝까지 그림자 범위(±36m) 안에 든다', () => {
    const EXTENT = 36;
    for (let deg = 0; deg < 360; deg += 15) {
      const a = (deg * Math.PI) / 180;
      const me = { x: Math.cos(a) * WORLD.WALKABLE_RADIUS, z: Math.sin(a) * WORLD.WALKABLE_RADIUS };
      const c = shadowWindowCenter(me.x, me.z);
      // 가운데는 내 쪽 방향으로 12m → 그 방향으로 12 + 36 = 48m 까지 덮는다 (섬 끝 42m)
      expect(Math.hypot(c.x, c.z) + EXTENT).toBeGreaterThan(WORLD.GRASS_RADIUS);
      // 나는 그림자 범위 가운데에서 28.5m 안 → 내 둘레 7.5m 이상은 어느 방향이든 그림자가 있다
      expect(Math.hypot(me.x - c.x, me.z - c.z)).toBeLessThanOrEqual(EXTENT - 7.5 + 1e-9);
    }
  });
});
