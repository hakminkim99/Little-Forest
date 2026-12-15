/**
 * 업데이트 8-3A: 모험의 숲 몬스터 (모두 원작 디자인의 귀여운 숲 생물).
 * 서버(AI·보상)와 클라(모델·이름·체력바)가 이 정의 하나를 같이 쓴다.
 * 3-A 에서는 돌아다니고 쫓아오고 공격 몸짓만 한다 (데미지·보상은 3-B).
 */
import { ADVENTURE_ALL_MONSTER_HOMES, ADVENTURE_ORIGIN, zoneAtLocal, type AdventureZone } from '../world/adventure';
import { isCollectibleId, type CollectibleId, type Reward } from './items';

export const MONSTER_KINDS = ['jelly', 'thornbean', 'shroomkin', 'pebblem', 'acornknight', 'mossgiant', 'elderoak'] as const;
export type MonsterKind = (typeof MONSTER_KINDS)[number];

/** 서버가 보내는 몬스터 상태 */
export const MONSTER_STATES = ['idle', 'wander', 'chase', 'attack', 'hurt', 'dead'] as const;
export type MonsterStateName = (typeof MONSTER_STATES)[number];

export interface MonsterDrop {
  /** 아직 없는 아이템(업데이트 4 의 씨앗 등)이면 보상에서 빠진다 */
  itemId: string;
  quantity: number;
  /** 0~1 */
  chance: number;
}

export interface MonsterDef {
  id: MonsterKind;
  name: string;
  emoji: string;
  /** 모습 설명 (모델을 만들 때 참고) */
  look: string;
  zones: readonly AdventureZone[];
  hp: number;
  /** 공격력 (3-B 에서 데미지로 쓴다) */
  attack: number;
  /** 쫓아갈 때 속도 (유닛/초). 어슬렁거릴 때는 이 값의 절반 */
  speed: number;
  /** 몸 반지름 (충돌·공격 거리) */
  radius: number;
  /** 잡으면 받는 은색 동전 개수 범위 */
  coins: readonly [number, number];
  drops: readonly MonsterDrop[];
  /**
   * 강한 몬스터 (도토리 기사·이끼 거인): 몸이 크고 체력바가 금색, 잡으면 ✨ 큰 보상.
   * 드물게 나오도록 다시 나타나기까지 MONSTER_STRONG_RESPAWN_MS 가 걸린다.
   */
  strong?: boolean;
  /**
   * 업데이트 17: 보스 (숲지기 고목왕, data/boss.ts). 자리 목록(MONSTER_SPAWNS)에는 없고 BOSS_SPAWN 에 따로 있다.
   * 하루 한 번 나오고, 보상은 monsterReward 가 아니라 bossReward 로 준다 (drops 는 비워 둔다).
   */
  boss?: boolean;
}

