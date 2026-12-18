import { describe, expect, it } from 'vitest';
import {
  BALCONY,
  BALCONY_BUILD_COST,
  BALCONY_DOOR_FRONT,
  BALCONY_ROOM,
  GARDEN_CROPS,
  HOME_BALCONY_LOCAL,
  HOME_GROW_MS,
  HOME_ORIGIN,
  HOME_PLOTS,
  INTERIOR_ROOM,
  PLAYER_RADIUS,
  buildHomeInterior,
  getHomeTemplate,
  getHomePlot,
  harvestReward,
  homePlotPoint,
  homePlotRemainingMs,
  homePlotStage,
  isAtBalconyDoor,
  isOnBalcony,
  isStandableIndoors,
  nearestHomePlot,
  stepMovement,
  GARDEN_GROW_MS,
  type HomeFurniture,
} from '../index';

const HOME_ID = '11111111-1111-4111-8111-111111111111';
const template = getHomeTemplate('cozy-basic')!;
const rows = (): HomeFurniture[] =>
  template.furniture.map((f, i) => ({ ...f, id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, variant: null }));
const home = (balconyBuilt: boolean, furniture = rows()) => ({ homeId: HOME_ID, template: 'cozy-basic', revision: 0, furniture, balconyBuilt });

describe('발코니 규칙', () => {
  it('방 크기 값이 INTERIOR_ROOM 과 같다 (순환 import 를 피해 다시 적은 값)', () => {
    expect(BALCONY_ROOM.width).toBe(INTERIOR_ROOM.width);
    expect(BALCONY_ROOM.depth).toBe(INTERIOR_ROOM.depth);
    expect(BALCONY_ROOM.wallThickness).toBe(INTERIOR_ROOM.wallThickness);
  });

  it('발코니 영역은 방과 겹치지 않고 뒤 벽 바깥에 이어진다', () => {
    expect(HOME_BALCONY_LOCAL.maxZ).toBe(-INTERIOR_ROOM.depth / 2);
    expect(HOME_BALCONY_LOCAL.minZ).toBe(-INTERIOR_ROOM.depth / 2 - BALCONY.depth);
    expect(isOnBalcony(HOME_ORIGIN, HOME_ORIGIN.x, HOME_ORIGIN.z - 5.5)).toBe(true);
    expect(isOnBalcony(HOME_ORIGIN, HOME_ORIGIN.x, HOME_ORIGIN.z - 3)).toBe(false);
  });

  it('밭 칸: id hp-0~hp-9 (처음 6칸은 자리가 그대로), 모두 발코니 안, 서로 겹치지 않는다', () => {
    expect(HOME_PLOTS.map((p) => p.id)).toEqual(['hp-0', 'hp-1', 'hp-2', 'hp-3', 'hp-4', 'hp-5', 'hp-6', 'hp-7', 'hp-8', 'hp-9']);
    expect(HOME_PLOTS.slice(0, 6).map((p) => [p.lx, p.lz])).toEqual([[-2.6, -5], [0, -5], [2.6, -5], [-2.6, -6.2], [0, -6.2], [2.6, -6.2]]);
    for (const p of HOME_PLOTS) {
      expect(p.lx).toBeGreaterThan(HOME_BALCONY_LOCAL.minX + 0.7);
      expect(p.lx).toBeLessThan(HOME_BALCONY_LOCAL.maxX - 0.7);
      expect(p.lz).toBeGreaterThan(HOME_BALCONY_LOCAL.minZ + 0.5);
      expect(p.lz).toBeLessThan(HOME_BALCONY_LOCAL.maxZ - 0.5);
      const w = homePlotPoint(p);
      expect(isOnBalcony(HOME_ORIGIN, w.x, w.z)).toBe(true);
    }
    for (const a of HOME_PLOTS) for (const b of HOME_PLOTS) if (a !== b) expect(Math.hypot(a.lx - b.lx, a.lz - b.lz)).toBeGreaterThan(1.1);
    expect(getHomePlot('hp-3')).toEqual(HOME_PLOTS[3]);
    expect(getHomePlot('plot-0')).toBeNull();
  });

  it('발코니를 만들기 전에는 막힌 벽, 만든 뒤에는 유리문으로 걸어서 발코니까지 갈 수 있다', () => {
    const closed = buildHomeInterior(home(false));
    const open = buildHomeInterior(home(true));
    expect(closed.ok && open.ok).toBe(true);
    if (!closed.ok || !open.ok) return;
    expect(closed.interior.balcony).toBeUndefined();
    expect(open.interior.balcony).toBe(true);
    const start = { x: HOME_ORIGIN.x, z: HOME_ORIGIN.z - 2.5 };
    const walkNorth = (interior: typeof open.interior) => {
      let p = { ...start };
      for (let i = 0; i < 200; i++) {
        p = stepMovement(p, { x: 0, z: -1 }, 0.05, { colliders: interior.colliders, bounds: interior.bounds });
      }
      return p;
    };
    expect(isStandableIndoors(open.interior, HOME_ORIGIN.x, HOME_ORIGIN.z - 6)).toBe(true);
    expect(isStandableIndoors(closed.interior, HOME_ORIGIN.x, HOME_ORIGIN.z - 6)).toBe(false);
    expect(walkNorth(open.interior).z).toBeLessThan(HOME_ORIGIN.z - 4.6);
    expect(walkNorth(closed.interior).z).toBeGreaterThan(HOME_ORIGIN.z - 4);
  });

  it('유리문 앞을 가구가 막고 있으면 발코니가 열린 집은 거절, 닫힌 집은 그대로', () => {
    const blocker: HomeFurniture = { id: '99999999-9999-4999-8999-999999999999', kind: 'sofa', x: BALCONY_DOOR_FRONT.x, z: BALCONY_DOOR_FRONT.z - 0.2, rotY: 0, variant: null };
    expect(buildHomeInterior(home(false, [blocker])).ok).toBe(true);
    const r = buildHomeInterior(home(true, [blocker]));
    expect(r.ok).toBe(false);
    // 기본 집 배치는 발코니를 만들어도 문제없다
    expect(buildHomeInterior(home(true)).ok).toBe(true);
  });

  it('유리문 앞 상호작용 거리 (방 안쪽에서만)', () => {
    expect(isAtBalconyDoor(HOME_ORIGIN, HOME_ORIGIN.x, HOME_ORIGIN.z - 3.2)).toBe(true);
    expect(isAtBalconyDoor(HOME_ORIGIN, HOME_ORIGIN.x, HOME_ORIGIN.z)).toBe(false);
    expect(PLAYER_RADIUS * 2).toBeLessThan(BALCONY.doorWidth);
  });
});

