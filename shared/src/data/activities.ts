/**
 * 힐링 활동 규칙 (8단계): 연못 낚시, 꽃·열매 채집, 텃밭 꽃 심기·물 주기.
 * 서버(검사·보상 결정)와 클라이언트(안내·화면 표시)가 같은 규칙을 쓴다.
 * 채집(Stage 5-1): 채집 장소는 마을 전체가 함께 쓴다. 누가 따면 모두에게서 사라지고,
 * 서버가 정한 시간(15~90초, 무작위)이 지나면 모두에게 다시 나타난다.
 */
import { OUTER_GROUND_SPOTS, WORLD_PROPS } from '../world/props';
import { GARDEN_BEDS, POND } from '../world/layout';
import { cropGrowMs, cropHarvestBonus } from './crops';
import { HOUSE_INTERIORS } from '../world/interior';
import { MINE_ORE_ROCKS, MINE_ORIGIN, MINE_SPACE, ORE_ROCK_KINDS, type OreRockKind } from '../world/mine';
import { MINE2_ORE_ROCKS, MINE2_ORIGIN, MINE2_SPACE } from '../world/deepMine';
import { localToWorld, worldToLocal } from '../math';
import type { CollectibleId, Reward } from './items';

/** 0 이상 1 미만 난수 (서버는 Math.random, 테스트는 고정값을 넣는다) */
export type Random = () => number;

// ───────────── 낚시 ─────────────

export const FISHING = {
  /** 연못 중심에서 이 거리 안(물가)에 서 있어야 낚시할 수 있다 */
  minDistance: POND.waterRadius + 0.2,
  maxDistance: POND.waterRadius + 1.9,
  /** 찌를 던지고 입질이 오기까지 */
  biteMinMs: 2500,
  biteMaxMs: 7000,
  /** 입질이 온 뒤 낚아챌 수 있는 시간 (+ 네트워크 여유) */
  reelWindowMs: 1500,
  reelGraceMs: 450,
  /** 아무 일 없이 기다리다 끝나는 시간 (입질을 놓친 경우 포함) */
  giveUpMs: 12000,
} as const;

/** 물가에서 찌가 떨어지는 거리 (캐릭터 앞쪽) */
export const BOBBER_DISTANCE = 2.4;

export function canFishFrom(x: number, z: number): boolean {
  const d = Math.hypot(x - POND.x, z - POND.z);
  return d >= FISHING.minDistance && d <= FISHING.maxDistance;
}

/** 연못 중심을 바라보는 방향 */
export function faceToPond(x: number, z: number): number {
  return Math.atan2(POND.x - x, POND.z - z);
}

const FISH_TABLE: readonly { itemId: CollectibleId; weight: number }[] = [
  { itemId: 'minnow', weight: 52 },
  { itemId: 'crucian', weight: 36 },
  { itemId: 'koi', weight: 12 },
];

export function rollFish(random: Random): CollectibleId {
  const total = FISH_TABLE.reduce((s, f) => s + f.weight, 0);
  let r = random() * total;
  for (const f of FISH_TABLE) {
    r -= f.weight;
    if (r < 0) return f.itemId;
  }
  return FISH_TABLE[0].itemId;
}

export function fishBiteDelay(random: Random): number {
  return FISHING.biteMinMs + random() * (FISHING.biteMaxMs - FISHING.biteMinMs);
}

// ───────────── 채집 ─────────────

export type GatherKind =
  | 'flower'
  | 'fruitTree'
  | 'berryBush'
  | 'oakTree'
  | 'pineTree'
  | 'wildflower'
  | 'mushroom'
  | 'branch'
  | 'chopTree'
  | 'silverCoin'
  | OreRockKind;

export interface GatherSpot {
  id: string;
  kind: GatherKind;
  x: number;
  z: number;
  /** 이 거리 안에서 채집할 수 있다 (나무는 줄기 둘레를 고려) */
  reach: number;
  /** 꽃 색 번호 (꽃만) */
  color?: number;
  scale: number;
  /**
   * 이 장소가 있는 공간 (업데이트 1). 없으면 마을. 집 안 은색 동전은 그 집의 공간 id(= 건물 id).
   * 서버는 "그 사람이 지금 이 공간에 있는지"를 확인한다 → 집 밖에서 실내 장소 id 로 요청하면 거절.
   */
  space?: string;
}

