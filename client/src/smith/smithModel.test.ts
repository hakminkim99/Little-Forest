import { describe, expect, it } from 'vitest';
import { equipmentSummary, smithyCard } from './smithModel';

const bag = (items: Record<string, number>) => (id: string) => items[id] ?? 0;

describe('대장간 카드 (업데이트 8-3C)', () => {
  it('맨손이면 나무 칼 "만들기": 재료마다 가진 수 / 필요 수, 공격력 2 → 5', () => {
    const c = smithyCard('weapon', 0, bag({ branch: 4, silver_coin: 9 }));
    expect(c.name).toBe('맨손');
    expect(c.next).toMatchObject({ toTier: 1, name: '나무 칼', action: '만들기', consumes: null, canCraft: false });
    expect(c.next!.costs.map((x) => [x.name, x.have, x.quantity, x.enough])).toEqual([
      ['나뭇가지', 4, 10, false],
      ['은색 동전', 9, 5, true],
    ]);
    expect(c.next!.stats).toEqual([{ label: '공격력', from: 2, to: 5 }]);
  });

  it('구리 갑옷 → 철 갑옷 "업그레이드": 구리 갑옷이 재료로 사라지고, 최대 HP·방어력이 오른다', () => {
    const c = smithyCard('armor', 2, bag({ branch: 99, iron_ore: 99, silver_coin: 999 }));
    expect(c.statsText).toBe('최대 HP 140 · 방어력 2');
    expect(c.next).toMatchObject({ name: '철 갑옷', action: '업그레이드', consumes: '구리 갑옷', canCraft: true });
    expect(c.next!.stats).toEqual([
      { label: '최대 HP', from: 140, to: 170 },
      { label: '방어력', from: 2, to: 4 },
    ]);
  });

  it('최고 등급이면 다음 단계가 없다', () => {
    expect(smithyCard('weapon', 5, bag({})).next).toBeNull();
  });

  it('가방 장비 구역: 칼·갑옷 이름과 합친 능력치', () => {
    expect(equipmentSummary({ weapon: 3, armor: 1 })).toEqual({ weapon: '철 칼', armor: '나무 갑옷', attack: 14, maxHp: 120, defense: 1 });
    expect(equipmentSummary({ weapon: 0, armor: 0 })).toEqual({ weapon: '맨손', armor: '갑옷 없음', attack: 2, maxHp: 100, defense: 0 });
    // 업데이트 23-D: 강화 수치
    expect(equipmentSummary({ weapon: 5, armor: 0, weaponPlus: 7 })).toMatchObject({ weapon: '다이아몬드 칼 +7', attack: 42 });
    expect(equipmentSummary({ weapon: 5, armor: 0, weaponPlus: 10 })).toMatchObject({ weapon: '마검 별가름', attack: 54 });
  });
});
