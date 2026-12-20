/**
 * 업데이트 22-C: 마을 곤충 — 곤충 출현표, 나타나는 자리, 돌아다니는 길.
 *
 * - 어떤 곤충이 어느 자리에 언제 나오는지는 게임 서버(BugSystem)가 서버 시각·서버 난수로 정한다.
 *   한 공간(마을)에 동시에 최대 BUG_MAX_ACTIVE 마리. 상태는 서버 메모리만 쓰고, DB 는 잡았을 때 한 번만 부른다.
 * - 곤충은 자리 둘레를 계속 돌아다닌다. 위치는 bugPositionAt(곤충, 서버 시각) 하나로 정해진다:
 *   생긴 시각·서버가 정한 씨앗값(seed)만으로 계산하므로 서버(잡기 거리 확인)와 클라(그리기)가 같은 곳을 보고,
 *   위치를 매번 보내지 않는다.
 * - 돌아다니는 범위(roam)는 자리마다 미리 계산해서 막힌 곳(건물·물·나무 줄기)에 들어가지 않게 한다 (테스트로 확인).
 * - 무섭거나 징그럽지 않게: 사람이 다가와도 도망가지 않고, 잡기 실패 확률도 없다.
 */
import { WORLD_COLLIDERS, isCircleBlocked } from '../world/colliders';
import { POND, RIVER, STEPPING_STONES, BRIDGE } from '../world/layout';
import { WORLD } from '../constants';
import { densifyPolyline } from '../math';
import { GATHER_SPOTS, gatherSpotSpace, type GatherKind, type Random } from './activities';
import { SEASON_INFO, hashUnit, type GameTime, type Season, type Weather } from './gameTime';
import { DAY_HOURS, FISH_DEFS, NIGHT_HOURS, WEATHER_LABEL, fishAvailable, hoursLabel, inHours, type HourRange } from './fish';
import type { CollectibleId } from './items';

export const BUG_SPOT_KINDS = ['flower', 'tree', 'water', 'grass'] as const;
export type BugSpotKind = (typeof BUG_SPOT_KINDS)[number];
export const BUG_SPOT_INFO: Record<BugSpotKind, { emoji: string; name: string }> = {
  flower: { emoji: '🌷', name: '꽃밭' },
  tree: { emoji: '🌳', name: '나무' },
  water: { emoji: '💧', name: '물가' },
  grass: { emoji: '🌿', name: '풀밭' },
};

/** 돌아다니는 모양 */
export type BugMotion = 'flutter' | 'dart' | 'hop' | 'crawl' | 'circle';

export interface BugDef {
  itemId: CollectibleId;
  /** 없으면 사계절 */
  seasons?: readonly Season[];
  /** 없으면 아무 때나 */
  hours?: HourRange;
  spotKinds: readonly BugSpotKind[];
  weight: number;
  /** 이 때·날씨에는 가중치 × factor (나오는 조건이 아니라 "더 자주") */
  boost?: { hours?: HourRange; weather?: readonly Weather[]; factor: number };
  motion: BugMotion;
}

export const BUG_DEFS: readonly BugDef[] = [
  { itemId: 'yellow_butterfly', seasons: ['spring'], hours: DAY_HOURS, spotKinds: ['flower'], weight: 30, motion: 'flutter' },
  { itemId: 'ladybug', seasons: ['spring', 'summer'], spotKinds: ['flower', 'grass'], weight: 25, motion: 'crawl' },
  { itemId: 'honeybee', seasons: ['spring', 'summer'], hours: DAY_HOURS, spotKinds: ['flower'], weight: 25, motion: 'flutter' },
  { itemId: 'caterpillar', seasons: ['spring'], spotKinds: ['grass'], weight: 20, motion: 'crawl' },
  { itemId: 'cicada', seasons: ['summer'], hours: DAY_HOURS, spotKinds: ['tree'], weight: 25, motion: 'circle' },
  { itemId: 'rhino_beetle', seasons: ['summer'], hours: NIGHT_HOURS, spotKinds: ['tree'], weight: 12, motion: 'crawl' },
  { itemId: 'firefly', seasons: ['summer'], hours: NIGHT_HOURS, spotKinds: ['water'], weight: 18, motion: 'flutter' },
  { itemId: 'dragonfly', seasons: ['autumn'], hours: DAY_HOURS, spotKinds: ['water'], weight: 28, motion: 'dart' },
  { itemId: 'cricket', seasons: ['autumn'], hours: NIGHT_HOURS, spotKinds: ['grass'], weight: 25, motion: 'hop' },
  // 겨울 내내 (지시서는 "겨울 밤·눈"이지만 그러면 겨울에 곤충이 거의 없어서 넓혔다). 밤이나 눈 오는 날은 3배 자주
  { itemId: 'snow_moth', seasons: ['winter'], spotKinds: ['grass', 'tree'], weight: 10, boost: { hours: NIGHT_HOURS, weather: ['snow'], factor: 3 }, motion: 'flutter' },
];
export const BUG_IDS: readonly CollectibleId[] = BUG_DEFS.map((b) => b.itemId);

