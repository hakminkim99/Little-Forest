/**
 * 업데이트 22-A: 캐릭터 옷·모자 (꾸미기만 — 능력치는 바뀌지 않는다).
 *
 * - 칸 4개: hat(모자) · top(옷) · acc(소품: 목도리·리본·안경 같은 얼굴·목 장식) · bottom(바지, 업데이트 23-A). 칸마다 하나씩 입는다.
 * - 가격 0 = 처음부터 가진 무료 옷. 유료 옷은 포근이 상점에서 도토리로 한 번 사면 계속 가진다 (되팔 수 없다).
 * - 이 표는 DB outfit_prices 와 같아야 한다 (server/src/db/outfits.test.ts 가 실제 마이그레이션과 비교).
 * - 가진 옷·입은 옷은 서버(+DB)가 정한다. 클라는 "이 옷을 살래요 / 입을래요" 의도만 보낸다.
 * - 업데이트 23-A: 판매 기간이 있는 옷(sale, 한국 날짜)은 그 기간에만 살 수 있다. 산 옷은 기간이 끝나도 입는다.
 *   DB 의 outfit_prices.sale_from·sale_to 와 같아야 한다 (일치 테스트).
 */
import type { Species } from './avatar';
import { dailyKey } from '../data/dailyQuests';

export const OUTFIT_SLOTS = ['hat', 'top', 'acc', 'bottom'] as const;
export type OutfitSlot = (typeof OUTFIT_SLOTS)[number];

export const OUTFIT_SLOT_INFO: Record<OutfitSlot, { name: string; emoji: string }> = {
  hat: { name: '모자', emoji: '👒' },
  top: { name: '옷', emoji: '👕' },
  acc: { name: '소품', emoji: '🎀' },
  bottom: { name: '바지', emoji: '🩳' },
};

/** 판매 기간 (한국 날짜 'YYYY-MM-DD', 양 끝 포함) */
export interface OutfitSale {
  from: string;
  to: string;
}

/** 업데이트 23-A: 크리스마스 옷 판매 기간 (사용자 확인: 2026-12-20 ~ 2027-01-06) */
export const HOLIDAY_SALE: OutfitSale = { from: '2026-12-20', to: '2027-01-06' };