export const MONSTERS: Readonly<Record<MonsterKind, MonsterDef>> = {
  jelly: {
    id: 'jelly',
    name: '말랑이',
    emoji: '🟢',
    look: '연두색 반투명 젤리 방울, 눈 두 개, 통통 튐',
    zones: ['meadow'],
    hp: 20,
    attack: 3,
    speed: 1.6,
    radius: 0.4,
    coins: [1, 1],
    drops: [{ itemId: 'flower_seed', quantity: 1, chance: 0.1 }],
  },
  thornbean: {
    id: 'thornbean',
    name: '가시콩',
    emoji: '🫛',
    look: '초록 콩깍지에 작은 가시, 종종걸음',
    zones: ['meadow', 'forest'],
    hp: 35,
    attack: 5,
    speed: 2.0,
    radius: 0.4,
    coins: [1, 2],
    drops: [{ itemId: 'branch', quantity: 2, chance: 0.4 }],
  },
  shroomkin: {
    id: 'shroomkin',
    name: '버섯도깨비',
    emoji: '🍄',
    look: '빨간 갓 버섯에 짧은 다리, 화나면 갓이 부풂',
    zones: ['forest'],
    hp: 60,
    attack: 8,
    speed: 1.8,
    radius: 0.45,
    coins: [2, 3],
    drops: [
      { itemId: 'mushroom', quantity: 1, chance: 0.5 },
      // 업데이트 4 이후 (아이템이 생기면 자동으로 들어간다)
      { itemId: 'lemon_seed', quantity: 1, chance: 0.05 },
    ],
  },
  pebblem: {
    id: 'pebblem',
    name: '돌돌이',
    emoji: '🪨',
    look: '동글동글 돌 몸통에 이끼 머리, 느리고 단단함',
    zones: ['deep'],
    hp: 110,
    attack: 12,
    speed: 1.2,
    radius: 0.55,
    coins: [3, 5],
    drops: [
      { itemId: 'copper_ore', quantity: 1, chance: 0.35 },
      { itemId: 'iron_ore', quantity: 1, chance: 0.15 },
      { itemId: 'peach_seed', quantity: 1, chance: 0.05 },
    ],
  },
  // ── 강한 몬스터: 더 세지만 보상이 훨씬 크다 (철 장비쯤부터 상대할 만하다) ──
  acornknight: {
    id: 'acornknight',
    name: '도토리 기사',
    emoji: '🌰',
    look: '커다란 도토리 몸에 깍정이 투구, 나뭇잎 방패와 나뭇가지 창, 씩씩한 걸음',
    zones: ['forest'],
    hp: 180,
    attack: 15,
    speed: 1.9,
    radius: 0.6,
    coins: [5, 8],
    drops: [
      { itemId: 'branch', quantity: 3, chance: 0.5 },
      { itemId: 'iron_ore', quantity: 1, chance: 0.3 },
      { itemId: 'peach', quantity: 1, chance: 0.3 },
      { itemId: 'lemon_seed', quantity: 1, chance: 0.15 },
    ],
    strong: true,
  },
  mossgiant: {
    id: 'mossgiant',
    name: '이끼 거인',
    emoji: '🗿',
    look: '이끼와 작은 꽃이 덮인 커다란 바위 거인, 느릿느릿 쿵쿵, 등에 버섯',
    zones: ['deep'],
    hp: 380,
    attack: 22,
    speed: 1.3,
    radius: 0.8,
    coins: [8, 10],
    drops: [
      { itemId: 'iron_ore', quantity: 2, chance: 0.5 },
      { itemId: 'gold_ore', quantity: 1, chance: 0.35 },
      { itemId: 'peach_seed', quantity: 1, chance: 0.15 },
      { itemId: 'diamond', quantity: 1, chance: 0.05 },
    ],
    strong: true,
  },
  // ── 업데이트 17: 보스 — 강한 몬스터보다 한 단계 위. 하루 한 번, 함께 잡으면 보너스 (data/boss.ts) ──
  elderoak: {
    id: 'elderoak',
    name: '숲지기 고목왕',
    emoji: '👑',
    look: '아주 오래된 커다란 고목 그루터기 몸, 머리에 나뭇잎 왕관, 뿌리 다리와 굵은 가지 팔, 반딧불 같은 노란 눈, 등에 이끼와 버섯',
    zones: ['deep'],
    hp: 1500,
    attack: 26,
    speed: 1.5,
    radius: 1.2,
    // 보상은 bossReward (여기 값은 표시·테스트용으로 같은 범위)
    coins: [15, 20],
    drops: [],
    strong: true,
    boss: true,
  },
};

export function isMonsterKind(value: unknown): value is MonsterKind {
  return typeof value === 'string' && (MONSTER_KINDS as readonly string[]).includes(value);
}

/** 이 거리 안에 플레이어가 오면 쫓아간다 */
export const MONSTER_AGGRO_RANGE = 6;
/** 자기 자리에서 이만큼 넘게 멀어지면 포기하고 돌아간다 (돌아가며 체력 회복) */
export const MONSTER_LEASH_RANGE = 12;
/** 이 거리(몸 가장자리 사이가 아니라 중심 사이) 안이면 공격 */
export const MONSTER_ATTACK_RANGE = 1.4;
export const MONSTER_ATTACK_COOLDOWN_MS = 1500;

/** 몸이 큰 몬스터는 팔이 길다: 공격 거리 = 기본 거리와 (몸 반지름 + 0.95) 중 큰 값 */
export function monsterAttackRange(def: Pick<MonsterDef, 'radius'>): number {
  return Math.max(MONSTER_ATTACK_RANGE, Math.round((def.radius + 0.95) * 100) / 100);
}
/** 사라진 뒤 다시 나타나기까지 (잡혔을 때). 더 자주 나오도록 20~40초 → 12~24초 */
export const MONSTER_RESPAWN_MS: readonly [number, number] = [12_000, 24_000];
/** 강한 몬스터는 드물게: 1~1.5분 */
export const MONSTER_STRONG_RESPAWN_MS: readonly [number, number] = [60_000, 90_000];
/** 업데이트 8-3B: 맞았을 때 잠깐 움찔하는 시간 (그동안 움직이지 않는다) */
export const MONSTER_HURT_MS = 300;
/** 동시에 있는 몬스터 최대 수 (예전 14 + 늘린 자리 11) */
export const MONSTER_MAX = 25;
/** 자기 자리 둘레 어슬렁거리는 반지름 */
export const MONSTER_WANDER_RADIUS = 3;
/** 서버 AI 갱신 간격 (초당 10번) */
export const MONSTER_TICK_MS = 100;

