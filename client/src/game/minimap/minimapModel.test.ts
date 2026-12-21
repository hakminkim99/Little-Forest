import { describe, expect, it } from 'vitest';
import { CAVE, CAVE_PROPS, CAVE_SPACE, adventurePortalPoint, ADVENTURE, ADVENTURE_GATE, ADVENTURE_PROPS, ADVENTURE_SPACE, BUILDINGS, HOUSE_INTERIORS, MINE, MINE_SPACE, MINE2, MINE2_SPACE, MINE2_ORE_ROCKS, MINE2_PILLARS, minePortalPoint, PATHS, WORLD, SHOP_INTERIOR, SHOP_SPACE } from '@little-forest/shared';
import { MINIMAP_COLORS, clampToFrame, minimapBackground, minimapFrameFor, minimapLabels, minimapMarkers, minimapPois, worldToMinimap, type MinimapInput } from './minimapModel';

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
    expect(ms.filter((m) => m.kind === 'poi').map((m) => m.icon)).toEqual(expect.arrayContaining(['⛲', '🛒', '⛏️', '🏡', '⚔️']));
  });

  it('업데이트 25-C: 포근이(상점 안 주민)는 상점 지도에만, 마을 지도에는 마을 주민만', () => {
    const keeper = { x: SHOP_INTERIOR.origin.x, z: SHOP_INTERIOR.origin.z - 2.75, space: SHOP_SPACE };
    const village = minimapMarkers({ ...base, villagers: [{ x: -10, z: 4 }, keeper] });
    expect(village.filter((m) => m.kind === 'villager')).toEqual([{ kind: 'villager', x: -10, z: 4 }]);
    const shop = minimapMarkers({ ...base, space: SHOP_SPACE, me: { x: SHOP_INTERIOR.spawn.x, z: SHOP_INTERIOR.spawn.z, rotY: 0 }, villagers: [{ x: -10, z: 4 }, keeper] });
    expect(shop.filter((m) => m.kind === 'villager')).toEqual([{ kind: 'villager', x: keeper.x, z: keeper.z }]);
  });

  it('광산에는 주민이 없고, 광산에 있는 사람만 보인다', () => {
    const ms = minimapMarkers({ ...base, space: MINE_SPACE, me: { x: -100, z: 5, rotY: 0 } });
    expect(ms.some((m) => m.kind === 'villager')).toBe(false);
    expect(ms.filter((m) => m.kind === 'player')).toEqual([{ kind: 'player', x: -100, z: 0, edge: false }]);
    expect(ms.filter((m) => m.kind === 'poi').map((m) => m.icon)).toEqual(['🚪', '💎']); // 업데이트 24-B: 깊은 광산 포탈
  });

  it('범위 밖 플레이어·몬스터는 가장자리에 붙는다', () => {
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

describe('모험의 숲 미니맵 (업데이트 8-3A)', () => {
  const frame = minimapFrameFor(ADVENTURE_SPACE)!;

  it('숲 전체가 동그란 미니맵 안에 들어오고, 출구 🚪 가 보인다. 마을 미니맵에는 입구 ⚔️', () => {
    expect(frame.kind).toBe('adventure');
    expect(frame.cx).toBeCloseTo(ADVENTURE.origin.x);
    expect(frame.cz).toBeCloseTo(ADVENTURE.origin.z);
    const b = ADVENTURE.bounds;
    for (const [x, z] of [
      [b.minX, b.minZ],
      [b.maxX, b.maxZ],
    ]) {
      expect(clampToFrame(frame, x, z, 0).edge).toBe(false);
    }
    // 업데이트 23-C: 수정 동굴 포탈 🔮
    expect(minimapPois(frame).map((p) => p.icon)).toEqual(['🚪', '🔮']);
    const village = minimapPois(minimapFrameFor('')!).find((p) => p.icon === '⚔️')!;
    expect(village).toMatchObject({ x: ADVENTURE_GATE.x, z: ADVENTURE_GATE.z, name: '모험의 숲' });
  });

  it('몬스터는 숲 안에서만 빨간 점으로, 다른 공간 몬스터·숲 밖 화면에서는 안 보인다', () => {
    const monsters = [
      { x: ADVENTURE.origin.x + 3, z: ADVENTURE.origin.z, space: ADVENTURE_SPACE },
      { x: ADVENTURE.origin.x - 5, z: ADVENTURE.origin.z + 10, space: ADVENTURE_SPACE },
    ];
    const input: MinimapInput = { space: ADVENTURE_SPACE, me: { x: ADVENTURE.spawn.x, z: ADVENTURE.spawn.z, rotY: Math.PI }, players: [], villagers: [{ x: 0, z: 0 }], monsters };
    const ms = minimapMarkers(input);
    expect(ms.filter((m) => m.kind === 'monster')).toEqual(monsters.map((m) => ({ kind: 'monster', x: m.x, z: m.z, edge: false })));
    expect(ms.some((m) => m.kind === 'villager')).toBe(false);
    expect(MINIMAP_COLORS.monster).toBe('#e74c3c');
    // 마을에 있으면 숲 몬스터는 그리지 않는다
    expect(minimapMarkers({ ...input, space: '', me: { x: 0, z: 0, rotY: 0 } }).some((m) => m.kind === 'monster')).toBe(false);
  });

  it('배경은 세 구역 + 나무·바위, 큰 지도에는 구역 이름', () => {
    const bg = minimapBackground(frame);
    expect(bg.slice(0, 3).every((s) => s.t === 'poly')).toBe(true);
    expect(bg.length).toBe(3 + ADVENTURE_PROPS.length);
    expect(minimapLabels(frame).map((l) => l.text)).toEqual(['풀밭', '숲', '깊은 숲']);
  });
});

describe('넓어진 섬 (업데이트 12)', () => {
  it('마을 미니맵은 넓어진 섬 전체(해변 반지름 46)를 담고, 둘레길·등대가 그려진다', () => {
    const frame = minimapFrameFor('')!;
    expect(frame.half).toBe(46);
    const bg = minimapBackground(frame);
    expect(bg.some((s) => s.t === 'line' && s.closed && s.pts.length === 48)).toBe(true);
    expect(minimapPois(frame).map((p) => p.icon)).toContain('🗼');
    // 섬 가장자리(반지름 40)에 서 있어도 미니맵 원 안에 그대로 보인다
    expect(clampToFrame(frame, 40, 0).edge).toBe(false);
  });

  it('큰 지도에 새 장소 이름이 나온다', () => {
    const names = minimapLabels(minimapFrameFor('')!).map((l) => l.text);
    for (const n of ['솔숲 언덕', '사과 과수원', '바닷가 등대', '들꽃 언덕', '징검다리']) expect(names).toContain(n);
  });
});

describe('업데이트 23-C: 수정 동굴 미니맵', () => {
  const frame = minimapFrameFor(CAVE_SPACE)!;

  it('동굴 전체가 미니맵 안에 들어오고, 출구 포탈 🌀 · 구역 이름 · 수정 기둥이 보인다', () => {
    expect(frame.kind).toBe('cave');
    expect(frame.cx).toBeCloseTo(CAVE.origin.x);
    expect(frame.cz).toBeCloseTo(CAVE.origin.z);
    const b = CAVE.bounds;
    for (const [x, z] of [
      [b.minX, b.minZ],
      [b.maxX, b.maxZ],
    ]) {
      expect(clampToFrame(frame, x!, z!, 0).edge).toBe(false);
    }
    expect(minimapPois(frame)).toEqual([{ x: CAVE.exit.x, z: CAVE.exit.z, icon: '🌀', name: '숲으로 나가는 포탈' }]);
    expect(minimapLabels(frame).map((l) => l.text)).toEqual(['입구', '수정 숲', '깊은 곳']);
    expect(minimapBackground(frame).filter((s) => s.t === 'circle')).toHaveLength(CAVE_PROPS.length);
  });

  it('숲 미니맵의 포탈 🔮 은 포탈 자리', () => {
    const portal = minimapPois(minimapFrameFor('adventure')!).find((p) => p.icon === '🔮')!;
    expect(portal).toMatchObject(adventurePortalPoint());
  });
});

describe('업데이트 24-B: 깊은 광산 미니맵', () => {
  it('깊은 광산은 광산 모양으로 전체가 들어오고, 출구 포탈 🌀 · 바위·기둥이 보인다. 1층에는 깊은 광산 포탈 💎', () => {
    const frame = minimapFrameFor(MINE2_SPACE)!;
    expect(frame.kind).toBe('mine');
    expect(frame.cx).toBeCloseTo(MINE2.origin.x);
    expect(frame.cz).toBeCloseTo(MINE2.origin.z);
    const b = MINE2.bounds;
    for (const [x, z] of [
      [b.minX, b.minZ],
      [b.maxX, b.maxZ],
    ]) {
      expect(clampToFrame(frame, x!, z!, 0).edge).toBe(false);
    }
    expect(minimapPois(frame)).toEqual([{ x: MINE2.exit.x, z: MINE2.exit.z, icon: '🌀', name: '광산으로 돌아가는 포탈' }]);
    expect(minimapBackground(frame).filter((s) => s.t === 'circle')).toHaveLength(MINE2_PILLARS.length + MINE2_ORE_ROCKS.length);
    const portal = minePortalPoint();
    expect(minimapPois(minimapFrameFor(MINE_SPACE)!)).toContainEqual({ x: portal.x, z: portal.z, icon: '💎', name: '깊은 광산 포탈' });
  });
});
