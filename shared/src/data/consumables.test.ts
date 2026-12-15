import { describe, expect, it } from 'vitest';
import { getCollectible } from './items';
import { CONSUMABLES, CONSUMABLE_IDS, EAT_COOLDOWN_MS, applyConsumable, eatBlockedReason, eatMessage, isConsumableId } from './consumables';

const full = { hp: 100, maxHp: 100, mp: 40, maxMp: 40 };

describe('업데이트 8-4: 복숭아·레몬', () => {
  it('복숭아 HP 40 · 레몬 MP 25, 쿨다운 1초', () => {
    expect(CONSUMABLES).toEqual({ peach: { hp: 40 }, lemon: { mp: 25 } });
    expect(EAT_COOLDOWN_MS).toBe(1000);
    for (const id of CONSUMABLE_IDS) expect(getCollectible(id)?.category, id).toBe('fruit');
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
