import { describe, expect, it } from 'vitest';
import {
  FISH_DEFS,
  FISHING_WATERS,
  bobberDistanceFor,
  faceToWater,
  fishHint,
  fishTableFor,
  fishingWaterAt,
  rollFishAt,
} from './fish';
import { canFishFrom, rollFish } from './activities';
import { COLLECTIBLES } from './items';
import { GAME_HOUR_MS, SEASON_INFO, SEASONS, WEATHERS, gameTimeAt, weatherAt, type Weather } from './gameTime';
import { BRIDGE, POND, RIVER, STEPPING_STONES } from '../world/layout';
import { WORLD } from '../constants';
import { SELL_PRICES } from './shop';

const NEW_FISH = ['freshwater_shrimp', 'goldfish', 'pale_chub', 'mandarin_fish', 'sweetfish', 'smelt', 'mackerel', 'horse_mackerel', 'pufferfish', 'squid', 'rainbow_fish'];

describe('업데이트 22-C: 물고기 출현표', () => {
  it('물고기는 모두 도감 물고기이고, 도감의 물고기는 모두 출현표에 있다 (14종)', () => {
    const fishIds = COLLECTIBLES.filter((c) => c.category === 'fish').map((c) => c.id);
    expect(new Set(FISH_DEFS.map((f) => f.itemId))).toEqual(new Set(fishIds));
    expect(fishIds).toHaveLength(14);
    for (const id of NEW_FISH) expect(fishIds).toContain(id);
    // 물고기는 예전처럼 팔 수 없다
    for (const id of fishIds) expect(SELL_PRICES).not.toHaveProperty(id);
  });

  it('물가 3곳 × 계절 × 낮·밤 × 날씨, 어느 때든 나오는 것이 1종 이상', () => {
    for (const water of FISHING_WATERS) for (const season of SEASONS) for (const hour of [0, 3, 6, 12, 17.9, 18, 23]) for (const weather of WEATHERS) {
      expect(fishTableFor(water, { season, hour }, weather).length, `${water} ${season} ${hour} ${weather}`).toBeGreaterThan(0);
    }
  });

  it('새 물고기 11종 모두 실제 숲의 시계·날씨로 1년 안에 한 번은 나올 수 있다', () => {
    const seen = new Set<string>();
    const start = Date.UTC(2027, 0, 1);
    // 숲의 1년 = 실제 4일. 숲의 1시간(실제 2분)마다 훑는다
    for (let ms = start; ms < start + 4 * 24 * 3600_000 + 1; ms += GAME_HOUR_MS) {
      const t = gameTimeAt(ms);
      const w = weatherAt(ms);
      for (const water of FISHING_WATERS) for (const f of fishTableFor(water, t, w)) seen.add(f.itemId);
    }
    for (const id of NEW_FISH) expect(seen.has(id), id).toBe(true);
  });

  it('조건: 여름 밤 바다에 복어, 비 오는 날만 무지개 물고기, 겨울 강에 빙어, 낮 강에는 쏘가리가 없다', () => {
    const ids = (water: (typeof FISHING_WATERS)[number], season: (typeof SEASONS)[number], hour: number, weather: Weather) =>
      fishTableFor(water, { season, hour }, weather).map((f) => f.itemId);
    expect(ids('sea', 'summer', 22, 'clear')).toContain('pufferfish');
    expect(ids('sea', 'summer', 12, 'clear')).not.toContain('pufferfish');
    expect(ids('sea', 'spring', 12, 'rain')).toContain('rainbow_fish');
    expect(ids('sea', 'spring', 12, 'clear')).not.toContain('rainbow_fish');
    expect(ids('river', 'winter', 10, 'snow')).toContain('smelt');
    expect(ids('river', 'autumn', 10, 'clear')).not.toContain('mandarin_fish');
    expect(ids('river', 'autumn', 2, 'clear')).toContain('mandarin_fish');
  });

  it('고정 난수로 결과를 확인한다. 예전 rollFish(random) 은 예전 연못 표 그대로', () => {
    expect(rollFishAt(() => 0, 'sea', { season: 'spring', hour: 12 }, 'clear')).toBe('mackerel');
    expect(rollFishAt(() => 0.999, 'sea', { season: 'spring', hour: 12 }, 'rain')).toBe('rainbow_fish');
    expect(rollFishAt(() => 0, 'river', { season: 'winter', hour: 12 }, 'snow')).toBe('pale_chub');
    expect(rollFishAt(() => 0.999, 'river', { season: 'winter', hour: 12 }, 'snow')).toBe('smelt');
    expect(rollFishAt(() => 0.999, 'pond', { season: 'autumn', hour: 12 }, 'clear')).toBe('koi');
    expect(rollFish(() => 0)).toBe('minnow');
    expect(rollFish(() => 0.99)).toBe('koi');
    // 가을 연못(새 물고기 없음)은 예전 표와 같은 결과
    for (let i = 0; i < 100; i++) {
      const r = (i + 0.5) / 100;
      expect(rollFishAt(() => r, 'pond', { season: 'autumn', hour: 9 }, 'clear')).toBe(rollFish(() => r));
    }
  });

  it('나오는 때·곳 글자', () => {
    expect(fishHint('pufferfish')).toBe(`${SEASON_INFO.summer.emoji} 여름 · 🌙 밤 · 🌊 바다`);
    expect(fishHint('minnow')).toBe('🪷 연못');
    expect(fishHint('rainbow_fish')).toBe('🌧️ 비 오는 날 · 🌊 바다');
    expect(fishHint('apple')).toBe('');
  });
});

