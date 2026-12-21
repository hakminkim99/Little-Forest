import { describe, expect, it } from 'vitest';
import { enhanceCard } from './enhanceModel';

const bag = (items: Record<string, number>) => (id: string) => items[id] ?? 0;

describe('대장간 강화 구역 (업데이트 23-D)', () => {
  it('다이아 칼이 아니면 그리지 않는다', () => {
    expect(enhanceCard({ weapon: 4, armor: 0 }, bag({}))).toBeNull();
    expect(enhanceCard({ weapon: 0, armor: 5 }, bag({}))).toBeNull();
  });

  it('+0: 다음 공격력·비용·확률을 미리 보여 주고, 재료가 있으면 버튼을 켠다', () => {
    const c = enhanceCard({ weapon: 5, armor: 0, weaponPlus: 0 }, bag({ diamond: 1, silver_coin: 20 }))!;
    expect(c).toMatchObject({ plus: 0, name: '다이아몬드 칼', attack: 28 });
    expect(c.next).toMatchObject({ toPlus: 1, name: '다이아몬드 칼 +1', attack: 30, successPct: 90, canEnhance: true });
    expect(c.next!.warning).toContain('내려가지 않아요');
    expect(c.next!.costs.map((x) => [x.itemId, x.quantity])).toEqual([
      ['diamond', 1],
      ['silver_coin', 20],
    ]);
  });

  it('+6: 실패하면 내려간다고 알리고, 모자라면 버튼이 꺼진다', () => {
    const c = enhanceCard({ weapon: 5, armor: 0, weaponPlus: 6 }, bag({ diamond: 7, silver_coin: 79 }))!;
    expect(c.next).toMatchObject({ toPlus: 7, successPct: 70, warning: '실패하면 한 단계 내려가요', canEnhance: false });
    expect(c.next!.costs.find((x) => x.itemId === 'silver_coin')).toMatchObject({ have: 79, enough: false });
  });

  it('+9 → 마검 미리보기, +10 은 더 없음', () => {
    expect(enhanceCard({ weapon: 5, armor: 0, weaponPlus: 9 }, bag({}))!.next).toMatchObject({ name: '마검 별가름', attack: 54, successPct: 60 });
    const max = enhanceCard({ weapon: 5, armor: 0, weaponPlus: 10 }, bag({}))!;
    expect(max).toMatchObject({ name: '마검 별가름', attack: 54, next: null });
  });
});