export function getBugDef(itemId: string): BugDef | undefined {
  return BUG_DEFS.find((b) => b.itemId === itemId);
}

/** 한 공간(마을)에 동시에 나와 있는 곤충 수 상한 */
export const BUG_MAX_ACTIVE = 8;
/** 나와 있다가 저절로 사라지기까지 (2~4분) */
export const BUG_LIFETIME_MS = { min: 120_000, max: 240_000 } as const;
/** 잡히거나 사라진 자리가 다시 채워지기까지 (30~90초) */
export const BUG_RESPAWN_MS = { min: 30_000, max: 90_000 } as const;
/** 곤충 이 거리 안에서 잡기 시작할 수 있다 (서버는 네트워크 여유 BUG_CATCH_GRACE 를 더 준다) */
export const BUG_CATCH_REACH = 1.5;
export const BUG_CATCH_GRACE = 0.5;
/** 잡는 동작 시간 (움직이면 취소) */
export const BUG_CATCH_MS = 1000;

export function bugAvailable(def: BugDef, time: Pick<GameTime, 'season' | 'hour'>): boolean {
  if (def.seasons && !def.seasons.includes(time.season)) return false;
  if (def.hours && !inHours(time.hour, def.hours)) return false;
  return true;
}

/** 지금 이 가중치 (나오지 않으면 0) */
export function bugWeightAt(def: BugDef, time: Pick<GameTime, 'season' | 'hour'>, weather: Weather): number {
  if (!bugAvailable(def, time)) return 0;
  const b = def.boost;
  if (b && ((b.hours && inHours(time.hour, b.hours)) || (b.weather && b.weather.includes(weather)))) return def.weight * b.factor;
  return def.weight;
}

/** 이 종류의 자리에 지금 나올 수 있는 곤충 (가중치 포함) */
export function bugsAvailableAt(kind: BugSpotKind, time: Pick<GameTime, 'season' | 'hour'>, weather: Weather): { def: BugDef; weight: number }[] {
  return BUG_DEFS.filter((d) => d.spotKinds.includes(kind))
    .map((def) => ({ def, weight: bugWeightAt(def, time, weather) }))
    .filter((x) => x.weight > 0);
}

/** 서버가 시각·날씨로 곤충을 고른다 (나올 것이 없으면 null) */
export function rollBugAt(random: Random, kind: BugSpotKind, time: Pick<GameTime, 'season' | 'hour'>, weather: Weather): CollectibleId | null {
  const table = bugsAvailableAt(kind, time, weather);
  const total = table.reduce((s, x) => s + x.weight, 0);
  if (total <= 0) return null;
  let r = random() * total;
  for (const x of table) {
    r -= x.weight;
    if (r < 0) return x.def.itemId;
  }
  return table[table.length - 1].def.itemId;
}

// ───────────── 나타나는 자리 ─────────────

export interface BugSpot {
  id: string;
  kind: BugSpotKind;
  x: number;
  z: number;
  /** 이 자리 둘레에서 돌아다니는 반지름 (막힌 곳이 없는 범위) */
  roam: number;
}