export interface MonsterSpawn {
  id: string;
  kind: MonsterKind;
  /** 월드 좌표 (자기 자리) */
  x: number;
  z: number;
}

/**
 * 자리마다 나오는 몬스터 (ADVENTURE_ALL_MONSTER_HOMES 순서와 같다).
 * 예전 자리: 풀밭 6 · 숲 5 · 깊은 숲 3 / 늘린 자리: 풀밭 3 · 숲 4 · 깊은 숲 4
 */
const SPAWN_KINDS: readonly MonsterKind[] = [
  'jelly', 'jelly', 'jelly', 'jelly', 'thornbean', 'thornbean',
  'thornbean', 'thornbean', 'shroomkin', 'shroomkin', 'shroomkin',
  'pebblem', 'pebblem', 'pebblem',
  // 늘린 자리
  'jelly', 'thornbean', 'jelly',
  'shroomkin', 'thornbean', 'acornknight', 'acornknight',
  'pebblem', 'pebblem', 'mossgiant', 'mossgiant',
];

/** 몬스터 자리 (월드 좌표). 구역별 출현 표 = 각 자리의 구역 + 종류 */
export const MONSTER_SPAWNS: readonly MonsterSpawn[] = ADVENTURE_ALL_MONSTER_HOMES.map((h, i) => ({
  id: `monster-${i}`,
  kind: SPAWN_KINDS[i],
  x: ADVENTURE_ORIGIN.x + h.x,
  z: ADVENTURE_ORIGIN.z + h.z,
}));

/** 구역별로 나오는 몬스터 종류 (자리 목록에서 계산) */
export function monstersInZone(zone: AdventureZone): MonsterKind[] {
  const kinds = new Set<MonsterKind>();
  MONSTER_SPAWNS.forEach((s) => {
    if (zoneAtLocal(s.z - ADVENTURE_ORIGIN.z) === zone) kinds.add(s.kind);
  });
  return [...kinds];
}

/** 다시 나타나기까지 시간 (random 주입). 강한 몬스터는 더 오래 걸린다 */
export function rollMonsterRespawnMs(random: () => number = Math.random, kind?: MonsterKind): number {
  const [min, max] = kind && MONSTERS[kind].strong ? MONSTER_STRONG_RESPAWN_MS : MONSTER_RESPAWN_MS;
  return Math.round(min + random() * (max - min));
}

/**
 * 몬스터를 잡았을 때 보상 (3-B 에서 서버가 DB 로 지급). 은색 동전은 가방 아이템 silver_coin 으로 들어간다.
 * random 은 동전 개수 한 번 + 추가 보상마다 한 번씩 부른다. 아직 없는 아이템은 빠진다.
 */
export function monsterReward(kind: MonsterKind, random: () => number = Math.random): Reward & { coins: number } {
  const def = MONSTERS[kind];
  const [min, max] = def.coins;
  const coins = Math.min(max, min + Math.floor(random() * (max - min + 1)));
  const items: { itemId: CollectibleId; quantity: number }[] = [{ itemId: 'silver_coin', quantity: coins }];
  for (const drop of def.drops) {
    const hit = random() < drop.chance;
    if (hit && isCollectibleId(drop.itemId)) items.push({ itemId: drop.itemId, quantity: drop.quantity });
  }
  return { items, currency: 0, coins };
}

/** 받침이 있으면 '이', 없으면 '가' (말랑이가 · 가시콩이) */
function subjectParticle(word: string): string {
  const code = word.charCodeAt(word.length - 1) - 0xac00;
  return code >= 0 && code <= 11171 && code % 28 !== 0 ? '이' : '가';
}

/** 업데이트 8-3B: 잡았을 때 안내 ("퐁! 말랑이가 사라졌어요. 🪙 +1") — 무섭지 않게 "퐁! 하고 사라진다" */
export function monsterGoneMessage(kind: MonsterKind, coins: number): string {
  const def = MONSTERS[kind];
  const name = def.name;
  const base = `퐁! ${name}${subjectParticle(name)} 사라졌어요. 🪙 +${coins}`;
  return def.strong ? `✨ ${base} 큰 보상이에요!` : base;
}
