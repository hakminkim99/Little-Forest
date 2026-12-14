import { describe, expect, it } from 'vitest';
import { BUILDINGS, HOUSE_INTERIORS, MINE, MINE_SPACE, PATHS, WORLD } from '@little-forest/shared';
import { clampToFrame, minimapBackground, minimapFrameFor, minimapLabels, minimapMarkers, minimapPois, worldToMinimap, type MinimapInput } from './minimapModel';

const house = HOUSE_INTERIORS[0];

describe('미니맵 그릴 범위 (업데이트 8-1)', () => {
  it('공간마다 모양이 다르고, 모르는 공간은 null (미니맵 숨김)', () => {
    expect(minimapFrameFor('')).toMatchObject({ kind: 'village', cx: 0, cz: 0, half: WORLD.BEACH_RADIUS });
    const mine = minimapFrameFor(MINE_SPACE)!;
    expect(mine.kind).toBe('mine');
    expect(mine.cx).toBeCloseTo((MINE.bounds.minX + MINE.bounds.maxX) / 2);
    const h = minimapFrameFor(house.id)!;
    expect(h.kind).toBe('house');
    expect(h.cx).toBeCloseTo(house.origin.x);
    expect(minimapFrameFor('nowhere')).toBeNull();
  });

  it('사각형 공간은 네 모서리까지 동그란 미니맵 안에 들어온다', () => {
    for (const space of [MINE_SPACE, house.id]) {
      const f = minimapFrameFor(space)!;
      const b = space === MINE_SPACE ? MINE.bounds : house.bounds;
      for (const [x, z] of [
        [b.minX, b.minZ],
        [b.maxX, b.maxZ],
      ]) {
        expect(clampToFrame(f, x, z, 0).edge).toBe(false);
      }
    }
  });
});

describe('좌표 바꾸기', () => {
  const f = minimapFrameFor('')!;
  const size = 140;
  it('가운데는 가운데, 북쪽(-z)은 위, 동쪽(+x)은 오른쪽', () => {
    expect(worldToMinimap(f, 0, 0, size)).toEqual({ px: 70, py: 70 });
    expect(worldToMinimap(f, 0, -f.half, size)).toEqual({ px: 70, py: 0 });
    expect(worldToMinimap(f, 0, f.half, size)).toEqual({ px: 70, py: 140 });
    expect(worldToMinimap(f, f.half, 0, size)).toEqual({ px: 140, py: 70 });
    expect(worldToMinimap(f, -f.half, -f.half, size)).toEqual({ px: 0, py: 0 });
    expect(worldToMinimap(f, f.half, f.half, size)).toEqual({ px: 140, py: 140 });
  });
});

describe('점 목록', () => {
  const base: MinimapInput = {
    space: '',
    me: { x: 3, z: -2, rotY: 1 },
    players: [
      { x: 5, z: 5, space: '' },
      { x: -100, z: 0, space: MINE_SPACE },
    ],
    villagers: [{ x: -10, z: 4 }],
    monsters: [],
  };

  it('같은 공간에 있는 것만, 나는 항상 맨 마지막(맨 위)에', () => {
    const ms = minimapMarkers(base);
    expect(ms.filter((m) => m.kind === 'player')).toEqual([{ kind: 'player', x: 5, z: 5, edge: false }]);
    expect(ms.filter((m) => m.kind === 'villager')).toHaveLength(1);
    expect(ms[ms.length - 1]).toMatchObject({ kind: 'me', x: 3, z: -2, rotY: 1 });
    expect(ms.filter((m) => m.kind === 'poi').map((m) => m.icon)).toEqual(expect.arrayContaining(['⛲', '🛒', '⛏️', '🏡']));
  });

  it('광산에는 주민이 없고, 광산에 있는 사람만 보인다', () => {
    const ms = minimapMarkers({ ...base, space: MINE_SPACE, me: { x: -100, z: 5, rotY: 0 } });
    expect(ms.some((m) => m.kind === 'villager')).toBe(false);
    expect(ms.filter((m) => m.kind === 'player')).toEqual([{ kind: 'player', x: -100, z: 0, edge: false }]);
    expect(ms.filter((m) => m.kind === 'poi').map((m) => m.icon)).toEqual(['🚪']);
  });

  it('범위 밖 플레이어·몬스터는 가장자리에 붙는다 (몬스터는 빨간 점 자리만 준비)', () => {
    const ms = minimapMarkers({
      ...base,
      players: [{ x: 500, z: 0, space: '' }],
      monsters: [
        { x: 0, z: -500, space: '' },
        { x: 1, z: 1, space: 'adventure' },
      ],
    });
    const p = ms.find((m) => m.kind === 'player')!;
    expect(p.edge).toBe(true);
    expect(p.x).toBeLessThan(WORLD.BEACH_RADIUS);
    expect(p.z).toBeCloseTo(0);
    const mons = ms.filter((m) => m.kind === 'monster');
    expect(mons).toHaveLength(1);
    expect(mons[0].edge).toBe(true);
    expect(mons[0].z).toBeGreaterThan(-WORLD.BEACH_RADIUS);
  });

  it('모르는 공간이면 점도 없다', () => {
    expect(minimapMarkers({ ...base, space: 'nowhere' })).toEqual([]);
  });
});

describe('배경', () => {
  it('마을 배경에 섬·길·연못·건물·나무가 다 있다', () => {
    const bg = minimapBackground(minimapFrameFor('')!);
    expect(bg[0]).toMatchObject({ t: 'circle', r: WORLD.BEACH_RADIUS });
    expect(bg.filter((s) => s.t === 'line').length).toBeGreaterThanOrEqual(PATHS.length + 1);
    expect(bg.filter((s) => s.t === 'poly').length).toBeGreaterThanOrEqual(BUILDINGS.length);
    expect(bg.filter((s) => s.t === 'circle').length).toBeGreaterThan(10);
    // 같은 배경을 다시 만들지 않는다 (캐시)
    expect(minimapBackground(minimapFrameFor('')!)).toBe(bg);
  });

  it('광산은 바닥과 바위, 집 안은 바닥과 가구', () => {
    const mine = minimapBackground(minimapFrameFor(MINE_SPACE)!);
    expect(mine[0].t).toBe('poly');
    expect(mine.length).toBeGreaterThan(5);
    const h = minimapBackground(minimapFrameFor(house.id)!);
    expect(h[0].t).toBe('poly');
    expect(h.length).toBeGreaterThan(1);
  });

  it('큰 지도용 장소 이름은 마을에만', () => {
    expect(minimapLabels(minimapFrameFor('')!).map((l) => l.text)).toContain('중앙 광장');
    expect(minimapLabels(minimapFrameFor(MINE_SPACE)!)).toEqual([]);
    expect(minimapPois(minimapFrameFor(house.id)!)[0].icon).toBe('🚪');
  });
});