/** 채집 장소가 있는 공간 ('' = 마을) */
export function gatherSpotSpace(spot: GatherSpot): string {
  return spot.space ?? '';
}

export const GATHER_INFO: Record<GatherKind, { label: string }> = {
  flower: { label: '꽃 따기' },
  fruitTree: { label: '나무 흔들기' },
  berryBush: { label: '산딸기 따기' },
  oakTree: { label: '도토리 줍기' },
  pineTree: { label: '솔방울 줍기' },
  wildflower: { label: '들꽃 따기' },
  mushroom: { label: '버섯 따기' },
  branch: { label: '나뭇가지 줍기' },
  chopTree: { label: '나무 베기 🪓' },
  silverCoin: { label: '동전 줍기 🪙' },
  stoneRock: { label: '돌 캐기 ⛏️' },
  coalRock: { label: '석탄 캐기 ⛏️' },
  copperRock: { label: '구리 광석 캐기 ⛏️' },
  ironRock: { label: '철 광석 캐기 ⛏️' },
  goldRock: { label: '금 광석 캐기 ⛏️' },
  diamondRock: { label: '다이아몬드 캐기 ⛏️' },
};

/** 땅에서 줍는 채집물 (Stage 5-2) → 얻는 아이템 (한 번에 1개) */
export const GROUND_GATHER_ITEMS = { wildflower: 'wildflower', mushroom: 'mushroom', branch: 'branch' } as const satisfies Record<
  string,
  CollectibleId
>;
export type GroundGatherKind = keyof typeof GROUND_GATHER_ITEMS;

/**
 * 땅에서 줍는 채집 장소 (Stage 5-2) — 종류별 8곳, 좌표는 마을 배치도에서 골라 고정했다.
 * 길·강·다리·건물과 입구·개인 집 문·연못·텃밭·소품·기존 채집 장소·광장 입장 자리와 떨어져 있고,
 * 걸어서 닿을 수 있다 (shared 테스트가 확인).
 * - 들꽃: 꽃밭 밖, 마을 외곽의 풀밭
 * - 버섯: 숲(북쪽)의 나무 그늘
 * - 나뭇가지: 숲속 산책로 가장자리의 나무 아래 + 마을 쪽 나무·덤불 곁
 */
const GROUND_SPOT_COORDS: Record<GroundGatherKind, readonly (readonly [number, number])[]> = {
  // 9번째부터는 업데이트 12 의 넓어진 바깥 땅 (world/props.ts 의 OUTER_GROUND_SPOTS). 기존 0~7번 id·자리는 그대로
  wildflower: [[-24.5, -10], [24.5, 10], [-11, 24], [7, -10], [4.5, 11.5], [-13, 4.5], [24.5, -9.5], [-8.5, -10], ...OUTER_GROUND_SPOTS.wildflower],
  mushroom: [[-16, -21], [20, -17], [2, -24.5], [-1.5, -13], [12, -23.5], [-21.5, -13], [-8, -25], [5.5, -19], ...OUTER_GROUND_SPOTS.mushroom],
  branch: [[-10, -23], [9, -23], [-0.5, -17], [-0.5, -25], [-5.5, -19.5], [-22, -10.5], [23, 12], [-13, 22.5], ...OUTER_GROUND_SPOTS.branch],
};

/** 땅 채집물에 손이 닿는 거리 */
export const GROUND_GATHER_REACH = 1.2;

export function isGroundGatherKind(kind: GatherKind): kind is GroundGatherKind {
  return kind in GROUND_GATHER_ITEMS;
}

/** 채집한 장소가 다시 나타나기까지 (서버가 이 범위에서 고르게 무작위로 정한다) */
export const GATHER_RESPAWN_MIN_MS = 15_000;
export const GATHER_RESPAWN_MAX_MS = 90_000;

/** 다시 나타나기까지 걸리는 시간 (ms). random() 은 0 이상 1 미만 */
export function rollGatherRespawnMs(random: Random): number {
  const r = Math.min(Math.max(random(), 0), 1);
  const ms = GATHER_RESPAWN_MIN_MS + Math.floor(r * (GATHER_RESPAWN_MAX_MS - GATHER_RESPAWN_MIN_MS + 1));
  return Math.min(ms, GATHER_RESPAWN_MAX_MS);
}

/** 숲속 도토리나무에서 줍는 도토리 개수 (이 범위에서 고르게 무작위) */
export const OAK_ACORN_MIN = 5;
export const OAK_ACORN_MAX = 10;

