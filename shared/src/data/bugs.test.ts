import { describe, expect, it } from 'vitest';
import {
  BUG_BODY_RADIUS,
  BUG_DEFS,
  BUG_SPOTS,
  BUG_SPOT_KINDS,
  bugHint,
  bugPositionAt,
  bugsAvailableAt,
  nowAppearing,
  rollBugAt,
  type BugInstance,
} from './bugs';
import { COLLECTIBLES } from './items';
import { GAME_HOUR_MS, SEASONS, gameTimeAt, weatherAt } from './gameTime';
import { SELL_PRICES } from './shop';
import { isCircleBlocked } from '../world/colliders';
import { PATHS } from '../world/layout';

describe('업데이트 22-C: 곤충 출현표', () => {
  it('곤충 10종 = 도감의 bug 카테고리, 모두 포근이에게 팔 수 있다 (🌰 5~25)', () => {
    const bugIds = COLLECTIBLES.filter((c) => c.category === 'bug').map((c) => c.id);
    expect(bugIds).toHaveLength(10);
    expect(new Set(BUG_DEFS.map((b) => b.itemId))).toEqual(new Set(bugIds));
    for (const id of bugIds) {
      const price = (SELL_PRICES as Record<string, number>)[id];
      expect(price, id).toBeGreaterThanOrEqual(5);
      expect(price, id).toBeLessThanOrEqual(25);
    }
  });

  it('곤충 10종 모두 실제 숲의 시계·날씨로 1년 안에 한 번은 나올 수 있다 (그 자리 종류가 있다)', () => {
    const kinds = new Set(BUG_SPOTS.map((s) => s.kind));
    const seen = new Set<string>();
    const start = Date.UTC(2027, 0, 1);
    for (let ms = start; ms < start + 4 * 24 * 3600_000 + 1; ms += GAME_HOUR_MS) {
      const t = gameTimeAt(ms);
      const w = weatherAt(ms);
      for (const k of kinds) for (const x of bugsAvailableAt(k, t, w)) seen.add(x.def.itemId);
    }
    for (const d of BUG_DEFS) expect(seen.has(d.itemId), d.itemId).toBe(true);
  });

  it('계절마다 곤충이 나온다 (겨울에도 눈꽃 나방). 밤·눈에는 눈꽃 나방이 3배 자주', () => {
    for (const season of SEASONS) {
      const any = BUG_SPOT_KINDS.some((k) => bugsAvailableAt(k, { season, hour: 12 }, 'clear').length + bugsAvailableAt(k, { season, hour: 22 }, 'clear').length > 0);
      expect(any, season).toBe(true);
    }
    const w = (hour: number, weather: 'clear' | 'snow') => bugsAvailableAt('grass', { season: 'winter', hour }, weather).find((x) => x.def.itemId === 'snow_moth')!.weight;
    expect(w(22, 'clear')).toBe(w(12, 'clear') * 3);
    expect(w(12, 'snow')).toBe(w(12, 'clear') * 3);
    expect(bugsAvailableAt('flower', { season: 'winter', hour: 12 }, 'clear')).toEqual([]);
  });

  it('고정 난수로 고른다. 나올 것이 없으면 null', () => {
    expect(rollBugAt(() => 0, 'flower', { season: 'spring', hour: 12 }, 'clear')).toBe('yellow_butterfly');
    expect(rollBugAt(() => 0.999, 'flower', { season: 'spring', hour: 12 }, 'clear')).toBe('honeybee');
    expect(rollBugAt(() => 0, 'tree', { season: 'summer', hour: 23 }, 'clear')).toBe('rhino_beetle');
    expect(rollBugAt(() => 0.5, 'flower', { season: 'autumn', hour: 12 }, 'clear')).toBeNull();
  });

  it('나오는 때·곳 글자와 지금 나오는 것', () => {
    expect(bugHint('firefly')).toContain('🌙 밤');
    expect(bugHint('firefly')).toContain('💧 물가');
    expect(bugHint('snow_moth')).toContain('더 자주');
    expect(bugHint('minnow')).toBe('');
    const now = nowAppearing({ season: 'summer', hour: 22 }, 'clear');
    expect(now.bugs).toEqual(expect.arrayContaining(['firefly', 'rhino_beetle', 'ladybug']));
    expect(now.bugs).not.toContain('cicada');
    expect(now.fish).toEqual(expect.arrayContaining(['pufferfish', 'squid', 'freshwater_shrimp', 'minnow']));
    expect(now.fish).not.toContain('rainbow_fish');
  });
});

