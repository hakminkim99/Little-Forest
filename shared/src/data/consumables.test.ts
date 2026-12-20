import { describe, expect, it } from 'vitest';
import { getCollectible } from './items';
import { CONSUMABLES, CONSUMABLE_IDS, EAT_COOLDOWN_MS, applyConsumable, eatBlockedReason, eatMessage, isConsumableId } from './consumables';

const full = { hp: 100, maxHp: 100, mp: 40, maxMp: 40 };

describe('업데이트 8-4: 복숭아·레몬', () => {
  it('복숭아 HP 40 · 레몬 MP 25, 쿨다운 1초', () => {
    expect(CONSUMABLES).toMatchObject({ peach: { hp: 40 }, lemon: { mp: 25 } });
    expect(EAT_COOLDOWN_MS).toBe(1000);
    for (const id of ['peach', 'lemon'] as const) expect(getCollectible(id)?.category, id).toBe('fruit');
    expect(isConsumableId('peach')).toBe(true);
    expect(isConsumableId('apple')).toBe(false);
    expect(isConsumableId('hasOwnProperty')).toBe(false);
  });

  it('최대치까지만 찬다', () => {
    expect(applyConsumable('peach', { ...full, hp: 30 })).toEqual({ hp: 70, mp: 40 });
    expect(applyConsumable('peach', { ...full, hp: 90 })).toEqual({ hp: 100, mp: 40 });
    expect(applyConsumable('lemon', { ...full, mp: 0 })).toEqual({ hp: 100, mp: 25 });
    expect(applyConsumable('lemon', { ...full, mp: 30 })).toEqual({ hp: 100, mp: 40 });
  });

  it('이미 가득이면 먹지 않는다 (먹는 쪽만 본다)', () => {
    expect(eatBlockedReason('peach', full)).toBe('HP 가 가득 차 있어요!');
    expect(eatBlockedReason('lemon', full)).toBe('MP 가 가득 차 있어요!');
    expect(eatBlockedReason('peach', { ...full, hp: 99 })).toBeNull();
    expect(eatBlockedReason('lemon', { ...full, hp: 10 })).toBe('MP 가 가득 차 있어요!');
  });

  it('안내 문구', () => {
    expect(eatMessage('peach', 40, 0)).toContain('HP +40');
    expect(eatMessage('lemon', 0, 10)).toContain('MP +10');
  });
});

describe('업데이트 10: 요리 먹기', () => {
  it('요리 14종(업데이트 20-B·22-B 의 새 요리 3종씩 포함)은 모두 먹을 수 있고 과일보다 많이 찬다', () => {
    const dishes = CONSUMABLE_IDS.filter((id) => getCollectible(id)?.category === 'dish');
    expect(dishes).toHaveLength(14);
    // 과일 2 + 요리 14 + 실용품(물약 2·주먹밥) 3
    expect(CONSUMABLE_IDS).toHaveLength(19);
    for (const id of dishes) {
      const d: { hp?: number; mp?: number } = CONSUMABLES[id];
      expect((d.hp ?? 0) > 40 || (d.mp ?? 0) > 25, id).toBe(true);
    }
  });

  it('HP·MP 를 둘 다 채우는 요리는 둘 다 가득일 때만 막는다', () => {
    expect(eatBlockedReason('fruit_punch', full)).toBe('HP 와 MP 가 모두 가득 차 있어요!');
    expect(eatBlockedReason('fruit_punch', { ...full, mp: 10 })).toBeNull();
    expect(eatBlockedReason('fruit_punch', { ...full, hp: 10 })).toBeNull();
    expect(applyConsumable('forest_bento', { hp: 10, maxHp: 250, mp: 0, maxMp: 40 })).toEqual({ hp: 160, mp: 20 });
  });

  it('요리 안내 문구에 이름과 회복량', () => {
    const m = eatMessage('fruit_punch', 60, 30);
    expect(m).toContain('과일 화채');
    expect(m).toContain('HP +60');
    expect(m).toContain('MP +30');
    expect(eatMessage('lemonade', 0, 40)).not.toContain('HP');
  });
});