/** 곤충 몸이 차지하는 크기 — 이 반지름이 막힌 곳과 겹치지 않는 길만 쓴다 */
export const BUG_BODY_RADIUS = 0.15;
const ROAM_CHOICES = [3.5, 3, 2.5, 2, 1.6, 1.2, 0.9] as const;
/** 자리끼리 떨어진 거리 (한곳에 몰리지 않게) */
const SPOT_SPACING = 6;

/** 원판(반지름 r) 안 어디에도 곤충 몸이 막힌 곳과 겹치지 않는지. 0.2m 간격으로 찍고 그 간격만큼 몸을 키워서 본다 */
function freeDisc(x: number, z: number, r: number): boolean {
  if (Math.hypot(x, z) > WORLD.WALKABLE_RADIUS - r - 0.6) return false;
  const near = WORLD_COLLIDERS.filter((c) => Math.hypot(c.x - x, c.z - z) < r + 1 + (c.type === 'circle' ? c.r : Math.hypot(c.hw, c.hd)));
  const body = BUG_BODY_RADIUS + 0.15;
  if (isCircleBlocked(x, z, body, near)) return false;
  const rings = Math.ceil(r / 0.2);
  for (let k = 1; k <= rings; k++) {
    const rr = (r * k) / rings;
    const n = Math.max(8, Math.ceil((2 * Math.PI * rr) / 0.2));
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      if (isCircleBlocked(x + Math.cos(a) * rr, z + Math.sin(a) * rr, body, near)) return false;
    }
  }
  return true;
}

function roamAt(x: number, z: number): number {
  for (const r of ROAM_CHOICES) if (freeDisc(x, z, r)) return r;
  return 0;
}

function nearCrossing(x: number, z: number): boolean {
  return Math.hypot(x - BRIDGE.x, z - BRIDGE.z) < BRIDGE.length / 2 + 2 || Math.hypot(x - STEPPING_STONES.x, z - STEPPING_STONES.z) < STEPPING_STONES.length / 2 + 2;
}

/** 후보 점들에서 막히지 않은 자리를 차례대로 count 곳 고른다 (같은 입력 → 언제나 같은 결과) */
function pickSpots(kind: BugSpotKind, candidates: readonly { x: number; z: number }[], count: number, taken: BugSpot[]): BugSpot[] {
  const out: BugSpot[] = [];
  for (const c of candidates) {
    if (out.length >= count) break;
    if (nearCrossing(c.x, c.z)) continue;
    if ([...taken, ...out].some((s) => Math.hypot(s.x - c.x, s.z - c.z) < SPOT_SPACING)) continue;
    const roam = roamAt(c.x, c.z);
    if (roam <= 0) continue;
    out.push({ id: `bug-${kind}-${out.length}`, kind, x: Math.round(c.x * 100) / 100, z: Math.round(c.z * 100) / 100, roam });
  }
  return out;
}

/** 배열에서 고르게 흩어진 순서로 (stride 로 건너뛰며 한 바퀴씩) */
function spread<T>(items: readonly T[], stride: number): T[] {
  const out: T[] = [];
  for (let start = 0; start < stride; start++) for (let i = start; i < items.length; i += stride) out.push(items[i]);
  return out;
}

/** 나무 둘레에서 서 있을 수 있는 점 (줄기를 피해 섬 가운데 쪽부터 8방향) */
function besideTrunk(x: number, z: number, d: number): { x: number; z: number }[] {
  const base = Math.atan2(-x, -z);
  const out: { x: number; z: number }[] = [];
  for (let i = 0; i < 8; i++) {
    const a = base + (i % 2 === 0 ? 1 : -1) * Math.ceil(i / 2) * (Math.PI / 4);
    out.push({ x: x + Math.sin(a) * d, z: z + Math.cos(a) * d });
  }
  return out;
}

