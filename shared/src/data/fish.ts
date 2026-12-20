/**
 * 업데이트 22-C: 계절 물고기 — 연못·강·바다 세 물가와 물고기 출현표.
 *
 * - 어떤 물고기가 나오는지는 게임 서버가 **서버 시각**(gameTimeAt·weatherAt)과 서버 난수로 정한다.
 *   클라가 보낸 계절·시간·물고기 id 는 쓰지 않는다. 클라는 이 표를 도감·"지금 나오는 것" 표시에만 쓴다.
 * - 물가마다 조건 없는 물고기가 있어 어느 때든 나오는 것이 0종인 경우가 없다.
 * - 연못의 예전 3종(송사리·붕어·비단잉어)의 가중치는 예전 FISH_TABLE 그대로다.
 */
import { WORLD } from '../constants';
import { distanceToSegment, type Vec2 } from '../math';
import { BRIDGE, POND, RIVER, STEPPING_STONES } from '../world/layout';
import { SEASON_INFO, type GameTime, type Season, type Weather } from './gameTime';
import type { CollectibleId } from './items';
import type { Random } from './activities';

export const FISHING_WATERS = ['pond', 'river', 'sea'] as const;
export type FishingWater = (typeof FISHING_WATERS)[number];

export const FISHING_WATER_INFO: Record<FishingWater, { emoji: string; name: string }> = {
  pond: { emoji: '🪷', name: '연못' },
  river: { emoji: '🏞️', name: '강' },
  sea: { emoji: '🌊', name: '바다' },
};

/** 게임 시각 범위 [from, to) — from > to 면 자정을 넘는 범위 (밤) */
export interface HourRange {
  from: number;
  to: number;
}
export const DAY_HOURS: HourRange = { from: 6, to: 18 };
export const NIGHT_HOURS: HourRange = { from: 18, to: 6 };

export function inHours(hour: number, range: HourRange): boolean {
  return range.from <= range.to ? hour >= range.from && hour < range.to : hour >= range.from || hour < range.to;
}

/** "☀️ 낮" · "🌙 밤" · '' (아무 때나) */
export function hoursLabel(range: HourRange | undefined): string {
  if (!range) return '';
  if (range.from === DAY_HOURS.from && range.to === DAY_HOURS.to) return '☀️ 낮';
  if (range.from === NIGHT_HOURS.from && range.to === NIGHT_HOURS.to) return '🌙 밤';
  return `🕒 ${range.from}~${range.to}시`;
}

export const WEATHER_LABEL: Record<Weather, string> = { clear: '☀️ 맑은 날', rain: '🌧️ 비 오는 날', snow: '❄️ 눈 오는 날' };

export interface FishDef {
  itemId: CollectibleId;
  water: FishingWater;
  /** 없으면 사계절 */
  seasons?: readonly Season[];
  /** 없으면 아무 때나 */
  hours?: HourRange;
  /** 없으면 아무 날씨 */
  weather?: readonly Weather[];
  weight: number;
}

export const FISH_DEFS: readonly FishDef[] = [
  // 연못 (예전 3종 그대로 + 계절 2종)
  { itemId: 'minnow', water: 'pond', weight: 52 },
  { itemId: 'crucian', water: 'pond', weight: 36 },
  { itemId: 'koi', water: 'pond', weight: 12 },
  { itemId: 'freshwater_shrimp', water: 'pond', seasons: ['summer'], weight: 24 },
  { itemId: 'goldfish', water: 'pond', seasons: ['spring'], weight: 20 },
  // 강
  { itemId: 'pale_chub', water: 'river', weight: 50 },
  { itemId: 'mandarin_fish', water: 'river', hours: NIGHT_HOURS, weight: 18 },
  { itemId: 'sweetfish', water: 'river', seasons: ['summer'], weight: 22 },
  { itemId: 'smelt', water: 'river', seasons: ['winter'], weight: 24 },
  // 바다
  { itemId: 'mackerel', water: 'sea', weight: 45 },
  { itemId: 'horse_mackerel', water: 'sea', weight: 35 },
  { itemId: 'pufferfish', water: 'sea', seasons: ['summer'], hours: NIGHT_HOURS, weight: 12 },
  { itemId: 'squid', water: 'sea', hours: NIGHT_HOURS, weight: 16 },
  { itemId: 'rainbow_fish', water: 'sea', weather: ['rain'], weight: 3 },
];

export function getFishDef(itemId: string): FishDef | undefined {
  return FISH_DEFS.find((f) => f.itemId === itemId);
}

export function fishAvailable(def: FishDef, time: Pick<GameTime, 'season' | 'hour'>, weather: Weather): boolean {
  if (def.seasons && !def.seasons.includes(time.season)) return false;
  if (def.hours && !inHours(time.hour, def.hours)) return false;
  if (def.weather && !def.weather.includes(weather)) return false;
  return true;
}

/** 지금 그 물가에서 나올 수 있는 물고기 (가중치 포함) */
export function fishTableFor(water: FishingWater, time: Pick<GameTime, 'season' | 'hour'>, weather: Weather): FishDef[] {
  return FISH_DEFS.filter((f) => f.water === water && fishAvailable(f, time, weather));
}

