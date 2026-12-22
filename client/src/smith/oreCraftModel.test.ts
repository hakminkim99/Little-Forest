import { describe, expect, it } from 'vitest';
import { oreCraftCards, ownedToolLines } from './oreCraftModel';

const bag = (items: Record<string, number>) => (id: string) => items[id] ?? 0;

describe('대장간 도구 탭 (업데이트 25-B)', () => {
  it('도구 3개 + 장식물 2개 카드, 재료 가진 수와 모자람', () => {
    const cards = oreCraftCards({ weapon: 0, armor: 0 }, bag({ iron_ore: 6, copper_ore: 6, silver_coin: 19 }));
    expect(cards.map((c) => c.def.id)).toEqual(['iron_pickaxe', 'sturdy_rod', 'copper_watering_can', 'copper_lantern', 'iron_weathervane']);
    const rod = cards[1];
    expect(rod.costs.map((c) => [c.emoji, c.have, c.quantity, c.enough])).toEqual([
      ['⚙️', 6, 6, true],
      ['🟠', 6, 6, true],
      ['🪙', 19, 20, false],
    ]);
    expect(rod.canMake).toBe(false);
    expect(cards[3].canMake).toBe(true); // 구리 등불: 구리 4 · 🪙 3
  });

  it('가진 도구는 "가지고 있어요"(만들 수 없음), 장식물은 몇 개든 또 만들 수 있다', () => {
    const rich = bag({ copper_ore: 99, iron_ore: 99, branch: 99, silver_coin: 999 });
    const cards = oreCraftCards({ weapon: 0, armor: 0, tools: ['iron_pickaxe'] }, rich, (id) => (id === 'copper_lantern' ? 3 : 0));
    expect(cards.find((c) => c.def.id === 'iron_pickaxe')).toMatchObject({ owned: true, canMake: false });
    expect(cards.find((c) => c.def.id === 'sturdy_rod')).toMatchObject({ owned: false, canMake: true });
    expect(cards.find((c) => c.def.id === 'copper_lantern')).toMatchObject({ owned: false, canMake: true, decorationCount: 3 });
  });

  it('가방 장비 구역: 가진 도구만 순서대로', () => {
    expect(ownedToolLines({ weapon: 0, armor: 0 })).toEqual([]);
    expect(ownedToolLines({ weapon: 0, armor: 0, tools: ['sturdy_rod', 'iron_pickaxe'] }).map((l) => l.name)).toEqual(['철 곡괭이', '튼튼한 낚싯대']);
  });
});