function buildBugSpots(): BugSpot[] {
  const village = GATHER_SPOTS.filter((s) => gatherSpotSpace(s) === '');
  const of = (...kinds: GatherKind[]) => village.filter((s) => kinds.includes(s.kind));
  const spots: BugSpot[] = [];
  // 꽃밭: 꽃밭 꽃·들꽃 자리
  spots.push(...pickSpots('flower', spread([...of('flower'), ...of('wildflower')], 7), 8, spots));
  // 나무: 열매 나무·참나무·소나무 줄기 옆
  spots.push(...pickSpots('tree', spread(of('fruitTree', 'oakTree', 'pineTree'), 5).flatMap((t) => [...besideTrunk(t.x, t.z, 1.7), ...besideTrunk(t.x, t.z, 2.3)]), 8, spots));
  // 물가: 연못 둑 → 강 둑
  const pondBank = Array.from({ length: 12 }, (_, i) => {
    const a = (i / 12) * Math.PI * 2;
    return { x: POND.x + Math.cos(a) * (POND.waterRadius + 2.6), z: POND.z + Math.sin(a) * (POND.waterRadius + 2.6) };
  });
  const riverBank = densifyPolyline(RIVER.points, 3).flatMap((p, i, all) => {
    const q = all[Math.min(i + 1, all.length - 1)];
    const r = all[Math.max(i - 1, 0)];
    const len = Math.hypot(q.x - r.x, q.z - r.z) || 1;
    const nx = -(q.z - r.z) / len;
    const nz = (q.x - r.x) / len;
    const off = RIVER.width / 2 + 2.6;
    return [
      { x: p.x + nx * off, z: p.z + nz * off },
      { x: p.x - nx * off, z: p.z - nz * off },
    ];
  });
  spots.push(...pickSpots('water', [...spread(pondBank, 4), ...spread(riverBank, 3)], 7, spots));
  // 풀밭: 버섯·나뭇가지·덤불 자리
  spots.push(...pickSpots('grass', spread(of('mushroom', 'branch', 'berryBush'), 3), 7, spots));
  return spots;
}

export const BUG_SPOTS: readonly BugSpot[] = buildBugSpots();

export function getBugSpot(id: string): BugSpot | undefined {
  return BUG_SPOTS.find((s) => s.id === id);
}

// ───────────── 돌아다니는 길 ─────────────

/** 나와 있는 곤충 한 마리 (서버 상태 = 모두에게 같은 값) */
export interface BugInstance {
  spotId: string;
  bugId: string;
  /** 서버가 정한 씨앗값 (0 이상 정수) — 길 모양이 곤충마다 달라진다 */
  seed: number;
  /** 생긴 서버 시각 (ms) */
  spawnedAt: number;
}

export interface BugPose {
  x: number;
  z: number;
  /** 땅에서의 높이 (화면용) */
  y: number;
}

const rnd = (seed: number, k: number) => hashUnit(seed * 7919 + k * 104729 + 13);

/** -1~1 사각형 점을 반지름 1 원판 안으로 */
function toDisc(u: number, v: number): { u: number; v: number } {
  const len = Math.hypot(u, v);
  return len > 1 ? { u: u / len, v: v / len } : { u, v };
}

/** 원판 안의 i 번째 점 (뛰기·휙 날기용 정류장) */
function stop(seed: number, i: number): { u: number; v: number } {
  const a = rnd(seed, i * 2 + 1) * Math.PI * 2;
  const r = Math.sqrt(rnd(seed, i * 2 + 2)) * 0.95;
  return { u: Math.cos(a) * r, v: Math.sin(a) * r };
}

const smooth = (t: number) => t * t * (3 - 2 * t);

/**
 * 이 곤충의 서버 시각 ms 에서의 위치. 서버와 클라가 같은 함수를 쓴다.
 * 모르는 자리·곤충이면 null.
 */
