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
import type { CollectibleId } from './items';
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