/**
 * 꽃밭 꽃(튤립·데이지·코스모스)은 150송이나 되어 연달아 딸 수 있다 → 상점에 팔 수 있게 되면서
 * 한 사람이 꽃을 딴 뒤 이 시간이 지나야 다음 꽃을 딸 수 있다 (사람별, 서버가 판단).
 */
export const FLOWER_PICK_COOLDOWN_MS = 20_000;

/** 채집 동작 시간 (이 시간 동안 캐릭터가 손을 뻗는 동작을 한다) */
export const GATHER_ACTION_MS = 1100;

// ───────────── 나무 베기 (업데이트 4) ─────────────

/** 나무 한 그루를 베면 받는 나뭇가지 수 */
export const CHOP_BRANCH_COUNT = 10;
/** 베인 나무가 다시 자라기까지 (서버가 이 범위에서 고르게 무작위로 정한다) */
export const CHOP_RESPAWN_MIN_MS = 10 * 60_000;
export const CHOP_RESPAWN_MAX_MS = 30 * 60_000;
/**
 * 나무 한 그루 베는 시간 (도끼를 4번 휘두른다). 서버는 베기를 시작한 뒤 이 시간이 지나야
 * 나뭇가지를 주고 나무를 쓰러뜨린다 (중간에 움직이면 멈추고 나무는 그대로).
 */
export const CHOP_ACTION_MS = 4000;
/** 도끼질 횟수 (화면의 흔들림·소리를 맞추는 데 쓴다) */
export const CHOP_SWINGS = 4;

/** 베인 나무가 다시 자라기까지 걸리는 시간 (ms). random() 은 0 이상 1 미만 */
export function rollChopRespawnMs(random: Random): number {
  const r = Math.min(Math.max(random(), 0), 1);
  const ms = CHOP_RESPAWN_MIN_MS + Math.floor(r * (CHOP_RESPAWN_MAX_MS - CHOP_RESPAWN_MIN_MS + 1));
  return Math.min(ms, CHOP_RESPAWN_MAX_MS);
}

// ───────────── 집 안의 은색 동전 (업데이트 1) ─────────────

/** 동전에 손이 닿는 거리 */
export const SILVER_COIN_REACH = 1.1;
/** 주운 동전이 다시 나타나기까지 (서버가 이 범위에서 고르게 무작위로 정한다) */
export const SILVER_COIN_RESPAWN_MIN_MS = 5 * 60_000;
export const SILVER_COIN_RESPAWN_MAX_MS = 10 * 60_000;

/** 동전이 다시 나타나기까지 걸리는 시간 (ms). random() 은 0 이상 1 미만 */
export function rollSilverCoinRespawnMs(random: Random): number {
  const r = Math.min(Math.max(random(), 0), 1);
  const ms = SILVER_COIN_RESPAWN_MIN_MS + Math.floor(r * (SILVER_COIN_RESPAWN_MAX_MS - SILVER_COIN_RESPAWN_MIN_MS + 1));
  return Math.min(ms, SILVER_COIN_RESPAWN_MAX_MS);
}

/**
 * 공용 집 안의 동전 자리 (방 가운데 기준 좌표, 집마다 3곳).
 * 가구·현관문·들어온 자리 후보와 떨어져 있고 걸어서 닿을 수 있다. 앉기·눕기 가구와도 떨어져 있어서
 * 동전 옆에 서면 "침대에 눕기" 같은 버튼 대신 "동전 줍기"가 뜬다 (shared 테스트가 확인).
 * 개인 집에는 넣지 않았다: 채집 장소 상태(gatherDepleted)는 마을 모두가 함께 쓰는 고정 목록인데,
 * 개인 집은 집마다 따로 생기는 공간이라 "집 주인 전용 동전"을 만들려면 사람별 저장 구조가 새로 필요하다.
 */
const SILVER_COIN_COORDS: Readonly<Record<string, readonly (readonly [number, number])[]>> = {
  'house-sky': [[-1.4, -0.2], [-3.8, 2.2], [1.2, -1.6]],
  'house-peach': [[-1.0, -0.6], [3.8, 2.2], [0.4, -2.6]],
};

// ───────────── 광산의 광석 바위 (업데이트 3-B) ─────────────

