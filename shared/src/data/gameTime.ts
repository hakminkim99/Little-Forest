/**
 * 업데이트 10: 작은 숲의 시계 — 인게임 시간·계절·날씨.
 *
 * 실제 24시간을 따르지 않고, 숲만의 빠른 시계를 쓴다.
 *  - 숲의 1시간 = 실제 2분 → 숲의 하루(24시간) = 실제 48분
 *  - 한 계절 = 숲의 30일 = 실제 24시간 → 봄 → 여름 → 가을 → 겨울이 실제 나흘마다 한 바퀴
 *  - 날씨는 숲의 4시간(실제 8분)마다 새로 정한다. 비·눈은 계절별 확률로 "랜덤"이지만,
 *    같은 시각이면 누구의 화면에서도 같은 날씨가 되도록 시각에서 계산한 결정적 난수를 쓴다 (서버·DB 를 거치지 않음).
 *
 * 모든 값은 "서버 시각(ms)" 하나로 정해진다. 화면은 입장할 때 받은 서버 시각과 내 시계의 차이를 보정해서 쓴다
 * (activityStore.clockOffset) → 친구와 내 화면의 시간·계절·날씨가 같다.
 */

/** 숲의 1시간 = 실제 2분 */
export const GAME_HOUR_MS = 2 * 60_000;
/** 숲의 하루 = 실제 48분 */
export const GAME_DAY_MS = 24 * GAME_HOUR_MS;
/** 한 계절 = 숲의 30일 (= 실제 24시간) */
export const DAYS_PER_SEASON = 30;
/** 날씨가 바뀌는 간격 (숲의 4시간 = 실제 8분) */
export const WEATHER_SLOT_HOURS = 4;
/**
 * 숲 시계의 기준점: 2026-12-15 00:00 UTC (한국 시간 오전 9시) = 봄 1일 아침 6시.
 * 이 값을 바꾸면 모든 마을의 시간·계절이 한꺼번에 바뀐다.
 */
export const GAME_EPOCH_MS = Date.UTC(2026, 11, 15, 0, 0, 0);
/** 기준점의 숲 시각 (아침 6시) */
const EPOCH_HOUR = 6;

export const SEASONS = ['spring', 'summer', 'autumn', 'winter'] as const;
export type Season = (typeof SEASONS)[number];

export const SEASON_INFO: Record<Season, { emoji: string; name: string }> = {
  spring: { emoji: '🌸', name: '봄' },
  summer: { emoji: '🌻', name: '여름' },
  autumn: { emoji: '🍁', name: '가을' },
  winter: { emoji: '⛄', name: '겨울' },
};

export const WEATHERS = ['clear', 'rain', 'snow'] as const;
export type Weather = (typeof WEATHERS)[number];

export const WEATHER_INFO: Record<Weather, { emoji: string; name: string }> = {
  clear: { emoji: '☀️', name: '맑음' },
  rain: { emoji: '🌧️', name: '비' },
  snow: { emoji: '❄️', name: '눈' },
};

/**
 * 계절별 비·눈이 올 확률 (날씨 칸 하나마다). 나머지는 맑음.
 * 봄비 30% · 여름 소나기 35% · 가을비 20% · 겨울 눈 45% (겨울엔 비 대신 눈만)
 */
export const WEATHER_CHANCES: Record<Season, { rain: number; snow: number }> = {
  spring: { rain: 0.3, snow: 0 },
  summer: { rain: 0.35, snow: 0 },
  autumn: { rain: 0.2, snow: 0 },
  winter: { rain: 0, snow: 0.45 },
};

export interface GameTime {
  /** 기준점부터 지난 숲의 날 수 (0 부터) */
  dayIndex: number;
  /** 0 이상 24 미만 (소수점 = 분) */
  hour: number;
  season: Season;
  /** 이번 계절의 며칠째 (1 ~ DAYS_PER_SEASON) */
  dayOfSeason: number;
  /** 몇 번째 해 (1 부터) */
  year: number;
}

function totalHoursAt(serverMs: number): number {
  return (serverMs - GAME_EPOCH_MS) / GAME_HOUR_MS + EPOCH_HOUR;
}

function mod(a: number, n: number): number {
  return ((a % n) + n) % n;
}

/** 서버 시각(ms) → 숲의 시각·계절 */
export function gameTimeAt(serverMs: number): GameTime {
  const total = totalHoursAt(serverMs);
  const dayIndex = Math.floor(total / 24);
  const hour = mod(total, 24);
  const seasonIndex = mod(Math.floor(dayIndex / DAYS_PER_SEASON), SEASONS.length);
  return {
    dayIndex,
    hour,
    season: SEASONS[seasonIndex],
    dayOfSeason: mod(dayIndex, DAYS_PER_SEASON) + 1,
    year: Math.floor(dayIndex / (DAYS_PER_SEASON * SEASONS.length)) + 1,
  };
}

/** 정수 하나를 0 이상 1 미만의 난수로 (같은 값 → 언제나 같은 결과) */
export function hashUnit(n: number): number {
  let h = (Math.floor(n) ^ 0x9e3779b9) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return h / 4294967296;
}

/** 날씨 칸 번호 (숲의 4시간마다 하나) */
export function weatherSlotAt(serverMs: number): number {
  return Math.floor(totalHoursAt(serverMs) / WEATHER_SLOT_HOURS);
}

/** 날씨 칸 하나의 날씨 (그 칸이 시작할 때의 계절 확률로 정한다) */
export function weatherForSlot(slot: number): Weather {
  const startHours = slot * WEATHER_SLOT_HOURS;
  const startMs = GAME_EPOCH_MS + (startHours - EPOCH_HOUR) * GAME_HOUR_MS;
  const { season } = gameTimeAt(startMs + 1);
  const chance = WEATHER_CHANCES[season];
  const u = hashUnit(slot);
  if (u < chance.snow) return 'snow';
  if (u < chance.snow + chance.rain) return 'rain';
  return 'clear';
}

/** 지금 날씨 */
export function weatherAt(serverMs: number): Weather {
  return weatherForSlot(weatherSlotAt(serverMs));
}

/** 다음에 날씨가 바뀔 수 있는 시각 (서버 ms) */
export function nextWeatherChangeAt(serverMs: number): number {
  const next = weatherSlotAt(serverMs) + 1;
  return GAME_EPOCH_MS + (next * WEATHER_SLOT_HOURS - EPOCH_HOUR) * GAME_HOUR_MS;
}

/** 숲의 시각을 "오전 9:20" 처럼 (10분 단위) */
export function formatGameClock(hour: number): string {
  const h = mod(hour, 24);
  let hh = Math.floor(h);
  let mm = Math.floor(((h - hh) * 60) / 10) * 10;
  if (mm >= 60) {
    mm = 0;
    hh = (hh + 1) % 24;
  }
  const ampm = hh < 12 ? '오전' : '오후';
  const h12 = hh % 12 === 0 ? 12 : hh % 12;
  return `${ampm} ${h12}:${String(mm).padStart(2, '0')}`;
}

/** "🌸 봄 3일" */
export function formatSeasonDay(t: GameTime): string {
  const info = SEASON_INFO[t.season];
  return `${info.emoji} ${info.name} ${t.dayOfSeason}일`;
}
