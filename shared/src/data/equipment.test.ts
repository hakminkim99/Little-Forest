import { describe, expect, it } from 'vitest';
import { combatStatsFor, PLAYER_BASE } from './combat';
import {
  EQUIPMENT_RECIPES,
  canAfford,
  checkRecipe,
  combatStats,
  equipmentName,
  nextRecipe,
  recipeCosts,
  toEquipmentTier,
  type EquipmentSlot,
} from './equipment';
import { isCollectibleId } from './items';
import { FIRST_GIFTS, pickDialogue, topicCount } from './villagers';

const SLOTS: EquipmentSlot[] = ['weapon', 'armor'];

describe('장비 능력치 (업데이트 8-3C)', () => {
  it('문서 표와 같은 공격력·최대 HP·방어력', () => {
    expect([0, 1, 2, 3, 4, 5].map((t) => combatStats(t, 0).attack)).toEqual([2, 5, 9, 14, 20, 28]);
    expect([0, 1, 2, 3, 4, 5].map((t) => combatStats(0, t).maxHp)).toEqual([100, 120, 140, 170, 200, 250]);
    expect([0, 1, 2, 3, 4, 5].map((t) => combatStats(0, t).defense)).toEqual([0, 1, 2, 4, 6, 9]);
  });
  it('장비가 없으면 3-B 의 기본값과 같다', () => {
    expect(combatStatsFor()).toEqual({ attack: PLAYER_BASE.attack, maxHp: PLAYER_BASE.maxHp, maxMp: PLAYER_BASE.maxMp, defense: PLAYER_BASE.defense });
    expect(combatStatsFor(3, 2)).toEqual(combatStats(3, 2));
  });
  it('이상한 등급은 0 으로', () => {
    expect(toEquipmentTier(7)).toBe(0);
    expect(toEquipmentTier(-1)).toBe(0);
    expect(toEquipmentTier(2.5)).toBe(0);
    expect(combatStats(99, 99)).toEqual(combatStats(0, 0));
  });
  it('이름', () => {
    expect(equipmentName('weapon', 1)).toBe('나무 칼');
    expect(equipmentName('armor', 5)).toBe('다이아몬드 갑옷');
  });
});

describe('만드는 법', () => {
  it('칸마다 1~5 등급이 하나씩, 다음 단계는 바로 위 등급만', () => {
    for (const slot of SLOTS) {
      expect(EQUIPMENT_RECIPES.filter((r) => r.slot === slot).map((r) => r.toTier)).toEqual([1, 2, 3, 4, 5]);
      for (let t = 0; t < 5; t++) expect(nextRecipe(slot, t)?.toTier).toBe(t + 1);
      expect(nextRecipe(slot, 5)).toBeNull();
    }
  });
  it('나무는 나뭇가지·동전만, 그 위는 구리·철·금·다이아 광석', () => {
    for (const slot of SLOTS) {
      expect(nextRecipe(slot, 0)!.ore).toBeNull();
      expect([1, 2, 3, 4].map((t) => nextRecipe(slot, t)!.ore!.itemId)).toEqual(['copper_ore', 'iron_ore', 'gold_ore', 'diamond']);
    }
  });
  it('등급이 오를수록 은색 동전·나뭇가지·광석이 모두 앞 등급보다 많이 필요하다', () => {
    for (const slot of SLOTS) {
      const list = EQUIPMENT_RECIPES.filter((r) => r.slot === slot);
      for (let i = 1; i < list.length; i++) {
        expect(list[i].coins, `${slot} ${i}`).toBeGreaterThan(list[i - 1].coins);
        expect(list[i].branch, `${slot} ${i}`).toBeGreaterThan(list[i - 1].branch);
        expect(list[i].ore?.quantity ?? 0, `${slot} ${i}`).toBeGreaterThan(list[i - 1].ore?.quantity ?? 0);
      }
    }
  });
  it('재료는 모두 정의된 아이템이고 개수는 1~999', () => {
    for (const r of EQUIPMENT_RECIPES) {
      for (const c of recipeCosts(r)) {
        expect(isCollectibleId(c.itemId), c.itemId).toBe(true);
        expect(c.quantity).toBeGreaterThanOrEqual(1);
        expect(c.quantity).toBeLessThanOrEqual(999);
      }
    }
  });
  it('가진 수 / 필요 수, 하나라도 모자라면 못 만든다', () => {
    const r = nextRecipe('weapon', 1)!; // 구리 칼: 나뭇가지 12 + 구리 5 + 동전 15
    const bag = new Map<string, number>([
      ['branch', 12],
      ['copper_ore', 4],
      ['silver_coin', 99],
    ]);
    const have = (id: string) => bag.get(id) ?? 0;
    expect(checkRecipe(r, have).map((c) => [c.itemId, c.have, c.quantity, c.enough])).toEqual([
      ['branch', 12, 12, true],
      ['copper_ore', 4, 5, false],
      ['silver_coin', 99, 15, true],
    ]);
    expect(canAfford(r, have)).toBe(false);
    bag.set('copper_ore', 5);
    expect(canAfford(r, have)).toBe(true);
  });
});

describe('뚝딱 대사', () => {
  const base = { visits: 1, sinceLastTalkMs: null, hour: 13, playerName: '숲지기', progress: { inventory: [] }, gotRefill: false };
  it('처음 만나면 4줄 + 내 이름, 선물은 나뭇가지 5', () => {
    const lines = pickDialogue('ttukttak', { ...base, visits: 0 });
    expect(lines).toHaveLength(4);
    expect(lines[0]).toContain('흠!');
    expect(lines[1]).toContain('숲지기');
    expect(FIRST_GIFTS.ttukttak).toEqual({ items: [{ itemId: 'branch', quantity: 5 }], currency: 0 });
  });
  it('이야깃거리 4개 이상, 금 광석이 있으면 금빛 이야기', () => {
    expect(topicCount('ttukttak')).toBeGreaterThanOrEqual(4);
    const gold = pickDialogue('ttukttak', { ...base, progress: { inventory: [{ itemId: 'gold_ore', quantity: 1 }] } });
    expect(gold.join(' ')).toContain('…그 금빛. 좋은 칼이 되겠군.');
  });
});
