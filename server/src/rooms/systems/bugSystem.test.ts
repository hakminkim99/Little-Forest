/**
 * 업데이트 22-C 단위 테스트 — 마을 곤충의 등장·사라짐·잡기. 시계와 난수를 주입해서 시험한다.
 */
import { describe, expect, it } from 'vitest';
import { MapSchema } from '@colyseus/schema';
import { BUG_LIFETIME_MS, BUG_MAX_ACTIVE, BUG_RESPAWN_MS, GAME_HOUR_MS, bugAvailable, gameTimeAt, getBugDef, getBugSpot, weatherAt, type Season } from '@little-forest/shared';
import { BugState } from '../schema/VillageState';
import { BugSystem } from './bugSystem';

/** 그 계절·시간대(낮 12시 / 밤 22시)가 되는 서버 시각 */
function timeAt(season: Season, hour: number): number {
  for (let ms = Date.UTC(2027, 0, 1); ; ms += GAME_HOUR_MS / 4) {
    const t = gameTimeAt(ms);
    if (t.season === season && Math.abs(t.hour - hour) < 0.3) return ms;
  }
}

function setup(start: number, random: () => number = Math.random) {
  const clock = { t: start };
  const bugs = new MapSchema<BugState>();
  let changes = 0;
  const sys = new BugSystem(bugs, { now: () => clock.t, random, onChange: () => changes++ });
  return { sys, bugs, clock, changes: () => changes };
}

let seed = 7;
const lcg = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

describe('BugSystem (업데이트 22-C)', () => {
  it('서버 틱마다 하나씩 늘어 최대 8마리까지, 지금 계절·시각에 맞는 곤충만, 자리는 겹치지 않는다', () => {
    const { sys, bugs, clock, changes } = setup(timeAt('spring', 12), lcg);
    for (let i = 0; i < 40; i++) {
      clock.t += 100;
      sys.step();
    }
    expect(bugs.size).toBe(BUG_MAX_ACTIVE);
    expect(changes()).toBe(BUG_MAX_ACTIVE);
    const spots = new Set<string>();
    const time = gameTimeAt(clock.t);
    for (const b of bugs.values()) {
      const def = getBugDef(b.bugId)!;
      expect(bugAvailable(def, time), b.bugId).toBe(true);
      expect(def.spotKinds).toContain(getBugSpot(b.spotId)!.kind);
      expect(spots.has(b.spotId)).toBe(false);
      spots.add(b.spotId);
      expect(b.spawnedAt).toBeGreaterThan(0);
    }
  });

  it('여름 밤에는 반딧불이·장수풍뎅이 같은 밤 곤충, 낮 곤충(매미·꿀벌)은 없다', () => {
    const { sys, bugs, clock } = setup(timeAt('summer', 22), lcg);
    for (let i = 0; i < 20; i++) {
      clock.t += 50;
      sys.step();
    }
    expect(bugs.size).toBeGreaterThan(0);
    for (const b of bugs.values()) expect(['cicada', 'honeybee', 'yellow_butterfly', 'dragonfly', 'cricket', 'snow_moth', 'caterpillar']).not.toContain(b.bugId);
    expect(weatherAt(clock.t)).toBeDefined();
  });

  it('수명이 다하면 사라지고, 그 자리는 30~90초 뒤에야 다시 채워진다', () => {
    const { sys, bugs, clock } = setup(timeAt('spring', 12), () => 0.5);
    sys.step();
    expect(bugs.size).toBe(1);
    const [id, first] = [...bugs.entries()][0];
    const spot = first.spotId;
    clock.t += (BUG_LIFETIME_MS.min + BUG_LIFETIME_MS.max) / 2 + 1;
    sys.step();
    expect(bugs.has(id)).toBe(false);
    // 같은 자리는 다시 채워지기 전까지 쓰지 않는다
    for (let i = 0; i < 10; i++) {
      clock.t += 100;
      sys.step();
      for (const b of bugs.values()) expect(b.spotId).not.toBe(spot);
    }
    clock.t += BUG_RESPAWN_MS.max;
    expect(() => sys.step()).not.toThrow();
  });

  it('같은 곤충은 한 번만 잡힌다. 저장 실패면 그대로 되돌아오고, 성공하면 자리가 쉰다', () => {
    const { sys, bugs, clock } = setup(timeAt('spring', 12), lcg);
    sys.step();
    const id = [...bugs.keys()][0];
    const before = sys.get(id)!;
    expect(sys.take(id)).toBe(true);
    expect(sys.take(id)).toBe(false);
    expect(bugs.has(id)).toBe(false);
    sys.restore(id);
    expect(sys.get(id)).toEqual(before); // 같은 길을 계속 돌아다닌다
    expect(sys.take(id)).toBe(true);
    sys.confirm(id);
    clock.t += 100;
    sys.step();
    expect(sys.get(id)).toBeUndefined();
    for (const b of bugs.values()) expect(b.spotId).not.toBe(before.spotId);
    expect(sys.take('nope')).toBe(false);
  });

  it('잡는 중인 곤충도 8마리 한도에 들어간다', () => {
    const { sys, bugs, clock } = setup(timeAt('spring', 12), lcg);
    for (let i = 0; i < 20; i++) {
      clock.t += 10;
      sys.step();
    }
    const id = [...bugs.keys()][0];
    sys.take(id);
    clock.t += 10;
    sys.step();
    expect(bugs.size).toBe(BUG_MAX_ACTIVE - 1);
  });
});