describe('개인 밭 규칙', () => {
  it('성장 시간은 마을 텃밭보다 길고, 마을과 같은 단계로 계산된다', () => {
    expect(HOME_GROW_MS).toBeGreaterThan(GARDEN_GROW_MS);
    expect(BALCONY_BUILD_COST).toBe(200);
    const t0 = 1_000_000;
    expect(homePlotStage({ waterCount: 0, wateredAt: 0 }, t0)).toBe('seed');
    expect(homePlotStage({ waterCount: 1, wateredAt: t0 }, t0 + 1000)).toBe('growingSprout');
    expect(homePlotStage({ waterCount: 1, wateredAt: t0 }, t0 + HOME_GROW_MS)).toBe('sprout');
    expect(homePlotStage({ waterCount: 2, wateredAt: t0 }, t0 + HOME_GROW_MS - 1)).toBe('growingBloom');
    expect(homePlotStage({ waterCount: 2, wateredAt: t0 }, t0 + HOME_GROW_MS)).toBe('bloom');
    expect(homePlotRemainingMs({ waterCount: 2, wateredAt: t0 }, t0 + 1000)).toBe(HOME_GROW_MS - 1000);
    expect(homePlotRemainingMs({ waterCount: 0, wateredAt: 0 }, t0)).toBe(0);
  });

  it('마을 텃밭과 같은 씨앗·보상표를 쓴다', () => {
    for (const seed of Object.keys(GARDEN_CROPS) as (keyof typeof GARDEN_CROPS)[]) {
      expect(harvestReward(seed, () => 0.9).items.length).toBeGreaterThan(0);
    }
  });

  it('가장 가까운 칸을 찾는다 (손이 닿는 거리 밖이면 없음)', () => {
    const p = homePlotPoint(HOME_PLOTS[4]);
    expect(nearestHomePlot(p.x + 0.2, p.z)?.id).toBe('hp-4');
    expect(nearestHomePlot(HOME_ORIGIN.x, HOME_ORIGIN.z + 3)).toBeNull();
  });
});