/** 서버가 시각·날씨로 물고기를 고른다. 조건에 맞는 것이 없으면(있을 수 없지만) 그 물가의 첫 물고기 */
export function rollFishAt(random: Random, water: FishingWater, time: Pick<GameTime, 'season' | 'hour'>, weather: Weather): CollectibleId {
  const table = fishTableFor(water, time, weather);
  const fallback = FISH_DEFS.find((f) => f.water === water)!.itemId;
  const total = table.reduce((s, f) => s + f.weight, 0);
  if (total <= 0) return fallback;
  let r = random() * total;
  for (const f of table) {
    r -= f.weight;
    if (r < 0) return f.itemId;
  }
  return table[table.length - 1]?.itemId ?? fallback;
}

// ───────────── 물가 ─────────────

/** 연못 둑 (예전 canFishFrom 과 같은 값) */
export const POND_FISHING = { min: POND.waterRadius + 0.2, max: POND.waterRadius + 1.9 } as const;
/** 강 둑: 강 가운데 선에서 이만큼 떨어진 곳 */
export const RIVER_FISHING = { min: RIVER.width / 2 + 0.2, max: RIVER.width / 2 + 1.8 } as const;
/** 다리·징검다리 중심에서 이 거리 안은 강 낚시 자리가 아니다 */
export const CROSSING_CLEARANCE = 1.5;
/** 바다: 걸을 수 있는 가장자리 띠 */
export const SEA_FISHING_MIN_RADIUS = WORLD.WALKABLE_RADIUS - 1.2;

function nearCrossing(x: number, z: number): boolean {
  return (
    Math.hypot(x - BRIDGE.x, z - BRIDGE.z) < BRIDGE.length / 2 + CROSSING_CLEARANCE ||
    Math.hypot(x - STEPPING_STONES.x, z - STEPPING_STONES.z) < STEPPING_STONES.length / 2 + CROSSING_CLEARANCE
  );
}

/** 강 가운데 선에서 가장 가까운 점과 거리 */
function nearestRiverPoint(x: number, z: number): { point: Vec2; distance: number } {
  const pts = RIVER.points;
  let best = { point: pts[0], distance: Infinity };
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const d = distanceToSegment({ x, z }, a, b);
    if (d < best.distance) {
      const abx = b.x - a.x;
      const abz = b.z - a.z;
      const len2 = abx * abx + abz * abz;
      const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - a.x) * abx + (z - a.z) * abz) / len2));
      best = { point: { x: a.x + abx * t, z: a.z + abz * t }, distance: d };
    }
  }
  return best;
}

/** 여기 서서 낚시할 수 있는 물가 (연못 → 강 → 바다 순서로 본다). 마을 공간의 좌표만 넣는다 */
export function fishingWaterAt(x: number, z: number): FishingWater | null {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
  const r = Math.hypot(x, z);
  if (r > WORLD.WALKABLE_RADIUS + 0.01) return null;
  const pond = Math.hypot(x - POND.x, z - POND.z);
  if (pond >= POND_FISHING.min && pond <= POND_FISHING.max) return 'pond';
  if (pond < POND_FISHING.min) return null; // 연못 물 위
  const river = nearestRiverPoint(x, z).distance;
  if (river >= RIVER_FISHING.min && river <= RIVER_FISHING.max && !nearCrossing(x, z)) return 'river';
  if (river < RIVER_FISHING.min) return null; // 강물 위·다리·징검다리 위
  if (r >= SEA_FISHING_MIN_RADIUS) return 'sea';
  return null;
}

/** 물을 바라보는 방향 (rotY) */
export function faceToWater(x: number, z: number, water: FishingWater): number {
  if (water === 'pond') return Math.atan2(POND.x - x, POND.z - z);
  if (water === 'river') {
    const p = nearestRiverPoint(x, z).point;
    return Math.atan2(p.x - x, p.z - z);
  }
  return Math.atan2(x, z); // 바다: 섬 바깥쪽
}

/** 찌가 떨어지는 거리 (화면용). 바다는 모래 해변 너머 물 위까지 */
export function bobberDistanceFor(water: FishingWater | null, x = 0, z = 0): number {
  if (water !== 'sea') return 2.4;
  return Math.max(2.4, WORLD.BEACH_RADIUS + 0.8 - Math.hypot(x, z));
}

// ───────────── 도감 표시 ─────────────

/** 나오는 때·곳: "🌸 봄 · 🌙 밤 · 🌊 바다" (모르는 id 면 '') */
export function fishHint(itemId: string): string {
  const def = getFishDef(itemId);
  if (!def) return '';
  const parts: string[] = [];
  if (def.seasons) parts.push(def.seasons.map((s) => `${SEASON_INFO[s].emoji} ${SEASON_INFO[s].name}`).join(' '));
  const h = hoursLabel(def.hours);
  if (h) parts.push(h);
  if (def.weather) parts.push(def.weather.map((w) => WEATHER_LABEL[w]).join(' '));
  const place = FISHING_WATER_INFO[def.water];
  parts.push(`${place.emoji} ${place.name}`);
  return parts.join(' · ');
}
