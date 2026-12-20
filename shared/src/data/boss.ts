/**
 * 업데이트 17: 모험의 숲 보스 "숲지기 고목왕".
 *
 * - 깊은 숲 끝 오른쪽 공터(ADVENTURE_BOSS_HOME)에 **하루 한 번** 나온다.
 *   하루 = 한국 시간(KST) 0시~24시. 잡히면 다음 날 0시(KST)에 다시 나타난다.
 *   게임 서버가 다시 켜져도 DB(boss_defeats)에 "오늘 잡힘"이 남아 있어 같은 날 다시 나오지 않는다.
 * - 강한 몬스터(도토리 기사·이끼 거인)보다 한 단계 위: 체력·공격력이 훨씬 크고, 가끔 땅을 쿵! 내리찍어
 *   둘레에 있는 모두에게 데미지를 준다 (빨간 원이 먼저 보이니 피할 수 있다).
 * - 보상은 고목왕을 한 번이라도 때린 사람 **모두에게 각자**, 한 사람당 **하루 한 번** (DB 가 막는다).
 *   BOSS_TOGETHER_MIN 명 이상이 함께 때려서 잡으면 "함께 보너스"가 더 붙는다.
 * 보상 내용은 여기서 정하고, DB(lf_boss_reward, 20261230000000_forest_boss.sql)는 범위만 다시 확인한다.
 */
import { ADVENTURE_BOSS_HOME, ADVENTURE_ORIGIN, ADVENTURE_SPACE } from '../world/adventure';
import { CAVE_SPACE } from '../world/crystalCave';
import { CAVE_BOSS_SPAWN } from './monsters';
import type { CollectibleId } from './items';

export const BOSS_KIND = 'elderoak' as const;
export const BOSS_ID = 'boss-elderoak';
export const BOSS_NAME = '숲지기 고목왕';

/** 고목왕이 사는 자리 (월드 좌표) */
export const BOSS_SPAWN = {
  id: BOSS_ID,
  kind: BOSS_KIND,
  x: ADVENTURE_ORIGIN.x + ADVENTURE_BOSS_HOME.x,
  z: ADVENTURE_ORIGIN.z + ADVENTURE_BOSS_HOME.z,
} as const;

/** 보스 행동 규칙 */
export const BOSS_RULES = {
  /** 이 거리 안에 오면 쫓아온다 (보통 몬스터 6) */
  aggroRange: 7,
  /** 자기 자리에서 이만큼 넘게 멀어지면 돌아간다 (공터 밖으로 멀리 나가지 않는다) */
  leashRange: 9,
  /** 보통 공격 간격 (보통 몬스터 1.5초 — 보스는 느리지만 세다) */
  attackCooldownMs: 2200,
  /** 땅 쿵! (둘레 모두에게) */
  slam: {
    /** 싸움이 시작되고 첫 쿵까지 */
    firstDelayMs: 6000,
    /** 다음 쿵까지 */
    everyMs: 9000,
    /** 빨간 원이 보이고 실제로 쿵 하기까지 (그동안 고목왕은 멈춰 있다 → 피할 시간) */
    windupMs: 1300,
    /** 맞는 범위 (고목왕 중심에서) */
    radius: 3.6,
    /** 데미지 (방어력만큼 줄어든다) */
    damage: 24,
  },
} as const;

/** 이 인원 이상 함께 때려서 잡으면 함께 보너스 */
export const BOSS_TOGETHER_MIN = 2;

/** 한국 시간 = UTC + 9시간 */
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** 보스의 "하루" 이름 (한국 날짜, 'YYYY-MM-DD'). DB 의 boss_day 칸과 같은 값 */
export function bossDayKey(now: number): string {
  return new Date(now + KST_OFFSET_MS).toISOString().slice(0, 10);
}

/** 다음 한국 시간 0시 (보스가 다시 나타나는 시각, ms) */
export function nextBossAt(now: number): number {
  return Math.floor((now + KST_OFFSET_MS) / DAY_MS + 1) * DAY_MS - KST_OFFSET_MS;
}

export interface BossReward {
  items: { itemId: CollectibleId; quantity: number }[];
  /** 도토리 */
  currency: number;
  /** 은색 동전 개수 (items 에도 들어 있다) */
  coins: number;
  together: boolean;
  /** 업데이트 23-C: 처음 잡으면 받는 칭호 id (data/collectionRewards.ts 의 SPECIAL_TITLES, DB 가 처음 한 번만 준다) */
  title?: string;
}

/** 기본 보상 (혼자 잡아도) */
export const BOSS_REWARD = {
  coins: [15, 20] as const,
  acorns: 150,
  /** 꼭 받는 것 */
  items: [
    { itemId: 'gold_ore', quantity: 2 },
    { itemId: 'peach', quantity: 3 },
    { itemId: 'lemon', quantity: 2 },
  ] as const,
  /** 운이 좋으면 */
  diamondChance: 0.3,
} as const;

