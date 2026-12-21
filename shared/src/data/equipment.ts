/**
 * 업데이트 8-3C: 뚝딱의 대장간 — 칼·갑옷 등급, 능력치, 만드는 법.
 *
 * - 사람마다 칸(칼·갑옷)마다 하나만 가진다. DB 에는 "지금 등급"만 저장 (player_equipment).
 * - 업그레이드하면 아래 등급 장비가 재료로 사라지고 한 단계 위가 된다 → 등급을 건너뛸 수 없다.
 * - 등급이 오를수록 은색 동전·나뭇가지·광석이 모두 더 많이 필요하다 (사용자 요청, 문서 표보다 늘림).
 * - 만드는 법은 DB 표 smith_recipes 와 똑같아야 한다 (server/src/db/smithRepo.test.ts 에서 확인).
 *   서버·DB 가 이 값으로 재료를 확인·차감하고, 클라는 대장간 창에서 보여 주기만 한다.
 */
import type { CollectibleId } from './items';
import { enhanceAttackBonus } from './enhance';
import type { ToolId } from './oreCrafts';

export const EQUIPMENT_SLOTS = ['weapon', 'armor'] as const;
export type EquipmentSlot = (typeof EQUIPMENT_SLOTS)[number];
/** 0 없음 · 1 나무 · 2 구리 · 3 철 · 4 금 · 5 다이아몬드 */
export type EquipmentTier = 0 | 1 | 2 | 3 | 4 | 5;
export const MAX_EQUIPMENT_TIER = 5;

export interface Equipment {
  weapon: EquipmentTier;
  armor: EquipmentTier;
  /** 업데이트 23-D: 다이아 칼 강화 수치 (0~10, 없으면 0) */
  weaponPlus?: number;
  /** 업데이트 25-B: 가진 생활 도구 (없으면 []) */
  tools?: ToolId[];
}
export const NO_EQUIPMENT: Equipment = { weapon: 0, armor: 0 };

export function isEquipmentSlot(v: unknown): v is EquipmentSlot {
  return v === 'weapon' || v === 'armor';
}
export function isEquipmentTier(v: unknown): v is EquipmentTier {
  return Number.isInteger(v) && (v as number) >= 0 && (v as number) <= MAX_EQUIPMENT_TIER;
}
/** 서버·DB 에서 온 값을 안전한 등급으로 (이상하면 0) */
export function toEquipmentTier(v: unknown): EquipmentTier {
  return isEquipmentTier(v) ? v : 0;
}

export interface TierInfo {
  /** 재료 이름 (나무·구리…) */
  material: string;
  /** 화면 색 (칼날·갑옷판) */
  color: string;
  /** 칼 이름 / 갑옷 이름 */
  weaponName: string;
  armorName: string;
}

export const EQUIPMENT_TIERS: readonly TierInfo[] = [
  { material: '없음', color: '#c9bfb5', weaponName: '맨손', armorName: '갑옷 없음' },
  { material: '나무', color: '#a8794b', weaponName: '나무 칼', armorName: '나무 갑옷' },
  { material: '구리', color: '#d9824a', weaponName: '구리 칼', armorName: '구리 갑옷' },
  { material: '철', color: '#9aa3ad', weaponName: '철 칼', armorName: '철 갑옷' },
  { material: '금', color: '#f2c53d', weaponName: '금 칼', armorName: '금 갑옷' },
  { material: '다이아몬드', color: '#8fdcf2', weaponName: '다이아몬드 칼', armorName: '다이아몬드 갑옷' },
];

export function equipmentName(slot: EquipmentSlot, tier: EquipmentTier): string {
  const t = EQUIPMENT_TIERS[tier];
  return slot === 'weapon' ? t.weaponName : t.armorName;
}
export const SLOT_EMOJI: Record<EquipmentSlot, string> = { weapon: '🗡️', armor: '🛡️' };

/** 칼 공격력 (0 = 맨손 2, 3-B 와 같은 값) */
export const WEAPON_ATTACK: readonly number[] = [2, 5, 9, 14, 20, 28];
/** 갑옷: 최대 HP 에 더하는 값 / 방어력 */
export const ARMOR_BONUS_HP: readonly number[] = [0, 20, 40, 70, 100, 150];
export const ARMOR_DEFENSE: readonly number[] = [0, 1, 2, 4, 6, 9];

export const BASE_MAX_HP = 100;
export const BASE_MAX_MP = 40;