export function bugPositionAt(bug: BugInstance, ms: number): BugPose | null {
  const spot = getBugSpot(bug.spotId);
  const def = getBugDef(bug.bugId);
  if (!spot || !def) return null;
  const t = Math.max(0, ms - bug.spawnedAt) / 1000;
  const s = Math.floor(Math.abs(bug.seed)) % 1_000_000;
  const R = spot.roam;
  let u = 0;
  let v = 0;
  let y = 0;
  switch (def.motion) {
    case 'flutter':
    case 'crawl': {
      // 부드럽게 이어지는 고리 길 (주파수 두 개를 섞어 같은 길을 반복하지 않는다)
      const speed = def.motion === 'flutter' ? 0.55 : 0.22;
      const w1 = speed * (0.8 + rnd(s, 1) * 0.4);
      const w2 = speed * (1.3 + rnd(s, 2) * 0.5);
      const p = [rnd(s, 3), rnd(s, 4), rnd(s, 5), rnd(s, 6)].map((x) => x * Math.PI * 2);
      const d = toDisc(Math.sin(w1 * t + p[0]) * 0.65 + Math.sin(w2 * t + p[1]) * 0.35, Math.cos(w1 * 0.9 * t + p[2]) * 0.65 + Math.sin(w2 * 1.1 * t + p[3]) * 0.35);
      u = d.u;
      v = d.v;
      y = def.motion === 'flutter' ? 0.9 + Math.sin(t * 2.6 + p[0]) * 0.25 + Math.abs(Math.sin(t * 9)) * 0.06 : 0.04;
      break;
    }
    case 'circle': {
      const dir = rnd(s, 1) < 0.5 ? -1 : 1;
      const a = dir * t * 0.5 + rnd(s, 2) * Math.PI * 2;
      const rr = 0.55 + Math.sin(t * 0.3 + rnd(s, 3) * 6) * 0.15;
      u = Math.cos(a) * rr;
      v = Math.sin(a) * rr;
      y = 1.5 + Math.sin(t * 1.7) * 0.2;
      break;
    }
    case 'dart':
    case 'hop': {
      // 정류장 사이를 휙 날거나 통통 뛰어서 옮겨 다닌다
      const period = def.motion === 'dart' ? 1.8 : 1.3;
      const move = def.motion === 'dart' ? 0.45 : 0.5;
      const i = Math.floor(t / period);
      const local = t - i * period;
      const k = smooth(Math.min(1, local / move));
      const a = stop(s, i);
      const b = stop(s, i + 1);
      u = a.u + (b.u - a.u) * k;
      v = a.v + (b.v - a.v) * k;
      y =
        def.motion === 'dart'
          ? 1.1 + Math.sin(local * 5) * 0.05
          : local < move
            ? Math.sin((local / move) * Math.PI) * 0.45
            : 0.03;
      break;
    }
  }
  return { x: spot.x + u * R, z: spot.z + v * R, y };
}

// ───────────── 도감 표시 ─────────────

function seasonsLabel(seasons: readonly Season[] | undefined): string {
  return seasons ? seasons.map((s) => `${SEASON_INFO[s].emoji} ${SEASON_INFO[s].name}`).join(' ') : '';
}

/** 나오는 때·곳: "🌸 봄 · ☀️ 낮 · 🌷 꽃밭" (모르는 id 면 '') */
export function bugHint(itemId: string): string {
  const def = getBugDef(itemId);
  if (!def) return '';
  const parts: string[] = [];
  const s = seasonsLabel(def.seasons);
  if (s) parts.push(s);
  const h = hoursLabel(def.hours);
  if (h) parts.push(h);
  parts.push(def.spotKinds.map((k) => `${BUG_SPOT_INFO[k].emoji} ${BUG_SPOT_INFO[k].name}`).join(' '));
  if (def.boost) {
    const more = [hoursLabel(def.boost.hours), ...(def.boost.weather ?? []).map((w) => WEATHER_LABEL[w])].filter(Boolean).join('·');
    if (more) parts.push(`${more}에 더 자주`);
  }
  return parts.join(' · ');
}

/** 지금 조건(계절·시각·날씨)에 나올 수 있는 물고기·곤충 id (도감 순서) */
export function nowAppearing(time: Pick<GameTime, 'season' | 'hour'>, weather: Weather): { fish: CollectibleId[]; bugs: CollectibleId[] } {
  const fish = [...new Set(FISH_DEFS.filter((f) => fishAvailable(f, time, weather)).map((f) => f.itemId))];
  const bugs = BUG_DEFS.filter((d) => bugWeightAt(d, time, weather) > 0).map((d) => d.itemId);
  return { fish, bugs };
}