/** 광석 바위에 손(곡괭이)이 닿는 거리 (바위 반지름 + 캐릭터 + 여유) */
export const ORE_ROCK_REACH = 1.35;
/**
 * 한 번 캐는 데 걸리는 시간 (곡괭이를 3번 휘두른다). 서버는 캐기를 시작한 뒤 이 시간이 지나야 보상을 준다.
 * 곡괭이 아이템은 지금은 요구하지 않는다 (나중에 상점 도구로 넣으면 여기서 도구별로 시간을 줄일 수 있다).
 */
export const MINE_ACTION_MS = 2400;
/** 캐는 동안 이만큼 넘게 움직이면 캐기를 멈춘다 */
export const MINE_MOVE_TOLERANCE = 0.6;
/** 모든 바위에서 돌멩이 1개를 더 받을 확률 */
export const ORE_BONUS_STONE_CHANCE = 0.3;

/** 바위별 보상 (min~max 개) 과 다시 나타나는 시간 (분, min~max) */
export const ORE_ROCK_TABLE: Record<OreRockKind, { itemId: CollectibleId; min: number; max: number; respawnMin: number; respawnMax: number }> = {
  stoneRock: { itemId: 'stone', min: 1, max: 3, respawnMin: 2, respawnMax: 5 },
  coalRock: { itemId: 'coal', min: 1, max: 2, respawnMin: 2, respawnMax: 5 },
  copperRock: { itemId: 'copper_ore', min: 1, max: 3, respawnMin: 2, respawnMax: 5 },
  ironRock: { itemId: 'iron_ore', min: 1, max: 2, respawnMin: 2, respawnMax: 5 },
  goldRock: { itemId: 'gold_ore', min: 1, max: 1, respawnMin: 5, respawnMax: 10 },
  diamondRock: { itemId: 'diamond', min: 1, max: 1, respawnMin: 10, respawnMax: 20 },
};

export function isOreRockKind(kind: string): kind is OreRockKind {
  return (ORE_ROCK_KINDS as readonly string[]).includes(kind);
}

/** 범위 안에서 고르게 고른 정수 (random() 은 0 이상 1 미만) */
function rollInt(min: number, max: number, random: Random): number {
  const r = Math.min(Math.max(random(), 0), 1);
  return Math.min(max, min + Math.floor(r * (max - min + 1)));
}

/** 캔 바위가 다시 나타나기까지 (ms) */
export function rollOreRespawnMs(kind: OreRockKind, random: Random): number {
  const t = ORE_ROCK_TABLE[kind];
  return rollInt(t.respawnMin * 60_000, t.respawnMax * 60_000, random);
}

/** 광석 바위 보상: 그 바위의 광석 + 30% 확률로 돌멩이 1개 (돌바위면 돌멩이 개수에 더한다) */
export function oreReward(kind: OreRockKind, random: Random): Reward {
  const t = ORE_ROCK_TABLE[kind];
  const qty = rollInt(t.min, t.max, random);
  const bonus = random() < ORE_BONUS_STONE_CHANCE ? 1 : 0;
  if (t.itemId === 'stone') return { items: [{ itemId: 'stone', quantity: qty + bonus }], currency: 0 };
  const items: Reward['items'] = [{ itemId: t.itemId, quantity: qty }];
  if (bonus) items.push({ itemId: 'stone', quantity: 1 });
  return { items, currency: 0 };
}

/** 채집 장소 종류별 다시 나타나는 시간: 나무 베기 10~30분, 은색 동전 5~10분, 광석 바위는 표대로, 나머지는 15~90초 */
export function rollRespawnMsFor(kind: GatherKind, random: Random): number {
  if (kind === 'chopTree') return rollChopRespawnMs(random);
  if (kind === 'silverCoin') return rollSilverCoinRespawnMs(random);
  if (isOreRockKind(kind)) return rollOreRespawnMs(kind, random);
  return rollGatherRespawnMs(random);
}

/** 채집 동작 이름과 시간 (나무 베기는 도끼질, 광석 바위는 곡괭이질, 나머지는 손 뻗기) */
export function gatherActionFor(kind: GatherKind): { action: 'chop' | 'mine' | 'gather'; ms: number } {
  if (kind === 'chopTree') return { action: 'chop', ms: CHOP_ACTION_MS };
  if (isOreRockKind(kind)) return { action: 'mine', ms: MINE_ACTION_MS };
  return { action: 'gather', ms: GATHER_ACTION_MS };
}

const FOREST_EDGE_Z = -11.5;

