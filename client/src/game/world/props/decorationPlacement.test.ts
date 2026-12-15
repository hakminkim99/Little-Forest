/** 다리 위 장식물 높이: 장식물도 캐릭터 발과 같은 높이 규칙으로 그린다 */
import { describe, expect, it } from 'vitest';
import { BRIDGE, BRIDGE_END_TOP, POND, checkDecorationSpot, groundHeightAt } from '@little-forest/shared';
import { decorationPosition } from './decorationPlacement';

/** 다리 길이 방향으로 s 만큼 간 월드 좌표 (s = 0 이 다리 한가운데) */
const along = (s: number) => ({ x: BRIDGE.x + Math.sin(BRIDGE.rotY) * s, z: BRIDGE.z + Math.cos(BRIDGE.rotY) * s });
const HALF = BRIDGE.length / 2;

describe('장식물 높이', () => {
  it('평지에 놓은 장식물은 예전처럼 높이 0', () => {
    expect(decorationPosition({ x: 1.5, z: -2 })).toEqual([1.5, 0, -2]); // 중앙 광장
    expect(decorationPosition({ x: POND.x + 6, z: POND.z })[1]).toBe(0);
  });

  it('다리 한가운데에 놓으면 발판 윗면(약 0.57) 위에 선다 — 파묻히지 않음', () => {
    const p = along(0);
    const [x, y, z] = decorationPosition(p);
    expect([x, z]).toEqual([p.x, p.z]);
    expect(y).toBeCloseTo(0.57, 2);
  });

  it('다리 끝 경사로에서는 경사로 높이 (0 과 발판 끝 높이 사이)', () => {
    const p = along(HALF + BRIDGE.rampLength / 2);
    const y = decorationPosition(p)[1];
    expect(y).toBeGreaterThan(0);
    expect(y).toBeLessThan(BRIDGE_END_TOP);
  });

  it('캐릭터 발 높이와 같은 값 (어느 화면에서나 같은 자리)', () => {
    for (const s of [-HALF, -1.2, 0, 0.7, HALF]) {
      const p = along(s);
      expect(decorationPosition(p)[1]).toBe(groundHeightAt(p.x, p.z));
    }
  });

  it('업데이트 9: 장식물이 부딪히게 되면서 다리 위에는 새로 놓을 수 없다 (예전에 놓인 것은 높이 규칙으로 그린다)', () => {
    const p = along(0);
    expect(checkDecorationSpot(p.x, p.z, p, []).ok).toBe(false);
  });
});
