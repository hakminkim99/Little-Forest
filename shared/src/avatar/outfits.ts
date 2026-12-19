/**
 * 업데이트 22-A: 캐릭터 옷·모자 (꾸미기만 — 능력치는 바뀌지 않는다).
 *
 * - 칸 3개: hat(모자) · top(옷) · acc(소품: 목도리·리본·안경 같은 얼굴·목 장식). 칸마다 하나씩 입는다.
 * - 가격 0 = 처음부터 가진 무료 옷. 유료 옷은 포근이 상점에서 도토리로 한 번 사면 계속 가진다 (되팔 수 없다).
 * - 이 표는 DB outfit_prices 와 같아야 한다 (server/src/db/outfits.test.ts 가 실제 마이그레이션과 비교).
 * - 가진 옷·입은 옷은 서버(+DB)가 정한다. 클라는 "이 옷을 살래요 / 입을래요" 의도만 보낸다.
 */
import type { Species } from './avatar';

export const OUTFIT_SLOTS = ['hat', 'top', 'acc'] as const;
export type OutfitSlot = (typeof OUTFIT_SLOTS)[number];

export const OUTFIT_SLOT_INFO: Record<OutfitSlot, { name: string; emoji: string }> = {
  hat: { name: '모자', emoji: '👒' },
  top: { name: '옷', emoji: '👕' },
  acc: { name: '소품', emoji: '🎀' },
};

export interface OutfitDef {
  id: string;
  slot: OutfitSlot;
  name: string;
  emoji: string;
  /** 🌰 도토리 (0 = 무료, 처음부터 가짐) */
  price: number;
  /** 도형 색 (주 색, 보조 색, 포인트 색) */
  colors: { main: string; sub: string; accent: string };
}

export const OUTFITS: readonly OutfitDef[] = [
  // 모자
  { id: 'straw_hat', slot: 'hat', name: '밀짚모자', emoji: '👒', price: 0, colors: { main: '#e9c77b', sub: '#d9ad5c', accent: '#e86f6f' } },
  { id: 'flower_crown', slot: 'hat', name: '꽃 화관', emoji: '🌸', price: 40, colors: { main: '#7fb069', sub: '#f7a8c0', accent: '#fff3a8' } },
  { id: 'knit_hat', slot: 'hat', name: '털모자', emoji: '🧶', price: 60, colors: { main: '#7aa6d8', sub: '#f4f1ea', accent: '#f4f1ea' } },
  { id: 'acorn_cap', slot: 'hat', name: '도토리 모자', emoji: '🌰', price: 80, colors: { main: '#9b6b43', sub: '#6e4a2e', accent: '#5a3b24' } },
  { id: 'wizard_hat', slot: 'hat', name: '마법사 모자', emoji: '🧙', price: 150, colors: { main: '#6d5bb5', sub: '#4b3e8a', accent: '#ffe27a' } },
  // 옷
  { id: 'stripe_tee', slot: 'top', name: '줄무늬 티', emoji: '👕', price: 0, colors: { main: '#f7f3ea', sub: '#7aa6d8', accent: '#7aa6d8' } },
  { id: 'overalls', slot: 'top', name: '멜빵바지', emoji: '👖', price: 50, colors: { main: '#5f86c4', sub: '#4a6da3', accent: '#f2d36b' } },
  { id: 'raincoat', slot: 'top', name: '비옷', emoji: '🧥', price: 70, colors: { main: '#f6d34a', sub: '#e6bd2c', accent: '#fff6c8' } },
  { id: 'hanbok_vest', slot: 'top', name: '한복 조끼', emoji: '🎎', price: 100, colors: { main: '#e5737f', sub: '#6fb3a0', accent: '#f6e3a1' } },
  { id: 'wool_sweater', slot: 'top', name: '털 스웨터', emoji: '🧶', price: 90, colors: { main: '#c9a2d8', sub: '#b088c2', accent: '#f4f1ea' } },
  // 소품
  { id: 'red_scarf', slot: 'acc', name: '빨간 목도리', emoji: '🧣', price: 0, colors: { main: '#e0575b', sub: '#c44448', accent: '#f4f1ea' } },
  { id: 'ribbon', slot: 'acc', name: '리본', emoji: '🎀', price: 30, colors: { main: '#f48fb1', sub: '#e57399', accent: '#fff0f5' } },
  { id: 'round_glasses', slot: 'acc', name: '동그란 안경', emoji: '👓', price: 40, colors: { main: '#5a4636', sub: '#dff1ff', accent: '#5a4636' } },
  { id: 'bow_tie', slot: 'acc', name: '나비넥타이', emoji: '👔', price: 50, colors: { main: '#3f4a7a', sub: '#2f385e', accent: '#ffe27a' } },
  { id: 'flower_earrings', slot: 'acc', name: '꽃 귀걸이', emoji: '🌼', price: 60, colors: { main: '#ffd54f', sub: '#ff9fae', accent: '#fff8e1' } },
];