/**
 * 채집할 수 있는 곳: 월드 생성 결과(WORLD_PROPS)에서 정해진 규칙으로 고른다 → 서버와 클라가 같은 목록을 얻는다.
 * - 꽃밭의 꽃 / 열매 나무(둥근 나무 variant 0) / 숲속 도토리나무(둥근 나무 variant 1)
 * - 산딸기 덤불(덤불 variant 0) / 숲속 소나무(variant 0)
 * - 나무 베기(업데이트 4): 위의 채집 나무가 아닌 나머지 둥근 나무·소나무 전부
 * - 은색 동전(업데이트 1): 공용 집 안 (space = 집 id)
 * - 광석 바위(업데이트 3-B): 광산 안 (space = 'mine')
 */
export function buildGatherSpots(): GatherSpot[] {
  const spots: GatherSpot[] = [];
  WORLD_PROPS.flowers.forEach((f) => {
    if (!f.inField) return;
    spots.push({ id: f.id, kind: 'flower', x: f.x, z: f.z, reach: 1.25, color: f.color, scale: f.scale });
  });
  for (const p of WORLD_PROPS.props) {
    let kind: GatherKind | null = null;
    if (p.kind === 'roundTree' && p.variant === 0) kind = 'fruitTree';
    else if (p.kind === 'roundTree' && p.variant === 1 && p.z < FOREST_EDGE_Z) kind = 'oakTree';
    else if (p.kind === 'bush' && p.variant === 0) kind = 'berryBush';
    else if (p.kind === 'pineTree' && p.variant === 0) kind = 'pineTree';
    if (!kind) continue;
    const trunk = kind === 'berryBush' ? 0.5 : 0.45;
    spots.push({ id: p.id, kind, x: p.x, z: p.z, reach: trunk * p.scale + 1.25, scale: p.scale });
  }
  // Stage 5-2: 땅 채집물 (id: 'wildflower-0' 등 — 월드 소품 id 와 겹치지 않는 접두사)
  for (const kind of Object.keys(GROUND_SPOT_COORDS) as GroundGatherKind[]) {
    GROUND_SPOT_COORDS[kind].forEach(([x, z], i) => {
      spots.push({ id: `${kind}-${i}`, kind, x, z, reach: GROUND_GATHER_REACH, scale: 1 });
    });
  }
  // 업데이트 4: 벨 수 있는 나무 = 위에서 채집 나무가 되지 않은 나머지 둥근 나무·소나무 (기존 장소 순서 뒤에 붙인다)
  const taken = new Set(spots.map((s) => s.id));
  for (const p of WORLD_PROPS.props) {
    if ((p.kind !== 'roundTree' && p.kind !== 'pineTree') || taken.has(p.id)) continue;
    spots.push({ id: p.id, kind: 'chopTree', x: p.x, z: p.z, reach: 0.45 * p.scale + 1.25, scale: p.scale });
  }
  // 업데이트 1: 공용 집 안의 은색 동전 (id: 'coin-<집 id>-<번호>', 좌표는 월드 좌표로 바꿔 둔다)
  for (const h of HOUSE_INTERIORS) {
    (SILVER_COIN_COORDS[h.id] ?? []).forEach(([lx, lz], i) => {
      spots.push({ id: `coin-${h.id}-${i}`, kind: 'silverCoin', x: h.origin.x + lx, z: h.origin.z + lz, reach: SILVER_COIN_REACH, scale: 1, space: h.id });
    });
  }
  // 업데이트 3-B: 광산의 광석 바위 (id: 'ore-<번호>', space = 'mine', 좌표는 월드 좌표로)
  MINE_ORE_ROCKS.forEach((r, i) => {
    spots.push({ id: `ore-${i}`, kind: r.kind, x: MINE_ORIGIN.x + r.x, z: MINE_ORIGIN.z + r.z, reach: ORE_ROCK_REACH, scale: 1, space: MINE_SPACE });
  });
  // 업데이트 24-B: 깊은 광산의 광석 바위 (id: 'ore2-<번호>', space = 'mine2', 기존 장소 순서 뒤에 붙인다)
  MINE2_ORE_ROCKS.forEach((r, i) => {
    spots.push({ id: `ore2-${i}`, kind: r.kind, x: MINE2_ORIGIN.x + r.x, z: MINE2_ORIGIN.z + r.z, reach: ORE_ROCK_REACH, scale: 1, space: MINE2_SPACE });
  });
  return spots;
}