describe('업데이트 22-C: 곤충 자리', () => {
  it('30곳 가까이, 네 종류 모두 있고 id 가 겹치지 않는다', () => {
    expect(BUG_SPOTS.length).toBeGreaterThanOrEqual(26);
    expect(new Set(BUG_SPOTS.map((s) => s.id)).size).toBe(BUG_SPOTS.length);
    for (const k of BUG_SPOT_KINDS) expect(BUG_SPOTS.filter((s) => s.kind === k).length, k).toBeGreaterThanOrEqual(5);
  });
  it('자리 가운데가 막히지 않았다', () => {
    for (const s of BUG_SPOTS) expect(isCircleBlocked(s.x, s.z, BUG_BODY_RADIUS), s.id).toBe(false);
    expect(PATHS.length).toBeGreaterThan(0);
  });
});

describe('업데이트 22-C: 돌아다니는 곤충 (bugPositionAt)', () => {
  const inst = (spotId: string, bugId: string, seed: number): BugInstance => ({ spotId, bugId, seed, spawnedAt: 1_000_000 });

  it('같은 입력이면 같은 위치 (서버·클라가 같은 곳을 본다), 모르는 곤충·자리는 null', () => {
    const b = inst(BUG_SPOTS[0].id, 'honeybee', 42);
    expect(bugPositionAt(b, 1_012_345)).toEqual(bugPositionAt({ ...b }, 1_012_345));
    expect(bugPositionAt({ ...b, bugId: 'apple' }, 0)).toBeNull();
    expect(bugPositionAt({ ...b, spotId: 'nope' }, 0)).toBeNull();
  });

  it('모든 자리 × 곤충 × 씨앗으로 4분을 훑어도 늘 돌아다니는 범위 안, 막힌 곳 밖이고, 실제로 움직인다', () => {
    for (const spot of BUG_SPOTS) {
      for (const def of BUG_DEFS.filter((d) => d.spotKinds.includes(spot.kind))) {
        for (const seed of [1, 77, 4021]) {
          const b = inst(spot.id, def.itemId, seed);
          let travelled = 0;
          let prev = bugPositionAt(b, b.spawnedAt)!;
          for (let ms = 0; ms <= 240_000; ms += 400) {
            const p = bugPositionAt(b, b.spawnedAt + ms)!;
            expect(Math.hypot(p.x - spot.x, p.z - spot.z), `${spot.id} ${def.itemId}`).toBeLessThanOrEqual(spot.roam + 1e-6);
            expect(isCircleBlocked(p.x, p.z, BUG_BODY_RADIUS), `${spot.id} ${def.itemId} ${ms}`).toBe(false);
            travelled += Math.hypot(p.x - prev.x, p.z - prev.z);
            prev = p;
          }
          expect(travelled, `${spot.id} ${def.itemId}`).toBeGreaterThan(spot.roam * 4);
        }
      }
    }
  }, 60_000);

  it('곤충마다 움직임이 다르다: 나비는 날고, 애벌레는 땅에서 기고, 귀뚜라미는 통통 뛴다', () => {
    const flower = BUG_SPOTS.find((s) => s.kind === 'flower')!;
    const grass = BUG_SPOTS.find((s) => s.kind === 'grass')!;
    const ys = (b: BugInstance) => Array.from({ length: 50 }, (_, i) => bugPositionAt(b, b.spawnedAt + i * 137)!.y);
    expect(Math.min(...ys(inst(flower.id, 'yellow_butterfly', 3)))).toBeGreaterThan(0.5);
    expect(Math.max(...ys(inst(grass.id, 'caterpillar', 3)))).toBeLessThan(0.1);
    const hop = ys(inst(grass.id, 'cricket', 3));
    expect(Math.max(...hop)).toBeGreaterThan(0.3);
    expect(Math.min(...hop)).toBeLessThan(0.1);
  });
});