export interface EquipmentStats {
  attack: number;
  maxHp: number;
  maxMp: number;
  defense: number;
}

/** 장비 등급 → 능력치 (전투가 이것만 쓴다). 23-D: 다이아 칼 강화 수치만큼 공격력이 더해진다 (0 이면 지금과 같다) */
export function combatStats(weaponTier: number, armorTier: number, weaponPlus = 0): EquipmentStats {
  const w = toEquipmentTier(weaponTier);
  const a = toEquipmentTier(armorTier);
  return { attack: WEAPON_ATTACK[w] + enhanceAttackBonus(w, weaponPlus), maxHp: BASE_MAX_HP + ARMOR_BONUS_HP[a], maxMp: BASE_MAX_MP, defense: ARMOR_DEFENSE[a] };
}

export interface RecipeCost {
  itemId: CollectibleId;
  quantity: number;
}

export interface EquipmentRecipe {
  slot: EquipmentSlot;
  /** 만들어지는 등급 (재료로 toTier - 1 등급 장비가 사라진다, 1 이면 맨손에서 처음 만들기) */
  toTier: Exclude<EquipmentTier, 0>;
  branch: number;
  ore: RecipeCost | null;
  coins: number;
}

const ORES: readonly (CollectibleId | null)[] = [null, null, 'copper_ore', 'iron_ore', 'gold_ore', 'diamond'];

/** [나뭇가지, 광석 수, 은색 동전] — 등급이 오를수록 셋 다 늘어난다 */
const WEAPON_COSTS: readonly [number, number, number][] = [
  [10, 0, 5],
  [12, 5, 15],
  [14, 6, 35],
  [16, 7, 70],
  [18, 8, 140],
];
const ARMOR_COSTS: readonly [number, number, number][] = [
  [15, 0, 8],
  [17, 6, 20],
  [19, 7, 45],
  [21, 8, 90],
  [23, 9, 180],
];

function build(slot: EquipmentSlot, costs: readonly [number, number, number][]): EquipmentRecipe[] {
  return costs.map(([branch, oreQty, coins], i) => {
    const toTier = (i + 1) as Exclude<EquipmentTier, 0>;
    const ore = ORES[toTier];
    return { slot, toTier, branch, ore: ore ? { itemId: ore, quantity: oreQty } : null, coins };
  });
}

export const EQUIPMENT_RECIPES: readonly EquipmentRecipe[] = [...build('weapon', WEAPON_COSTS), ...build('armor', ARMOR_COSTS)];

/** 지금 등급에서 다음 단계 만드는 법 (최고 등급이면 null) */
export function nextRecipe(slot: EquipmentSlot, currentTier: number): EquipmentRecipe | null {
  return EQUIPMENT_RECIPES.find((r) => r.slot === slot && r.toTier === currentTier + 1) ?? null;
}

/** 재료 목록 (나뭇가지 · 광석 · 은색 동전 순서) */
export function recipeCosts(r: EquipmentRecipe): RecipeCost[] {
  const list: RecipeCost[] = [{ itemId: 'branch', quantity: r.branch }];
  if (r.ore) list.push(r.ore);
  list.push({ itemId: 'silver_coin', quantity: r.coins });
  return list;
}

export interface CostCheck extends RecipeCost {
  have: number;
  enough: boolean;
}

/** 가방과 비교한 재료별 가진 수 / 필요 수 (대장간 창이 그린다. 진짜 확인은 DB 가 잠근 뒤에) */
export function checkRecipe(r: EquipmentRecipe, have: (itemId: string) => number): CostCheck[] {
  return recipeCosts(r).map((c) => {
    const n = have(c.itemId);
    return { ...c, have: n, enough: n >= c.quantity };
  });
}

export function canAfford(r: EquipmentRecipe, have: (itemId: string) => number): boolean {
  return checkRecipe(r, have).every((c) => c.enough);
}

// ───────────── 대장간 ─────────────

export const SMITH_ID = 'ttukttak' as const;
/** 대장간 창을 열고 만들 수 있는 거리 (서버가 뚝딱의 지금 위치로 확인) */
export const SMITH_RANGE = 3.2;

export const SMITH_THANKS = '…좋군. 잘 어울린다.';
export const SMITH_MAX_MESSAGE = '🌟 최고의 장비예요!';
export const SMITH_SHORT_MESSAGE = '재료가 조금 모자라요';