export const GATHER_SPOTS: readonly GatherSpot[] = buildGatherSpots();
const GATHER_SPOT_MAP = new Map(GATHER_SPOTS.map((s) => [s.id, s]));

export function getGatherSpot(id: string): GatherSpot | undefined {
  return GATHER_SPOT_MAP.get(id);
}

/** 꽃 색 번호(팔레트: 분홍·노랑·보라·하양·빨강·파랑) → 얻는 꽃 */
const FLOWER_BY_COLOR: readonly CollectibleId[] = ['tulip', 'daisy', 'cosmos', 'daisy', 'tulip', 'cosmos'];

export function flowerItemFor(color: number): CollectibleId {
  return FLOWER_BY_COLOR[((color % FLOWER_BY_COLOR.length) + FLOWER_BY_COLOR.length) % FLOWER_BY_COLOR.length];
}

/** 채집 보상 (서버가 정해서 DB 함수에 넘긴다) */
export function gatherReward(spot: GatherSpot, random: Random): Reward {
  switch (spot.kind) {
    case 'flower': {
      const items: Reward['items'] = [{ itemId: flowerItemFor(spot.color ?? 0), quantity: 1 }];
      // 가끔 꽃씨가 함께 떨어진다 → 텃밭에 심을 수 있다
      if (random() < 0.3) items.push({ itemId: 'flower_seed', quantity: 1 });
      // 아주 가끔 네잎클로버
      if (random() < 0.04) items.push({ itemId: 'clover', quantity: 1 });
      return { items, currency: 0 };
    }
    case 'fruitTree':
      return { items: [{ itemId: 'apple', quantity: 1 + Math.floor(random() * 2) }], currency: 0 };
    case 'berryBush':
      return { items: [{ itemId: 'raspberry', quantity: 2 + Math.floor(random() * 2) }], currency: 0 };
    case 'oakTree':
      // 도토리 5~10개
      return { items: [], currency: OAK_ACORN_MIN + Math.floor(random() * (OAK_ACORN_MAX - OAK_ACORN_MIN + 1)) };
    case 'pineTree':
      return { items: [{ itemId: 'pinecone', quantity: 1 }], currency: 0 };
    case 'wildflower':
    case 'mushroom':
    case 'branch':
      return { items: [{ itemId: GROUND_GATHER_ITEMS[spot.kind], quantity: 1 }], currency: 0 };
    case 'chopTree':
      return { items: [{ itemId: 'branch', quantity: CHOP_BRANCH_COUNT }], currency: 0 };
    case 'silverCoin':
      return { items: [{ itemId: 'silver_coin', quantity: 1 }], currency: 0 };
    case 'stoneRock':
    case 'coalRock':
    case 'copperRock':
    case 'ironRock':
    case 'goldRock':
    case 'diamondRock':
      return oreReward(spot.kind, random);
  }
}

// ───────────── 텃밭 ─────────────

/** 텃밭 한 칸이 자라는 시간 (물을 준 뒤 다음 단계까지) */
export const GARDEN_GROW_MS = 60_000;
/** 텃밭 칸에 손이 닿는 거리 (울타리 밖에서) */
export const GARDEN_REACH = 2.5;
/** 곰돌이 채워 주는 꽃씨와 그 꽃 (해바라기) */
export const SEED_ITEM: CollectibleId = 'flower_seed';
export const GARDEN_FLOWER: CollectibleId = 'sunflower';

export interface GardenCropDef {
  /** 다 자라면 거두는 작물 (garden_plots.flower_id 에 저장된다) */
  crop: CollectibleId;
  /** 화면 이름 */
  name: string;
  /** 자라는 모양: 꽃(해바라기) / 열매 나무(복숭아·레몬) / 채소(땅 위 잎 + 살짝 보이는 열매) / 덩굴(호박) */
  look: 'flower' | 'fruitTree' | 'veg' | 'vine';
}

/**
 * 업데이트 8-4: 텃밭에 심을 수 있는 씨앗 → 작물. 클라가 보낸 씨앗 id 는 이 표에 있어야 하고,
 * 작물은 언제나 서버가 이 표에서 정한다 (기존 DB 함수 lf_garden_plant(…, p_seed, p_flower) 그대로).
 */
