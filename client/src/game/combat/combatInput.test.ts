import { describe, expect, it } from 'vitest';
import { combatKey, pointerRole } from './combatInput';

describe('전투 키 (업데이트 8-3B)', () => {
  const forest = { inAdventure: true, repeat: false };
  it('모험의 숲에서 J = 공격, Shift = 회오리 베기', () => {
    expect(combatKey('KeyJ', forest)).toBe('attack');
    expect(combatKey('ShiftLeft', forest)).toBe('whirl');
    expect(combatKey('ShiftRight', forest)).toBe('whirl');
    expect(combatKey('KeyE', forest)).toBeNull();
    expect(combatKey('Digit1', forest)).toBeNull();
  });
  it('마을·집·광산에서는 아무 일도 없다', () => {
    expect(combatKey('KeyJ', { inAdventure: false, repeat: false })).toBeNull();
    expect(combatKey('ShiftLeft', { inAdventure: false, repeat: false })).toBeNull();
  });
  it('꾹 누름(repeat)으로 연속 공격되지 않고, Ctrl·Alt·Meta 조합은 가로채지 않는다', () => {
    expect(combatKey('KeyJ', { ...forest, repeat: true })).toBeNull();
    expect(combatKey('ShiftLeft', { ...forest, repeat: true })).toBeNull();
    expect(combatKey('KeyJ', { ...forest, ctrl: true })).toBeNull();
    expect(combatKey('ShiftLeft', { ...forest, alt: true })).toBeNull();
    expect(combatKey('KeyJ', { ...forest, meta: true })).toBeNull();
  });
});

describe('마우스 버튼 나누기 (업데이트 8-3B)', () => {
  it('마우스: 오른쪽 버튼만 카메라 (어디서나), 왼쪽은 카메라를 돌리지 않는다', () => {
    for (const inAdventure of [true, false]) {
      expect(pointerRole({ pointerType: 'mouse', button: 2, inAdventure })).toBe('camera');
      expect(pointerRole({ pointerType: 'mouse', button: 0, inAdventure })).not.toBe('camera');
      expect(pointerRole({ pointerType: 'mouse', button: 1, inAdventure })).toBe('none');
    }
  });
  it('마우스 왼쪽: 모험의 숲에서만 공격, 밖에서는 아무 일도 없다', () => {
    expect(pointerRole({ pointerType: 'mouse', button: 0, inAdventure: true })).toBe('attack');
    expect(pointerRole({ pointerType: 'mouse', button: 0, inAdventure: false })).toBe('none');
  });
  it('터치·펜은 지금처럼 손가락 드래그로 카메라 (숲에서도)', () => {
    for (const pointerType of ['touch', 'pen']) {
      for (const inAdventure of [true, false]) expect(pointerRole({ pointerType, button: 0, inAdventure })).toBe('camera');
    }
  });
});
