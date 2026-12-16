/**
 * 업데이트 19-A: 반려동물 돌봄 — 간식 · 이름 · 친밀도 (서버·클라 공용).
 *
 * - 간식 표·친밀도 단계·하루 한도의 한 곳. 최종 판단(가방 차감·한도·같은 요청 한 번만)은 DB 함수
 *   (supabase/migrations/20270101000000_pet_care.sql)가 한다. DB 의 pet_treats 는 PET_TREAT_ITEMS 와 같아야 한다
 *   (server/src/db/petCareRepo.test.ts 가 실제 마이그레이션을 실행해 비교한다).
 * - 돌봄은 "내가 데리고 다니는 내 반려동물"만. 하루 = 한국 시간 자정 (오늘의 부탁과 같음).
 * - 벌칙은 없다. 챙기면 좋은 일이 생길 뿐이다 (굶거나 아픈 표현을 쓰지 않는다).
 * - 클라이언트는 "이 간식을 줄래요" / "이 이름으로" 같은 의도만 보낸다. 점수·한도는 서버가 정한다.
 */
import { validateName } from '../avatar/avatar';
import { withJosa } from '../text';
import { CURRENCY, getCollectible, type CollectibleId } from './items';
import { PET_REACTIONS, PETS, type PetKind, type PetReaction } from './pets';

// ───────────── 간식 ─────────────
export type TreatTaste = 'love' | 'ok';

/** 종류별 간식. love = 좋아해요(큰 반응), ok = 보통이에요. 표에 없는 아이템은 간식이 아니다 */
export const PET_TREATS: Record<PetKind, { love: readonly CollectibleId[]; ok: readonly CollectibleId[] }> = {
  puppy: { love: ['apple', 'crucian'], ok: ['raspberry', 'peach', 'minnow'] },
  kitten: { love: ['minnow', 'crucian'], ok: ['peach'] },
  chick: { love: ['raspberry', 'sunflower'], ok: ['apple'] },
  hamster: { love: ['sunflower', 'apple'], ok: ['raspberry'] },
  duckling: { love: ['minnow', 'raspberry'], ok: ['apple', 'peach'] },
};

/** 어떤 종류에게든 간식이 될 수 있는 아이템 (DB pet_treats 와 같아야 한다) */
export const PET_TREAT_ITEMS: readonly CollectibleId[] = [
  ...new Set(Object.values(PET_TREATS).flatMap((t) => [...t.love, ...t.ok])),
].sort();

export function isPetTreatItem(itemId: unknown): itemId is CollectibleId {
  return typeof itemId === 'string' && (PET_TREAT_ITEMS as readonly string[]).includes(itemId);
}

/** 이 종류가 이 간식을 어떻게 느끼는지 (null = 별로 안 좋아해요 → 줄 수 없다) */
export function treatTaste(kind: PetKind, itemId: string): TreatTaste | null {
  const t = PET_TREATS[kind];
  if ((t.love as readonly string[]).includes(itemId)) return 'love';
  if ((t.ok as readonly string[]).includes(itemId)) return 'ok';
  return null;
}

/** 간식 하나로 오르는 친밀도 */
export const PET_TREAT_GAIN: Record<TreatTaste, number> = { love: 4, ok: 2 };
/** 반려동물 한 마리당 하루에 친밀도가 오르는 간식 수 (넘으면 거절하고 간식은 줄지 않는다) */
export const PET_TREAT_DAILY_MAX = 5;
export const PET_FEED_COOLDOWN_MS = 2000;

// ───────────── 친밀도 ─────────────
/** 이 점수 이상이면 그 단계 (♥ 1~5) */
export const AFFINITY_LEVELS = [0, 20, 60, 150, 300] as const;
export const AFFINITY_MAX = 100000;
export const MAX_AFFINITY_LEVEL = AFFINITY_LEVELS.length;

export function affinityLevel(points: number): number {
  let level = 1;
  for (let i = 0; i < AFFINITY_LEVELS.length; i++) if (points >= AFFINITY_LEVELS[i]) level = i + 1;
  return level;
}

