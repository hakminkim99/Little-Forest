import {
  checkRecipe,
  combatStats,
  equipmentName,
  getCollectible,
  nextRecipe,
  type CostCheck,
  type Equipment,
  type EquipmentSlot,
  type EquipmentTier,
  weaponPlusName,
} from '@little-forest/shared';

/**
 * 업데이트 8-3C: 대장간 창·가방 '장비' 구역에 보여 줄 내용 (순수 함수 — 테스트 가능).
 * 진짜 확인(등급·재료)은 서버·DB 가 한다. 여기서는 가방을 보고 미리 보여 주기만 한다.
 */

export interface StatLine {
  label: string;
  from: number;
  to: number;
}

export interface CostLine extends CostCheck {
  name: string;
  emoji: string;
}

export interface SmithyCard {
  slot: EquipmentSlot;
  tier: EquipmentTier;
  name: string;
  /** 지금 능력치 한 줄 ("공격력 5" / "최대 HP +20 · 방어력 1") */
  statsText: string;
  /** 다음 단계 (최고 등급이면 null) */
  next: {
    toTier: EquipmentTier;
    name: string;
    /** 아래 등급 장비가 재료로 사라지는지 (1 등급은 처음 만들기) */
    consumes: string | null;
    costs: CostLine[];
    stats: StatLine[];
    canCraft: boolean;
    /** "만들기" / "업그레이드" */
    action: string;
  } | null;
}

function statsText(slot: EquipmentSlot, tier: number): string {
  const s = combatStats(slot === 'weapon' ? tier : 0, slot === 'armor' ? tier : 0);
  if (slot === 'weapon') return `공격력 ${s.attack}`;
  return `최대 HP ${s.maxHp} · 방어력 ${s.defense}`;
}

export function smithyCard(slot: EquipmentSlot, tier: EquipmentTier, have: (itemId: string) => number): SmithyCard {
  const recipe = nextRecipe(slot, tier);
  const base = { slot, tier, name: equipmentName(slot, tier), statsText: statsText(slot, tier) };
  if (!recipe) return { ...base, next: null };
  const to = recipe.toTier;
  const now = combatStats(slot === 'weapon' ? tier : 0, slot === 'armor' ? tier : 0);
  const after = combatStats(slot === 'weapon' ? to : 0, slot === 'armor' ? to : 0);
  const stats: StatLine[] =
    slot === 'weapon'
      ? [{ label: '공격력', from: now.attack, to: after.attack }]
      : [
          { label: '최대 HP', from: now.maxHp, to: after.maxHp },
          { label: '방어력', from: now.defense, to: after.defense },
        ];
  const costs = checkRecipe(recipe, have).map((c) => {
    const def = getCollectible(c.itemId);
    return { ...c, name: def?.name ?? c.itemId, emoji: def?.emoji ?? '❔' };
  });
  return {
    ...base,
    next: {
      toTier: to,
      name: equipmentName(slot, to),
      consumes: tier > 0 ? equipmentName(slot, tier) : null,
      costs,
      stats,
      canCraft: costs.every((c) => c.enough),
      action: tier === 0 ? '만들기' : '업그레이드',
    },
  };
}

/** 가방 '장비' 구역: 지금 칼·갑옷과 합친 능력치 */
export function equipmentSummary(gear: Equipment): { weapon: string; armor: string; attack: number; maxHp: number; defense: number } {
  // 업데이트 23-D: 강화 수치 (다이아 칼 +7, 마검)
  const plus = gear.weaponPlus ?? 0;
  const s = combatStats(gear.weapon, gear.armor, plus);
  return { weapon: weaponPlusName(equipmentName('weapon', gear.weapon), gear.weapon, plus), armor: equipmentName('armor', gear.armor), attack: s.attack, maxHp: s.maxHp, defense: s.defense };
}
