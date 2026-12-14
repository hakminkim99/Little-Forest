/**
 * 업데이트 8-3B: 전투 입력 판정 (테스트할 수 있는 작은 함수들).
 * - 키: J = 기본 공격, Shift(왼쪽·오른쪽) = 회오리 베기. 모험의 숲 안에서만, 누르는 순간 한 번만(repeat 무시),
 *   Ctrl·Alt·Meta 와 함께 누른 조합은 게임이 가로채지 않는다 (브라우저·운영체제 단축키).
 * - 마우스: 오른쪽 버튼 드래그 = 카메라 (어디서나). 왼쪽 버튼 = 모험의 숲 안에서만 공격 한 번.
 *   터치·펜은 지금처럼 한 손가락 드래그로 카메라를 돌린다 (휴대폰 공격은 화면 ⚔️ 버튼).
 */
import type { CombatMove } from '@little-forest/shared';

export interface CombatKeyInfo {
  inAdventure: boolean;
  repeat: boolean;
  ctrl?: boolean;
  alt?: boolean;
  meta?: boolean;
}

/** 이 키가 전투 동작이면 그 동작, 아니면 null (게임 다른 처리로 넘긴다) */
export function combatKey(code: string, info: CombatKeyInfo): CombatMove | null {
  if (!info.inAdventure || info.repeat || info.ctrl || info.alt || info.meta) return null;
  if (code === 'KeyJ') return 'attack';
  if (code === 'ShiftLeft' || code === 'ShiftRight') return 'whirl';
  return null;
}

export type PointerRole = 'camera' | 'attack' | 'none';

export interface PointerInfo {
  /** PointerEvent.pointerType ('mouse' | 'touch' | 'pen') */
  pointerType: string;
  /** PointerEvent.button (0 = 왼쪽, 1 = 가운데, 2 = 오른쪽) */
  button: number;
  inAdventure: boolean;
}

/** 캔버스를 누른 포인터가 할 일 */
export function pointerRole({ pointerType, button, inAdventure }: PointerInfo): PointerRole {
  if (pointerType !== 'mouse') return 'camera';
  if (button === 2) return 'camera';
  if (button === 0) return inAdventure ? 'attack' : 'none';
  return 'none';
}