/** 함께 보너스 (BOSS_TOGETHER_MIN 명 이상) */
export const BOSS_TOGETHER_BONUS = { coins: 5, acorns: 100, diamonds: 1 } as const;

/**
 * 고목왕 보상 (random 주입: 동전 개수 한 번 + 다이아몬드 한 번).
 * DB 규칙: 아이템 8가지 이하, 개수 1~30, 도토리 0~300 (lf_boss_reward).
 */
export function bossReward(together: boolean, random: () => number = Math.random): BossReward {
  const [min, max] = BOSS_REWARD.coins;
  let coins = Math.min(max, min + Math.floor(random() * (max - min + 1)));
  let diamonds = random() < BOSS_REWARD.diamondChance ? 1 : 0;
  let currency: number = BOSS_REWARD.acorns;
  if (together) {
    coins += BOSS_TOGETHER_BONUS.coins;
    diamonds += BOSS_TOGETHER_BONUS.diamonds;
    currency += BOSS_TOGETHER_BONUS.acorns;
  }
  const items: BossReward['items'] = [{ itemId: 'silver_coin', quantity: coins }, ...BOSS_REWARD.items.map((i) => ({ ...i }))];
  if (diamonds > 0) items.push({ itemId: 'diamond', quantity: diamonds });
  return { items, currency, coins, together };
}

/** 잡았을 때 안내 */
export function bossRewardMessage(reward: Pick<BossReward, 'coins' | 'currency' | 'together'>): string {
  const base = `👑 퐁! ${BOSS_NAME}이 쿨쿨 잠들었어요. 🪙 +${reward.coins} · 🌰 +${reward.currency}`;
  return reward.together ? `${base} · 🤝 함께 보너스!` : base;
}

/** 오늘 보상을 이미 받은 사람이 또 잡는 데 함께했을 때 (서버가 다시 켜진 날 등) */
export const BOSS_ALREADY_MESSAGE = `👑 ${BOSS_NAME} 보상은 하루에 한 번이에요. 내일 또 만나요!`;

/** 모험의 숲에 들어왔을 때 덧붙이는 안내 */
export function bossEnterNotice(alive: boolean): string {
  return alive
    ? `👑 오늘 숲 끝 오른쪽 공터에 ${BOSS_NAME}이 나타났어요! 친구와 함께 잡으면 보너스가 있어요.`
    : `🌙 ${BOSS_NAME}은 오늘 이미 잠들었어요. 내일 0시에 다시 나타나요.`;
}

// ───────────── 업데이트 23-C: 보스 여러 마리 ─────────────
//
// 보스마다 자리·행동·보상을 표로 둔다. 고목왕은 위의 값(BOSS_*·bossReward)을 그대로 쓴다 (예전과 똑같다).
// 하루 한 번은 보스마다 따로 (DB boss_rewards·boss_defeats 의 boss_kind 로 나뉜다).

export const BOSS_KINDS = ['elderoak', 'crystalking'] as const;
export type BossKind = (typeof BOSS_KINDS)[number];

export function isBossKind(v: unknown): v is BossKind {
  return typeof v === 'string' && (BOSS_KINDS as readonly string[]).includes(v);
}

export interface BossRules {
  aggroRange: number;
  leashRange: number;
  attackCooldownMs: number;
  /** 땅 쿵 (보스 둘레 원 하나) */
  slam: { firstDelayMs: number; everyMs: number; windupMs: number; radius: number; damage: number };
  /**
   * 수정 비 (있으면 땅 쿵과 번갈아): 싸우는 사람 발밑 둘레에 작은 원 여러 개를 먼저 보여 주고 windup 뒤에 떨어진다.
   * 원 하나에 맞으면 한 번만 데미지 (여러 원이 겹쳐도 한 번).
   */
  rain?: { windupMs: number; count: number; radius: number; damage: number; spread: number };
}

export interface BossDef {
  kind: BossKind;
  id: string;
  name: string;
  space: string;
  spawn: { id: string; kind: BossKind; x: number; z: number };
  rules: BossRules;
}

/** 수정 골렘왕 (수정 동굴 보스 방) */
export const CRYSTAL_KING_RULES: BossRules = {
  aggroRange: 8,
  leashRange: 10,
  attackCooldownMs: 2000,
  slam: { firstDelayMs: 5000, everyMs: 5500, windupMs: 1300, radius: 4, damage: 28 },
  rain: { windupMs: 1400, count: 5, radius: 1.3, damage: 20, spread: 1.6 },
};