export const GARDEN_CROPS = {
  flower_seed: { crop: 'sunflower', name: '해바라기', look: 'flower' },
  peach_seed: { crop: 'peach', name: '복숭아', look: 'fruitTree' },
  lemon_seed: { crop: 'lemon', name: '레몬', look: 'fruitTree' },
  // 업데이트 22-B: 제철 채소 (제철은 crops.ts 의 CROP_SEASON)
  carrot_seed: { crop: 'carrot', name: '당근', look: 'veg' },
  tomato_seed: { crop: 'tomato', name: '토마토', look: 'veg' },
  pumpkin_seed: { crop: 'pumpkin', name: '호박', look: 'vine' },
  cabbage_seed: { crop: 'cabbage', name: '배추', look: 'veg' },
} as const satisfies Partial<Record<CollectibleId, GardenCropDef>>;
export type GardenSeedId = keyof typeof GARDEN_CROPS;

/** 업데이트 22-B: 모양별 문구 (두 번째 물을 줬을 때) */
export const CROP_LOOK_WORDS: Record<GardenCropDef['look'], { grownWater: string }> = {
  flower: { grownWater: '물을 줬어요! 곧 꽃이 필 거예요. 🌼' },
  fruitTree: { grownWater: '물을 줬어요! 곧 열매가 주렁주렁 열릴 거예요. 🌳' },
  veg: { grownWater: '물을 줬어요! 곧 통통한 채소가 자랄 거예요. 🥬' },
  vine: { grownWater: '물을 줬어요! 덩굴이 쭉쭉 뻗어 나가요. 🎃' },
};
export const GARDEN_SEED_IDS = Object.keys(GARDEN_CROPS) as GardenSeedId[];

export function isGardenSeed(v: unknown): v is GardenSeedId {
  return typeof v === 'string' && Object.hasOwn(GARDEN_CROPS, v);
}

/** 저장된 작물(flowerId)로 씨앗 찾기. 모르는 작물이면 꽃씨로 본다 (예전 데이터 = 해바라기) */
export function seedForCrop(flowerId: string): GardenSeedId {
  return GARDEN_SEED_IDS.find((s) => GARDEN_CROPS[s].crop === flowerId) ?? 'flower_seed';
}

export interface GardenPlotDef {
  id: string;
  x: number;
  z: number;
}

/** 밭 하나 안의 칸 자리 (밭 로컬 좌표, 앞줄 3 + 뒷줄 3) */
export const GARDEN_PLOT_LOCAL: readonly { x: number; z: number }[] = [-0.55, 0.55].flatMap((lz) => [-1.1, 0, 1.1].map((lx) => ({ x: lx, z: lz })));

/**
 * 텃밭 칸: 기존 밭 6칸(plot-0~5) + 업데이트 22-B 새 밭 6칸(plot-6~11). 기존 칸의 id·자리는 그대로다.
 * bed = GARDEN_BEDS 의 번호 (0: 기존 밭, 1: 새 밭)
 */
export const GARDEN_PLOTS: readonly (GardenPlotDef & { bed: number })[] = GARDEN_BEDS.flatMap((bed, b) =>
  GARDEN_PLOT_LOCAL.map((l, i) => {
    const p = localToWorld(bed.x, bed.z, bed.rotY, l.x, l.z);
    return { id: `plot-${b * GARDEN_PLOT_LOCAL.length + i}`, x: p.x, z: p.z, bed: b };
  }),
);

/** 업데이트 22-B: 남이 심은 칸에 물을 주면 물 준 사람이 받는 도토리 (하루 횟수·합계 한도) */
export const GARDEN_HELP_REWARD = 2;
export const GARDEN_HELP_DAILY_MAX = 5;
export const GARDEN_HELP_REWARD_DAILY_MAX = 10;

/** 저장되는 텃밭 칸 상태 */
export interface GardenPlot {
  plotId: string;
  plantedBy: string | null;
  plantedByName: string;
  flowerId: string;
  /** 물을 준 횟수 (0: 씨앗, 1: 새싹, 2: 꽃봉오리→꽃) */
  waterCount: number;
  /** 마지막으로 물을 준 서버 시각 (ms, 없으면 0) */
  wateredAt: number;
  plantedAt: number;
  /** 업데이트 22-B: 제철에 심었는지 (없으면 false = 예전처럼 자람) */
  inSeason?: boolean;
  /** 업데이트 22-B: 심은 사람 말고 이 작물에 물을 준 사람들의 이름 */
  helperNames?: string[];
}