export interface OutfitDef {
  id: string;
  slot: OutfitSlot;
  name: string;
  emoji: string;
  /** 🌰 도토리 (0 = 무료, 처음부터 가짐) */
  price: number;
  /** 도형 색 (주 색, 보조 색, 포인트 색) */
  colors: { main: string; sub: string; accent: string };
  /** 이 기간에만 살 수 있다 (없으면 언제나) */
  sale?: OutfitSale;
  /** 상점에서 묶어 보여 줄 이름 (예: 크리스마스) */
  group?: string;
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
  // 업데이트 23-A: 천사·악마
  { id: 'angel_dress', slot: 'top', name: '천사옷', emoji: '😇', price: 200, colors: { main: '#fbfaf6', sub: '#ffffff', accent: '#f3d77a' } },
  { id: 'angel_halo', slot: 'hat', name: '천사링', emoji: '😇', price: 180, colors: { main: '#ffe27a', sub: '#fff6c8', accent: '#ffffff' } },
  { id: 'devil_wings', slot: 'top', name: '악마날개', emoji: '😈', price: 220, colors: { main: '#7a2b3e', sub: '#3c2233', accent: '#e8576b' } },
  { id: 'devil_tail', slot: 'bottom', name: '악마꼬리', emoji: '😈', price: 160, colors: { main: '#4a2236', sub: '#7a2b3e', accent: '#e8576b' } },
  // 업데이트 23-A: 크리스마스 (판매 기간에만)
  { id: 'santa_suit', slot: 'top', name: '산타옷', emoji: '🎅', price: 120, colors: { main: '#d9363e', sub: '#fbfaf6', accent: '#f2c53d' }, sale: HOLIDAY_SALE, group: '크리스마스' },
  { id: 'santa_hat', slot: 'hat', name: '산타모자', emoji: '🎅', price: 80, colors: { main: '#d9363e', sub: '#fbfaf6', accent: '#fbfaf6' }, sale: HOLIDAY_SALE, group: '크리스마스' },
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

/** 판매 기간 안인가 (한국 날짜 기준, 양 끝 포함). 기간이 없는 옷은 언제나 true */
export function isOnSale(def: Pick<OutfitDef, 'sale'>, nowMs: number): boolean {
  if (!def.sale) return true;
  const today = dailyKey(nowMs);
  return today >= def.sale.from && today <= def.sale.to;
}

/** 입은 옷 (빈 문자열 = 그 칸은 없음) */
export interface OutfitState {
  hat: string;
  top: string;
  acc: string;
  /** 업데이트 23-A: 바지 칸 */
  bottom: string;
}

export const NO_OUTFIT: OutfitState = Object.freeze({ hat: '', top: '', acc: '', bottom: '' });

/** 밖(DB·네트워크)에서 온 값을 입을 수 있는 옷만 남긴 모양으로 (모르는 id·칸이 틀린 id 는 빈 칸) */
export function sanitizeOutfit(raw: unknown): OutfitState {
  if (!raw || typeof raw !== 'object') return { ...NO_OUTFIT };
  const v = raw as Record<string, unknown>;
  const pick = (slot: OutfitSlot) => (isValidOutfit(slot, v[slot]) ? (v[slot] as string) : '');
  return { hat: pick('hat'), top: pick('top'), acc: pick('acc'), bottom: pick('bottom') };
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
  return a.hat === b.hat && a.top === b.top && a.acc === b.acc && a.bottom === b.bottom;
}

/**
 * 종마다 다른 옷 자리 보정 (머리 묶음 기준: 머리 공 가운데 = 원점, 반지름 약 0.46).
 * - hat: 모자 놓는 자리·크기·앞으로 기울기 (토끼는 긴 귀 앞쪽 사이 · 곰은 둥근 귀 사이 · 고양이는 뾰족 귀 사이)
 * - glasses: 안경 높이·앞 (눈 높이)
 * - earring: 귀걸이 자리 (귀 아래 머리 옆)
 * - back: 날개 자리 (몸통 묶음 기준: 원점 = 몸통 공 가운데, 등 = -z) — 업데이트 23-A
 * - tail: 꼬리 옷 자리 (몸통 묶음 기준, 종마다 있는 꼬리 옆으로 비켜서) — 업데이트 23-A
 */
export interface OutfitAnchor {
  hat: { y: number; z: number; scale: number; tilt: number };
  glasses: { y: number; z: number };
  earring: { x: number; y: number };
  back: { y: number; z: number; scale: number };
  tail: { x: number; y: number; z: number };
}

export const OUTFIT_ANCHORS: Record<Species, OutfitAnchor> = {
  rabbit: {
    hat: { y: 0.4, z: 0.1, scale: 0.72, tilt: 0.28 },
    glasses: { y: 0.03, z: 0.43 },
    earring: { x: 0.42, y: -0.08 },
    back: { y: 0.1, z: -0.33, scale: 1 },
    tail: { x: 0.06, y: -0.16, z: -0.3 },
  },
  bear: {
    hat: { y: 0.41, z: 0.02, scale: 0.86, tilt: 0.12 },
    glasses: { y: 0.03, z: 0.43 },
    earring: { x: 0.44, y: -0.06 },
    back: { y: 0.1, z: -0.34, scale: 1.05 },
    tail: { x: 0.07, y: -0.17, z: -0.31 },
  },
  cat: {
    hat: { y: 0.42, z: 0.04, scale: 0.8, tilt: 0.16 },
    glasses: { y: 0.03, z: 0.43 },
    earring: { x: 0.43, y: -0.07 },
    back: { y: 0.1, z: -0.33, scale: 1 },
    tail: { x: 0.12, y: -0.15, z: -0.29 },
  },
};