export const BOSSES: Readonly<Record<BossKind, BossDef>> = {
  elderoak: { kind: 'elderoak', id: BOSS_ID, name: BOSS_NAME, space: ADVENTURE_SPACE, spawn: BOSS_SPAWN, rules: BOSS_RULES },
  crystalking: {
    kind: 'crystalking',
    id: CAVE_BOSS_SPAWN.id,
    name: '수정 골렘왕',
    space: CAVE_SPACE,
    spawn: { id: CAVE_BOSS_SPAWN.id, kind: 'crystalking', x: CAVE_BOSS_SPAWN.x, z: CAVE_BOSS_SPAWN.z },
    rules: CRYSTAL_KING_RULES,
  },
};

/** 보스 id → 보스 표 */
export function bossById(id: string): BossDef | undefined {
  return Object.values(BOSSES).find((b) => b.id === id);
}

/** 그 공간의 보스 (없으면 undefined) */
export function bossInSpace(space: string): BossDef | undefined {
  return Object.values(BOSSES).find((b) => b.space === space);
}

/** 수정 골렘왕 보상 (DB lf_boss_reward2 한도: 아이템 10가지 이하, 개수 1~99, 도토리 0~600) */
export const CRYSTAL_KING_REWARD = {
  coins: [40, 60] as const,
  acorns: 300,
  items: [{ itemId: 'gold_ore', quantity: 3 }] as const,
  diamonds: [2, 3] as const,
  title: 'cave_conqueror',
} as const;
export const CRYSTAL_KING_TOGETHER_BONUS = { coins: 10, acorns: 100, diamonds: 1 } as const;

/** 보스별 보상 (random 주입). 고목왕은 bossReward 와 똑같다 */
export function bossRewardFor(kind: BossKind, together: boolean, random: () => number = Math.random): BossReward {
  if (kind === 'elderoak') return bossReward(together, random);
  const r = CRYSTAL_KING_REWARD;
  let coins = Math.min(r.coins[1], r.coins[0] + Math.floor(random() * (r.coins[1] - r.coins[0] + 1)));
  let diamonds = Math.min(r.diamonds[1], r.diamonds[0] + Math.floor(random() * (r.diamonds[1] - r.diamonds[0] + 1)));
  let currency: number = r.acorns;
  if (together) {
    coins += CRYSTAL_KING_TOGETHER_BONUS.coins;
    diamonds += CRYSTAL_KING_TOGETHER_BONUS.diamonds;
    currency += CRYSTAL_KING_TOGETHER_BONUS.acorns;
  }
  const items: BossReward['items'] = [{ itemId: 'silver_coin', quantity: coins }, ...r.items.map((i) => ({ ...i })), { itemId: 'diamond', quantity: diamonds }];
  return { items, currency, coins, together, title: r.title };
}

/** 받침이 있으면 '이', 없으면 '가' */
function subject(word: string): string {
  const code = word.charCodeAt(word.length - 1) - 0xac00;
  return code >= 0 && code <= 11171 && code % 28 !== 0 ? '이' : '가';
}

/** 보스별 잡았을 때 안내 */
export function bossRewardMessageFor(kind: BossKind, reward: Pick<BossReward, 'coins' | 'currency' | 'together' | 'items'>): string {
  if (kind === 'elderoak') return bossRewardMessage(reward);
  const name = BOSSES[kind].name;
  const diamonds = reward.items.find((i) => i.itemId === 'diamond')?.quantity ?? 0;
  const base = `👑 퐁! ${name}${subject(name)} 반짝 잠들었어요. 🪙 +${reward.coins} · 🌰 +${reward.currency} · 💎 +${diamonds}`;
  return reward.together ? `${base} · 🤝 함께 보너스!` : base;
}

/** 오늘 이 보스 보상을 이미 받았을 때 */
export function bossAlreadyMessageFor(kind: BossKind): string {
  if (kind === 'elderoak') return BOSS_ALREADY_MESSAGE;
  return `👑 ${BOSSES[kind].name} 보상은 하루에 한 번이에요. 내일 또 만나요!`;
}

/** 공간에 들어왔을 때 덧붙이는 보스 안내 */
export function bossEnterNoticeFor(kind: BossKind, alive: boolean): string {
  if (kind === 'elderoak') return bossEnterNotice(alive);
  const name = BOSSES[kind].name;
  return alive
    ? `👑 동굴 가장 깊은 곳에 ${name}${subject(name)} 기다리고 있어요! 친구와 함께 잡으면 보너스가 있어요.`
    : `🌙 ${name}${subject(name) === '이' ? '은' : '는'} 오늘 이미 잠들었어요. 내일 0시에 다시 나타나요.`;
}

/** 처음 잡았을 때 칭호 안내 */
export const CAVE_TITLE_MESSAGE = '🏅 칭호 "동굴 정복자"를 받았어요!';