/** 업데이트 22-B: 칸 하나의 자라는 시간 (제철이면 절반) */
export function gardenPlotGrowMs(plot: { inSeason?: boolean }, baseMs: number = GARDEN_GROW_MS): number {
  return cropGrowMs(baseMs, plot.inSeason);
}

/**
 * 텃밭 칸의 단계
 * - seed: 막 심음, 물이 필요해요
 * - growing: 물을 먹고 자라는 중 (기다리기)
 * - sprout: 새싹, 물이 한 번 더 필요해요
 * - bloom: 꽃이 피었어요 (심은 사람이 거둘 수 있음)
 */
export type PlotStage = 'seed' | 'growingSprout' | 'sprout' | 'growingBloom' | 'bloom';

export function plotStage(plot: Pick<GardenPlot, 'waterCount' | 'wateredAt'>, now: number, growMs: number = GARDEN_GROW_MS): PlotStage {
  if (plot.waterCount <= 0) return 'seed';
  const grown = now >= plot.wateredAt + growMs;
  if (plot.waterCount === 1) return grown ? 'sprout' : 'growingSprout';
  return grown ? 'bloom' : 'growingBloom';
}

export function plotNeedsWater(stage: PlotStage): boolean {
  return stage === 'seed' || stage === 'sprout';
}

/** 업데이트 22-B: 채소 씨앗인지 (veg·vine 모양) */
export function isVegetableSeed(seed: GardenSeedId): boolean {
  const look = GARDEN_CROPS[seed].look;
  return look === 'veg' || look === 'vine';
}

/**
 * 거두면 받는 것.
 * - 해바라기(꽃씨): 해바라기 2 + 꽃씨 1~2 + 도토리 3 (예전과 같다)
 * - 복숭아·레몬: 열매 2~3 + 50% 확률로 씨앗 1 + 도토리 2
 * - 업데이트 22-B 채소: 작물 1개 (+ 제철에 심었으면 1개 더). 씨앗·도토리는 없다 (사서 심어 팔아도 크게 남지 않게)
 */
export function harvestReward(seed: GardenSeedId, random: Random, inSeason = false): Reward {
  if (isVegetableSeed(seed)) {
    return { items: [{ itemId: GARDEN_CROPS[seed].crop, quantity: 1 + cropHarvestBonus(inSeason) }], currency: 0 };
  }
  if (seed === 'flower_seed') {
    return {
      items: [
        { itemId: GARDEN_FLOWER, quantity: 2 },
        { itemId: SEED_ITEM, quantity: 1 + (random() < 0.5 ? 1 : 0) },
      ],
      currency: 3,
    };
  }
  const items: Reward['items'] = [{ itemId: GARDEN_CROPS[seed].crop, quantity: 2 + (random() < 0.5 ? 1 : 0) }];
  if (random() < 0.5) items.push({ itemId: seed, quantity: 1 });
  return { items, currency: 2 };
}

/** (x, z)에서 손이 닿는 가장 가까운 텃밭 칸 */
export function nearestGardenPlot(x: number, z: number): GardenPlotDef | null {
  // 텃밭(두 밭 중 하나) 둘레에서만 — 안쪽은 원래 들어갈 수 없다
  const nearBed = GARDEN_BEDS.some((bed) => {
    const local = worldToLocal(bed.x, bed.z, bed.rotY, x, z);
    return Math.abs(local.x) <= bed.width / 2 + 1.6 && Math.abs(local.z) <= bed.depth / 2 + 1.6;
  });
  if (!nearBed) return null;
  let best: GardenPlotDef | null = null;
  let bestDist = GARDEN_REACH;
  for (const p of GARDEN_PLOTS) {
    const d = Math.hypot(p.x - x, p.z - z);
    if (d <= bestDist) {
      best = p;
      bestDist = d;
    }
  }
  return best;
}

// ───────────── 활동 동작 (다른 사람에게도 보이는 캐릭터 동작) ─────────────

export const PLAYER_ACTIONS = ['fishing', 'fishBite', 'gather', 'chop', 'mine', 'throwCoin', 'water', 'plant', 'harvest', 'eat', 'cook'] as const;
export type PlayerAction = (typeof PLAYER_ACTIONS)[number];
export function isPlayerAction(v: unknown): v is PlayerAction {
  return typeof v === 'string' && (PLAYER_ACTIONS as readonly string[]).includes(v);
}