export interface AffinityProgress {
  level: number;
  /** 이 단계에서 쌓은 점수 */
  current: number;
  /** 다음 단계까지 필요한 점수 (마지막 단계면 null) */
  needed: number | null;
  /** 0~1 (마지막 단계는 1) */
  ratio: number;
}

export function affinityProgress(points: number): AffinityProgress {
  const level = affinityLevel(points);
  const from = AFFINITY_LEVELS[level - 1];
  const to = level < MAX_AFFINITY_LEVEL ? AFFINITY_LEVELS[level] : null;
  if (to === null) return { level, current: points - from, needed: null, ratio: 1 };
  return { level, current: points - from, needed: to - from, ratio: Math.min(1, (points - from) / (to - from)) };
}

/** "♥♥♡♡♡" */
export function heartsText(level: number): string {
  const n = Math.min(MAX_AFFINITY_LEVEL, Math.max(1, level));
  return '♥'.repeat(n) + '♡'.repeat(MAX_AFFINITY_LEVEL - n);
}

/** 내 반려동물 쓰다듬기: 1번에 오르는 점수와 하루 한도 (오른 점수 기준) */
export const PET_TOUCH_GAIN = 1;
export const PET_TOUCH_DAILY_MAX = 10;

/** 단계가 오를수록 쓰다듬기 반응이 하나씩 늘어난다: ♥2 빙글빙글 · ♥3 곁에 앉기 · ♥4 하트 샤워 · ♥5 특별한 한마디 */
export const PET_LEVEL_REACTIONS: Readonly<Record<number, PetReaction>> = { 2: 'spin', 3: 'sit', 4: 'shower', 5: 'special' };

/** 이 단계에서 내 반려동물을 쓰다듬을 때 나올 수 있는 반응 (서버가 이 중에서 무작위로 고른다) */
export function petTouchReactions(level: number): PetReaction[] {
  const extra: PetReaction[] = [];
  for (let l = 2; l <= Math.min(MAX_AFFINITY_LEVEL, level); l++) extra.push(PET_LEVEL_REACTIONS[l]);
  return [...PET_REACTIONS, ...extra];
}

// ───────────── 이름 ─────────────
export const PET_RENAME_COOLDOWN_MS = 10000;

export type PetNameCheck = { ok: true; name: string | null } | { ok: false; reason: string };

/**
 * 반려동물 이름 검사. 캐릭터 이름과 같은 규칙(길이 10, 글자·숫자·띄어쓰기·_ - 만, 제어 문자 없음).
 * 비워서 보내면 이름을 지운다 (name: null). 이름은 다른 사람 화면에도 보인다 — 서버가 반드시 다시 검사한다.
 */
export function validatePetName(raw: unknown): PetNameCheck {
  if (typeof raw !== 'string') return { ok: false, reason: '이름이 올바르지 않아요' };
  if (raw.trim().length === 0) return { ok: true, name: null };
  const r = validateName(raw);
  return r.ok ? { ok: true, name: r.name } : { ok: false, reason: r.reason };
}

/** 이름이 없으면 종류 이름 ("강아지") */
export function petDisplayName(kind: PetKind, nickname: string | null | undefined): string {
  return nickname && nickname.length > 0 ? nickname : PETS[kind].name;
}

// ───────────── 글자 ─────────────
export const PET_CARE_TEXT = {
  noPet: '데리고 다니는 반려동물이 없어요. 가방에서 한 마리를 골라 주세요.',
  notTreat: '그건 간식이 아니에요.',
  fainted: '지금은 반려동물을 돌볼 수 없어요.',
  busy: '지금은 반려동물을 돌볼 수 없어요. 잠시 후에 해 주세요.',
  cooldown: '조금만 천천히 주세요~',
  full: '배가 불러요~ 내일 또 주세요. 🐾',
  unavailable: '지금은 반려동물을 돌볼 수 없어요.',
  pending: '앞의 일을 처리하는 중이에요.',
  saveFailed: '저장하지 못했어요. 가방은 그대로예요. 잠시 후 다시 해 주세요.',
  renameCooldown: '이름은 조금 있다가 다시 바꿀 수 있어요.',
  playCooldown: '조금 쉬었다가 놀아요~',
} as const;

