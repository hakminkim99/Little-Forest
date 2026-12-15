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
import { ADVENTURE_BOSS_HOME, ADVENTURE_ORIGIN } from '../world/adventure';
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