describe('업데이트 22-C: 물가 (fishingWaterAt)', () => {
  it('연못 둑은 pond — 예전 canFishFrom 과 같은 범위', () => {
    for (let i = 0; i < 2000; i++) {
      const x = POND.x - 9 + (i % 50) * 0.36;
      const z = POND.z - 9 + Math.floor(i / 50) * 0.45;
      expect(fishingWaterAt(x, z) === 'pond', `${x},${z}`).toBe(canFishFrom(x, z));
    }
  });

  it('강 둑은 river, 강물 위·다리 위·징검다리 위는 낚시할 수 없다', () => {
    const a = RIVER.points[3];
    const b = RIVER.points[4];
    const mid = { x: (a.x + b.x) / 2 + 2, z: (a.z + b.z) / 2 };
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    const nx = -(b.z - a.z) / len;
    const nz = (b.x - a.x) / len;
    expect(fishingWaterAt(mid.x + nx * 2.2, mid.z + nz * 2.2)).toBe('river');
    expect(fishingWaterAt(mid.x - nx * 2.2, mid.z - nz * 2.2)).toBe('river');
    expect(fishingWaterAt(mid.x, mid.z)).toBeNull();
    expect(fishingWaterAt(BRIDGE.x, BRIDGE.z)).toBeNull();
    for (const s of [-2, -1, 0, 1, 2]) {
      expect(fishingWaterAt(BRIDGE.x + Math.sin(BRIDGE.rotY) * s, BRIDGE.z + Math.cos(BRIDGE.rotY) * s)).toBeNull();
      expect(fishingWaterAt(STEPPING_STONES.x + Math.sin(STEPPING_STONES.rotY) * s, STEPPING_STONES.z + Math.cos(STEPPING_STONES.rotY) * s)).toBeNull();
    }
  });

  it('섬 가장자리는 sea, 광장·마을 안쪽은 아무 물가도 아니다', () => {
    expect(fishingWaterAt(0, -WORLD.WALKABLE_RADIUS + 0.4)).toBe('sea');
    expect(fishingWaterAt(-WORLD.WALKABLE_RADIUS + 0.4, 0)).toBe('sea');
    expect(fishingWaterAt(0, -30)).toBeNull();
    expect(fishingWaterAt(0, 0)).toBeNull();
    expect(fishingWaterAt(NaN, 0)).toBeNull();
    expect(fishingWaterAt(0, 60)).toBeNull();
  });

  it('바라보는 방향: 바다는 섬 바깥, 연못은 가운데. 바다 찌는 모래 너머 물 위까지', () => {
    expect(faceToWater(0, -40, 'sea')).toBeCloseTo(Math.PI, 5);
    expect(faceToWater(POND.x + 5, POND.z, 'pond')).toBeCloseTo(-Math.PI / 2, 5);
    expect(bobberDistanceFor('pond')).toBe(2.4);
    expect(40 + bobberDistanceFor('sea', 0, -40)).toBeGreaterThan(WORLD.BEACH_RADIUS);
  });
});

describe('업데이트 24-A: 쏘가리 이모지', () => {
  it('쏘가리는 물고기 이모지 🐟 이고, 표범 🐆 인 아이템은 없다', () => {
    expect(COLLECTIBLES.find((c) => c.id === 'mandarin_fish')?.emoji).toBe('🐟');
    expect(COLLECTIBLES.some((c) => (c.emoji as string) === '🐆')).toBe(false);
  });
});