export function petNotTreatMessage(kind: PetKind, nickname: string | null | undefined): string {
  return `${withJosa(petDisplayName(kind, nickname), '은/는')} 그건 별로 안 좋아해요.`;
}

const TREAT_LINES: Record<PetKind, Record<TreatTaste, string>> = {
  puppy: { love: '멍멍! 꼬리가 프로펠러처럼 돌아요!', ok: '멍! 맛있게 먹었어요.' },
  kitten: { love: '야옹~ 골골골… 너무 좋아해요!', ok: '냠냠. …나쁘지 않대요.' },
  chick: { love: '삐약삐약! 폴짝폴짝 신나요!', ok: '삐약! 쪼르르 먹었어요.' },
  hamster: { love: '볼이 빵빵~ 찍찍!', ok: '찍! 오물오물 먹었어요.' },
  duckling: { love: '꽥꽥! 뒤뚱뒤뚱 춤을 춰요!', ok: '꽥! 맛있게 먹었어요.' },
};

/** 간식을 줬을 때 나에게 보이는 한마디 */
export function petTreatMessage(kind: PetKind, nickname: string | null | undefined, itemName: string, itemEmoji: string, taste: TreatTaste, gain: number): string {
  return `${itemEmoji} ${petDisplayName(kind, nickname)}에게 ${itemName} ${taste === 'love' ? '(좋아해요!) ' : ''}줬어요. ${TREAT_LINES[kind][taste]} (♥ +${gain})`;
}

/** 친밀도 단계가 오를 때 */
export function petLevelUpMessage(kind: PetKind, nickname: string | null | undefined, level: number): string {
  return `✨ ${withJosa(petDisplayName(kind, nickname), '와/과')} 더 가까워졌어요! ${heartsText(level)}`;
}

// ───────────── 업데이트 19-B: 보물 찾기 ─────────────
// 반려동물 위치는 서버가 모른다 → 마을 야외에서 "주인이 걸은 거리"로 판정하고, 보물은 주인 앞쪽에 놓는다.
/** 마을 야외에서 이만큼 걸을 때마다 한 번 굴린다 */
export const TREASURE_WALK_DISTANCE = 80;
/** 줍을 수 있는 시간 (지나면 조용히 사라지고, 한도는 주운 순간에만 깎인다) */
export const TREASURE_LIFETIME_MS = 60000;
/** 줍는 거리 (서버는 여유를 조금 더 준다) */
export const TREASURE_CLAIM_RANGE = 2.5;
/** 주인 앞쪽 이만큼에 보물 자리를 만든다 */
export const TREASURE_SPOT_FORWARD = 1.8;
/** ♥ 1~5 단계별 하루 줍기 한도 */
export const TREASURE_DAILY_CAP: readonly number[] = [3, 3, 4, 5, 6];
/** 오늘 발견만 하고 못 주운 것까지 합쳐 메모리로 세는 상한 = 줍기 한도 + 이만큼 */
export const TREASURE_DISCOVERY_SLACK = 2;
/** 보물 하나를 주울 때 오르는 친밀도 */
export const PET_TREASURE_GAIN = 3;

export function treasureDailyCap(level: number): number {
  return TREASURE_DAILY_CAP[Math.min(TREASURE_DAILY_CAP.length, Math.max(1, level)) - 1];
}

/** 걸은 거리마다 발견할 확률: 0.30 + 0.05 × (♥ - 1) */
export function treasureChance(level: number): number {
  return 0.3 + 0.05 * (Math.min(MAX_AFFINITY_LEVEL, Math.max(1, level)) - 1);
}

export interface TreasureReward {
  items: { itemId: CollectibleId; quantity: number }[];
  /** 도토리 */
  currency: number;
}