const BY_ID = new Map(OUTFITS.map((o) => [o.id, o]));

export const OUTFIT_ID_PATTERN = /^[a-z0-9_]{1,30}$/;

export const FREE_OUTFIT_IDS: readonly string[] = OUTFITS.filter((o) => o.price === 0).map((o) => o.id);

export function isOutfitId(value: unknown): value is string {
  return typeof value === 'string' && BY_ID.has(value);
}

export function getOutfit(id: string): OutfitDef | undefined {
  return BY_ID.get(id);
}

export function isFreeOutfit(id: string): boolean {
  return BY_ID.get(id)?.price === 0;
}

/** 이 칸에 입을 수 있는 옷 id 인가 */
export function isValidOutfit(slot: OutfitSlot, id: unknown): boolean {
  return isOutfitId(id) && BY_ID.get(id)?.slot === slot;
}

export function outfitsOfSlot(slot: OutfitSlot): OutfitDef[] {
  return OUTFITS.filter((o) => o.slot === slot);
}

/** 입은 옷 (빈 문자열 = 그 칸은 없음) */
export interface OutfitState {
  hat: string;
  top: string;
  acc: string;
}

export const NO_OUTFIT: OutfitState = Object.freeze({ hat: '', top: '', acc: '' });

/** 밖(DB·네트워크)에서 온 값을 입을 수 있는 옷만 남긴 모양으로 (모르는 id·칸이 틀린 id 는 빈 칸) */
export function sanitizeOutfit(raw: unknown): OutfitState {
  if (!raw || typeof raw !== 'object') return { ...NO_OUTFIT };
  const v = raw as Record<string, unknown>;
  const pick = (slot: OutfitSlot) => (isValidOutfit(slot, v[slot]) ? (v[slot] as string) : '');
  return { hat: pick('hat'), top: pick('top'), acc: pick('acc') };
}

/** 가진 (유료) 옷 목록 정리: 아는 id 만, 중복 없이 */
export function sanitizeOwnedOutfits(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter(isOutfitId))];
}

/** 이 사람이 입을 수 있는 옷인가 (무료이거나 가진 것) */
export function canWearOutfit(id: string, owned: readonly string[]): boolean {
  return isOutfitId(id) && (isFreeOutfit(id) || owned.includes(id));
}

export function sameOutfit(a: OutfitState, b: OutfitState): boolean {
  return a.hat === b.hat && a.top === b.top && a.acc === b.acc;
}

/**
 * 종마다 다른 옷 자리 보정 (머리 묶음 기준: 머리 공 가운데 = 원점, 반지름 약 0.46).
 * - hat: 모자 놓는 자리·크기·앞으로 기울기 (토끼는 긴 귀 앞쪽 사이 · 곰은 둥근 귀 사이 · 고양이는 뾰족 귀 사이)
 * - glasses: 안경 높이·앞 (눈 높이)
 * - earring: 귀걸이 자리 (귀 아래 머리 옆)
 */
export interface OutfitAnchor {
  hat: { y: number; z: number; scale: number; tilt: number };
  glasses: { y: number; z: number };
  earring: { x: number; y: number };
}

export const OUTFIT_ANCHORS: Record<Species, OutfitAnchor> = {
  rabbit: { hat: { y: 0.4, z: 0.1, scale: 0.72, tilt: 0.28 }, glasses: { y: 0.03, z: 0.43 }, earring: { x: 0.42, y: -0.08 } },
  bear: { hat: { y: 0.41, z: 0.02, scale: 0.86, tilt: 0.12 }, glasses: { y: 0.03, z: 0.43 }, earring: { x: 0.44, y: -0.06 } },
  cat: { hat: { y: 0.42, z: 0.04, scale: 0.8, tilt: 0.16 }, glasses: { y: 0.03, z: 0.43 }, earring: { x: 0.43, y: -0.07 } },
};
