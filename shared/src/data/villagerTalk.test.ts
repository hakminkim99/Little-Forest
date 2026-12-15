import { describe, expect, it } from 'vitest';
import { SEASONS } from './gameTime';
import { MORE_GREETS, SEASON_GREETS, WEATHER_GREETS } from './villagerTalk';
import { VILLAGER_IDS, greetingPool, pickDialogue, type DialogueContext } from './villagers';

/** 업데이트 11: 계절·날씨 대사와 랜덤 인사 */
describe('주민 인사 (업데이트 11)', () => {
  const base: DialogueContext = { visits: 3, sinceLastTalkMs: null, hour: 14, playerName: '숲지기', progress: { inventory: [] }, gotRefill: false };
  const seq = (...vals: number[]) => {
    let i = 0;
    return () => vals[i++ % vals.length];
  };

  it('모든 주민이 시간대마다 인사 5개 이상, 계절마다 2개, 비·눈마다 3개 — 빈 줄·중복 없이', () => {
    for (const id of VILLAGER_IDS) {
      for (const hour of [7, 14, 19, 2]) {
        const pool = greetingPool(id, hour);
        expect(pool.length, `${id} ${hour}`).toBeGreaterThanOrEqual(5);
        expect(new Set(pool).size, `${id} ${hour}`).toBe(pool.length);
      }
      for (const season of SEASONS) expect(SEASON_GREETS[id][season].length, `${id} ${season}`).toBeGreaterThanOrEqual(2);
      expect(WEATHER_GREETS[id].rain.length).toBeGreaterThanOrEqual(3);
      expect(WEATHER_GREETS[id].snow.length).toBeGreaterThanOrEqual(3);
      const all = [
        ...Object.values(MORE_GREETS[id]).flat(),
        ...Object.values(SEASON_GREETS[id]).flat(),
        ...Object.values(WEATHER_GREETS[id]).flat(),
      ];
      for (const l of all) {
        expect(l.trim().length, id).toBeGreaterThan(0);
        // {name} 뒤에 조사를 바로 붙이면 이름에 따라 어색해진다 (예: "{name}가")
        expect(l, id).not.toMatch(/\{name\}(이|가|을|를|은|는|과|와)[^a-zA-Z가-힣]?/u);
      }
    }
  });

  it('직전 인사는 다시 고르지 않는다', () => {
    for (const id of VILLAGER_IDS) {
      let last: string | null = null;
      for (let i = 0; i < 40; i++) {
        // 난수를 0 으로 고정해도 (늘 첫 번째를 고르려 해도) 직전 인사는 빠진다
        const lines = pickDialogue(id, { ...base, lastGreeting: last, random: () => 0 });
        expect(lines[0], id).not.toBe(last);
        last = lines[0];
      }
    }
  });

  it('여러 번 말을 걸면 여러 가지 인사가 나온다 (방문 횟수가 같아도)', () => {
    let last: string | null = null;
    const seen = new Set<string>();
    let r = 0.123;
    const random = () => (r = (r * 9301 + 0.4927) % 1);
    for (let i = 0; i < 60; i++) {
      last = pickDialogue('momo', { ...base, lastGreeting: last, random })[0];
      seen.add(last);
    }
    expect(seen.size).toBeGreaterThanOrEqual(4);
  });

  it('비·눈이 오면 날씨 인사를 한다', () => {
    for (const id of VILLAGER_IDS) {
      const rain = pickDialogue(id, { ...base, weather: 'rain', season: 'spring', random: seq(0.5) })[0];
      expect(WEATHER_GREETS[id].rain.map((l) => l.replaceAll('{name}', '숲지기'))).toContain(rain);
      const snow = pickDialogue(id, { ...base, weather: 'snow', season: 'winter', random: seq(0.5) })[0];
      expect(WEATHER_GREETS[id].snow.map((l) => l.replaceAll('{name}', '숲지기'))).toContain(snow);
    }
    // 대표로 몇 명은 말에 비·눈이 드러난다
    expect(pickDialogue('momo', { ...base, weather: 'rain', random: () => 0 })[0]).toContain('비');
    expect(pickDialogue('momo', { ...base, weather: 'snow', random: () => 0 })[0]).toContain('눈');
  });

  it('맑은 날엔 그 계절 인사가 섞여 나오고, 다른 계절 인사는 나오지 않는다', () => {
    for (const id of VILLAGER_IDS) {
      const pool = greetingPool(id, 14, 'autumn', 'clear');
      for (const l of SEASON_GREETS[id].autumn) expect(pool).toContain(l);
      for (const l of SEASON_GREETS[id].spring) expect(pool).not.toContain(l);
      // 난수 끝(0.999…)을 고르면 목록 맨 끝 = 계절 인사
      const lines = pickDialogue(id, { ...base, season: 'autumn', weather: 'clear', random: () => 0.9999 });
      expect(SEASON_GREETS[id].autumn.map((l) => l.replaceAll('{name}', '숲지기'))).toContain(lines[0]);
    }
  });

  it('"또 왔네"도 직전 대사를 빼고 고른다', () => {
    const first = pickDialogue('yeoul', { ...base, sinceLastTalkMs: 60_000, random: () => 0 })[0];
    const second = pickDialogue('yeoul', { ...base, sinceLastTalkMs: 60_000, lastGreeting: first, random: () => 0 })[0];
    expect(second).not.toBe(first);
  });

  it('처음 만날 때는 늘 정해진 자기소개 (랜덤 아님)', () => {
    const a = pickDialogue('momo', { ...base, visits: 0, weather: 'rain', random: () => 0 });
    const b = pickDialogue('momo', { ...base, visits: 0, weather: 'snow', random: () => 0.9 });
    expect(a).toEqual(b);
  });
});