interface TreasureEntry {
  weight: number;
  /** 도토리 양 범위 */
  acorns?: readonly [number, number];
  /** 아이템 후보 (하나를 고른다) / 수량 범위 */
  items?: readonly CollectibleId[];
  quantity?: readonly [number, number];
}

/** 보물 보상표 (가중치). 전부 실제 아이템이어야 한다 (테스트) */
export const PET_TREASURE_TABLE: readonly TreasureEntry[] = [
  { weight: 50, acorns: [10, 30] },
  { weight: 20, items: ['flower_seed', 'peach_seed', 'lemon_seed'], quantity: [1, 1] },
  { weight: 18, items: ['pinecone', 'shell', 'maple_leaf'], quantity: [1, 1] },
  { weight: 10, items: ['silver_coin'], quantity: [1, 2] },
  { weight: 2, items: ['clover'], quantity: [1, 1] },
];

function between(range: readonly [number, number], random: () => number): number {
  return range[0] + Math.floor(random() * (range[1] - range[0] + 1));
}

/** 서버가 보물 보상을 뽑는다 (random 은 0..1, 테스트에서 고정값을 넣는다). 클라가 정하는 값은 없다 */
export function rollTreasure(random: () => number): TreasureReward {
  const total = PET_TREASURE_TABLE.reduce((s, e) => s + e.weight, 0);
  let r = random() * total;
  let entry = PET_TREASURE_TABLE[PET_TREASURE_TABLE.length - 1];
  for (const e of PET_TREASURE_TABLE) {
    if (r < e.weight) {
      entry = e;
      break;
    }
    r -= e.weight;
  }
  if (entry.acorns) return { items: [], currency: between(entry.acorns, random) };
  const ids = entry.items ?? [];
  const itemId = ids[Math.min(ids.length - 1, Math.floor(random() * ids.length))];
  return { items: [{ itemId, quantity: between(entry.quantity ?? [1, 1], random) }], currency: 0 };
}

const TREASURE_LINES: Record<PetKind, string> = {
  puppy: '멍! 이거 봐!',
  kitten: '…야옹. (슬쩍 내민다)',
  chick: '삐약! 찾았다!',
  hamster: '찍찍! 볼에서 꺼냈어요!',
  duckling: '꽥꽥! 이거 어때요?',
};

export const TREASURE_TEXT = {
  full: '오늘은 더 못 찾을 것 같아요~ 내일 또 같이 걸어요. 🐾',
  gone: '보물이 사라졌어요. 다음에 또 찾을 수 있어요!',
  far: '조금 더 가까이 가 주세요.',
  busy: '지금은 확인할 수 없어요.',
} as const;

/** "🌰 도토리 12개" · "🐚 조개껍데기" · "🪙 은색 동전 ×2" */
export function treasureRewardLabel(reward: TreasureReward): string {
  if (reward.items.length === 0) return `${CURRENCY.emoji} ${CURRENCY.name} ${reward.currency}개`;
  return reward.items
    .map((i) => {
      const c = getCollectible(i.itemId);
      return `${c?.emoji ?? ''} ${c?.name ?? i.itemId}${i.quantity > 1 ? ` ×${i.quantity}` : ''}`.trim();
    })
    .join(', ');
}

/** 보물을 주웠을 때 한마디 */
export function petTreasureMessage(kind: PetKind, nickname: string | null | undefined, reward: TreasureReward): string {
  return `✨ ${petDisplayName(kind, nickname)}: ${TREASURE_LINES[kind]} 찾았어요! ${treasureRewardLabel(reward)} (♥ +${PET_TREASURE_GAIN})`;
}

// ───────────── 업데이트 19-B: 공놀이 ─────────────
export const PET_PLAY_GAIN = 2;
/** 공놀이로 오르는 친밀도의 하루 한도 (차도 놀 수는 있고 점수만 안 오른다) */
export const PET_PLAY_DAILY_MAX = 10;
export const PET_PLAY_COOLDOWN_MS = 6000;

