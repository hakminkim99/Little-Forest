import { describe, expect, it } from 'vitest';
import { BALCONY_ROOM, HOME_ORIGIN } from '@little-forest/shared';
import {
  PATH_PATH,
  SCENIC_GROUND_Y,
  SCENIC_LOW_Y,
  STREAM_PATH,
  buildSceneryLayout,
  distToPath,
  groundHeight,
  insideRoom,
  nearHouse,
  roomMaskFor,
  sceneryLight,
  seasonTinted,
  showsBalconyView,
} from './balconyViewModel';

describe('업데이트 23-A: 발코니 풍경 — 어디서 그리나', () => {
  it('발코니를 만든 개인 집에서만 (공용 집·발코니 없는 집·광산·숲은 아님)', () => {
    expect(showsBalconyView({ id: 'home:11111111-2222-4333-8444-555555555555', balcony: true })).toBe(true);
    expect(showsBalconyView({ id: 'home:11111111-2222-4333-8444-555555555555' })).toBe(false);
    expect(showsBalconyView({ id: 'house-sky', balcony: true })).toBe(false);
    expect(showsBalconyView(null)).toBe(false);
    expect(showsBalconyView(undefined)).toBe(false);
  });
});

describe('땅 높이', () => {
  it('집 둘레는 방 바닥보다 3m 아래, 비탈을 지나면 마을 높이, 그 사이는 부드럽게 내려간다', () => {
    expect(groundHeight(0, 0)).toBe(SCENIC_GROUND_Y);
    expect(groundHeight(0, 30)).toBe(SCENIC_GROUND_Y);
    expect(groundHeight(0, -60)).toBe(SCENIC_LOW_Y);
    let prev = groundHeight(0, -14);
    for (let z = -15; z >= -34; z--) {
      const y = groundHeight(0, z);
      expect(y).toBeLessThanOrEqual(prev);
      prev = y;
    }
  });
});

describe('빛 (시간대)', () => {
  const day = { sunColor: { r: 1, g: 0.95, b: 0.85 }, sunIntensity: 2.3, hemiSky: { r: 0.8, g: 0.9, b: 1 }, hemiIntensity: 1.25 };
  const night = { sunColor: { r: 0.48, g: 0.56, b: 1 }, sunIntensity: 0.75, hemiSky: { r: 0.2, g: 0.28, b: 0.6 }, hemiIntensity: 0.7 };
  it('낮은 밝고, 밤은 어둡고 푸르스름하다 · 0.12 ~ 1.05 안', () => {
    const d = sceneryLight(day);
    const n = sceneryLight(night);
    expect(d.g).toBeGreaterThan(0.8);
    expect(n.r).toBeLessThan(d.r * 0.6);
    expect(n.b).toBeGreaterThan(n.r);
    for (const c of [d, n]) for (const v of [c.r, c.g, c.b]) {
      expect(v).toBeGreaterThanOrEqual(0.12);
      expect(v).toBeLessThanOrEqual(1.05);
    }
    // 완전히 꺼진 하늘이어도 아주 까맣지는 않다
    expect(sceneryLight({ ...night, sunIntensity: 0, hemiIntensity: 0 }).r).toBe(0.12);
  });

  it('계절 틴트: a 만큼 섞는다 (겨울 풀은 거의 흰색)', () => {
    const grass = { r: 0.3, g: 0.6, b: 0.2 };
    expect(seasonTinted(grass, { x: 1, y: 1, z: 1, w: 0 })).toEqual(grass);
    const winter = seasonTinted(grass, { x: 1, y: 1, z: 1, w: 0.72 });
    expect(winter.r).toBeGreaterThan(0.75);
    expect(winter.b).toBeGreaterThan(0.75);
  });
});

describe('비·눈: 방 안에는 안 내린다', () => {
  const mask = roomMaskFor(HOME_ORIGIN);
  it('방(벽 포함) 사각형 안은 숨기고, 발코니·바깥은 보인다', () => {
    expect(insideRoom(mask, HOME_ORIGIN.x, HOME_ORIGIN.z)).toBe(true);
    expect(insideRoom(mask, HOME_ORIGIN.x + BALCONY_ROOM.width / 2, HOME_ORIGIN.z)).toBe(true);
    // 발코니 (뒤 벽 바깥 1.5m)
    expect(insideRoom(mask, HOME_ORIGIN.x, HOME_ORIGIN.z - BALCONY_ROOM.depth / 2 - 1.5)).toBe(false);
    expect(insideRoom(mask, HOME_ORIGIN.x + 20, HOME_ORIGIN.z)).toBe(false);
    expect(insideRoom(null, HOME_ORIGIN.x, HOME_ORIGIN.z)).toBe(false);
  });
});

describe('놓을 자리', () => {
  it('늘 같은 자리 · 집·발코니·개울·오솔길 위에는 나무·꽃이 없다', () => {
    const a = buildSceneryLayout();
    expect(buildSceneryLayout()).toEqual(a);
    expect(a.trees.length).toBeGreaterThan(30);
    expect(a.flowers.length).toBeGreaterThan(100);
    expect(a.houses).toHaveLength(8);
    for (const t of a.trees) {
      expect(nearHouse(t.x, t.z, 2)).toBe(false);
      expect(distToPath(t.x, t.z, STREAM_PATH)).toBeGreaterThan(1.5);
      expect(distToPath(t.x, t.z, PATH_PATH)).toBeGreaterThan(1.3);
      expect(t.y).toBe(groundHeight(t.x, t.z));
    }
    for (const f of a.flowers) expect(nearHouse(f.x, f.z, 0.5)).toBe(false);
    for (const h of a.houses) expect(h.y).toBe(SCENIC_LOW_Y);
  });

  it('느린 기기는 꽃을 줄이고 반딧불이를 끈다', () => {
    const lite = buildSceneryLayout(true);
    expect(lite.flowers.length).toBeLessThan(buildSceneryLayout().flowers.length);
    expect(lite.fireflies).toEqual([]);
  });
});
