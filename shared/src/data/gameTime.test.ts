import { describe, expect, it } from 'vitest';
import {
  DAYS_PER_SEASON,
  GAME_DAY_MS,
  GAME_EPOCH_MS,
  GAME_HOUR_MS,
  SEASONS,
  WEATHER_CHANCES,
  WEATHER_SLOT_HOURS,
  formatGameClock,
  formatSeasonDay,
  gameTimeAt,
  nextWeatherChangeAt,
  weatherAt,
  weatherForSlot,
  weatherSlotAt,
} from './gameTime';

describe('업데이트 10: 숲의 시계', () => {
  it('숲의 1시간 = 실제 2분, 하루 = 48분, 한 계절 = 숲의 30일 = 실제 24시간', () => {
    expect(GAME_HOUR_MS).toBe(120_000);
    expect(GAME_DAY_MS).toBe(48 * 60_000);
    expect(DAYS_PER_SEASON * GAME_DAY_MS).toBe(24 * 3600_000);
    expect(WEATHER_SLOT_HOURS * GAME_HOUR_MS).toBe(8 * 60_000);
  });

  it('기준점은 봄 1일 아침 6시, 2분마다 한 시간씩 흐른다', () => {
    const t0 = gameTimeAt(GAME_EPOCH_MS);
    expect(t0).toMatchObject({ dayIndex: 0, season: 'spring', dayOfSeason: 1, year: 1 });
    expect(t0.hour).toBeCloseTo(6);
    expect(gameTimeAt(GAME_EPOCH_MS + GAME_HOUR_MS * 3).hour).toBeCloseTo(9);
    // 18시간 뒤 = 다음 날 0시
    const next = gameTimeAt(GAME_EPOCH_MS + GAME_HOUR_MS * 18);
    expect(next.dayIndex).toBe(1);
    expect(next.dayOfSeason).toBe(2);
    expect(next.hour).toBeCloseTo(0);
  });

  it('실제 하루마다 봄 → 여름 → 가을 → 겨울 → 다음 해 봄', () => {
    const day = 24 * 3600_000;
    const at = (realDays: number) => gameTimeAt(GAME_EPOCH_MS + realDays * day + 60_000);
    expect([0, 1, 2, 3, 4].map((d) => at(d).season)).toEqual(['spring', 'summer', 'autumn', 'winter', 'spring']);
    expect(at(4).year).toBe(2);
    // 기준점 이전 시각도 오류 없이 (겨울 마지막 날)
    const before = gameTimeAt(GAME_EPOCH_MS - GAME_DAY_MS);
    expect(before.season).toBe('winter');
    expect(before.hour).toBeGreaterThanOrEqual(0);
    expect(before.hour).toBeLessThan(24);
  });

  it('시각 글자', () => {
    expect(formatGameClock(0)).toBe('오전 12:00');
    expect(formatGameClock(9.34)).toBe('오전 9:20');
    expect(formatGameClock(13.99)).toBe('오후 1:50');
    expect(formatGameClock(23.5)).toBe('오후 11:30');
    expect(formatSeasonDay(gameTimeAt(GAME_EPOCH_MS))).toBe('🌸 봄 1일');
  });
});

describe('업데이트 10: 날씨 (비·눈은 랜덤, 하지만 같은 시각이면 모두 같다)', () => {
  it('같은 날씨 칸 안에서는 바뀌지 않고, 다음 칸 시작 시각을 안다', () => {
    const t = GAME_EPOCH_MS + 12345678;
    const slot = weatherSlotAt(t);
    const next = nextWeatherChangeAt(t);
    expect(next).toBeGreaterThan(t);
    expect(weatherSlotAt(next)).toBe(slot + 1);
    expect(weatherSlotAt(next - 1)).toBe(slot);
    expect(weatherAt(next - 1)).toBe(weatherAt(t));
  });

  it('겨울에만 눈, 겨울엔 비가 오지 않는다', () => {
    const counts: Record<string, Record<string, number>> = {};
    for (let slot = 0; slot < 6 * 4 * 50; slot++) {
      const ms = GAME_EPOCH_MS + (slot * WEATHER_SLOT_HOURS - 6) * GAME_HOUR_MS + 1000;
      const season = gameTimeAt(ms).season;
      const w = weatherForSlot(slot);
      counts[season] ??= { clear: 0, rain: 0, snow: 0 };
      counts[season][w]++;
    }
    expect(counts.winter.rain).toBe(0);
    for (const s of ['spring', 'summer', 'autumn'] as const) expect(counts[s].snow).toBe(0);
  });

  it('긴 시간 동안 비·눈이 계절 확률에 가깝게 온다 (결정적 난수)', () => {
    const total: Record<string, { n: number; wet: number }> = {};
    for (let slot = 0; slot < 20000; slot++) {
      const ms = GAME_EPOCH_MS + (slot * WEATHER_SLOT_HOURS - 6) * GAME_HOUR_MS + 1000;
      const season = gameTimeAt(ms).season;
      total[season] ??= { n: 0, wet: 0 };
      total[season].n++;
      if (weatherForSlot(slot) !== 'clear') total[season].wet++;
    }
    for (const s of SEASONS) {
      const want = WEATHER_CHANCES[s].rain + WEATHER_CHANCES[s].snow;
      expect(Math.abs(total[s].wet / total[s].n - want), s).toBeLessThan(0.04);
    }
  });
});