/** 공이 날아가는 시간 / 굴러서 멈추는 시간 (초) */
export const FETCH_FLIGHT_S = 0.8;
export const FETCH_ROLL_S = 0.9;
/** 반려동물이 공을 물고 쉬었다 오는 시간 / 내려놓고 꼬리 흔드는 시간 (초) */
export const FETCH_GRAB_S = 0.35;
export const FETCH_DROP_S = 1.2;
/** 이만큼 지나도 끝나지 않으면 공놀이를 접는다 (초) */
export const FETCH_MAX_S = 8;

export interface FetchPlan {
  /** 던지는 방향: 주인이 보는 방향에서 옆으로 틀어진 각도 (라디안) */
  angle: number;
  /** 떨어지는 곳까지 / 거기서 더 굴러가는 거리 */
  distance: number;
  roll: number;
  /** 반려동물이 달리는 속도 (m/s) */
  speed: number;
  /** 고양이처럼 가끔 공을 한 번 툭 치고 딴짓하는 시간 (초, 0 = 안 함) */
  dawdle: number;
}

/** seed 한 숫자로 정해지는 난수 (모든 화면이 같은 값을 얻는다) */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FETCH_SPEED: Record<PetKind, number> = { puppy: 5.2, kitten: 4.6, chick: 3.4, hamster: 3.8, duckling: 3.6 };

/** 공놀이 계획 (순수 함수 — 같은 종류·seed 면 같은 결과) */
export function fetchPlan(kind: PetKind, seed: number): FetchPlan {
  const rnd = seededRandom(seed);
  const angle = (rnd() - 0.5) * 1.0;
  const distance = 4 + rnd() * 2.5;
  const roll = 0.8 + rnd() * 1.2;
  const dawdle = kind === 'kitten' && rnd() < 0.5 ? 1.0 + rnd() * 0.8 : 0;
  return { angle, distance, roll, speed: FETCH_SPEED[kind], dawdle };
}

export interface FetchOwner {
  x: number;
  z: number;
  rotY: number;
}

export interface FetchPoints {
  start: { x: number; z: number };
  landing: { x: number; z: number };
  final: { x: number; z: number };
}

/** 던지는 곳·떨어지는 곳·멈추는 곳 (벽 보정 전. 화면이 resolveCollisions 로 밀어낸다) */
export function fetchPoints(plan: FetchPlan, owner: FetchOwner): FetchPoints {
  const dir = owner.rotY + plan.angle;
  const sx = Math.sin(dir);
  const sz = Math.cos(dir);
  const start = { x: owner.x + Math.sin(owner.rotY) * 0.5, z: owner.z + Math.cos(owner.rotY) * 0.5 };
  const landing = { x: start.x + sx * plan.distance, z: start.z + sz * plan.distance };
  return { start, landing, final: { x: landing.x + sx * plan.roll, z: landing.z + sz * plan.roll } };
}

/** 던진 지 t 초 뒤 공의 자리와 높이 (포물선 → 통통 → 굴러서 멈춤) */
export function ballAt(points: FetchPoints, t: number): { x: number; y: number; z: number } {
  const { start, landing, final } = points;
  if (t <= 0) return { x: start.x, y: 1, z: start.z };
  if (t < FETCH_FLIGHT_S) {
    const k = t / FETCH_FLIGHT_S;
    return { x: start.x + (landing.x - start.x) * k, y: 1 + 1.6 * 4 * k * (1 - k) * (1 - k * 0.5) - k * 0.85, z: start.z + (landing.z - start.z) * k };
  }
  const k = Math.min(1, (t - FETCH_FLIGHT_S) / FETCH_ROLL_S);
  const ease = 1 - (1 - k) * (1 - k);
  // 한 번 작게 통통
  const hop = k < 1 ? Math.abs(Math.sin(k * Math.PI * 1.5)) * 0.22 * (1 - k) : 0;
  return { x: landing.x + (final.x - landing.x) * ease, y: 0.15 + hop, z: landing.z + (final.z - landing.z) * ease };
}
