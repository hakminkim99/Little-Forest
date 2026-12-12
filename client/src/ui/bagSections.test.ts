import { describe, expect, it } from 'vitest';
import { splitBagSections } from './bagSections';

describe('가방 구역 (업데이트 3-C)', () => {
  it('광석은 광석 구역으로, 나머지는 순서 그대로 위 구역에', () => {
    const inv = [
      { itemId: 'apple', quantity: 2 },
      { itemId: 'copper_ore', quantity: 3 },
      { itemId: 'branch', quantity: 10 },
      { itemId: 'diamond', quantity: 1 },
      { itemId: 'stone', quantity: 4 },
    ];
    const { items, ores } = splitBagSections(inv);
    expect(items.map((i) => i.itemId)).toEqual(['apple', 'branch']);
    expect(ores.map((i) => i.itemId)).toEqual(['copper_ore', 'diamond', 'stone']);
  });

  it('광석이 없으면 광석 구역은 비어 있다 (그리지 않음)', () => {
    expect(splitBagSections([{ itemId: 'apple', quantity: 1 }]).ores).toEqual([]);
  });
});
