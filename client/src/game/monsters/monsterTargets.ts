import type { MonsterKind, MonsterStateName } from '@little-forest/shared';

/**
 * 모험의 숲 몬스터 (업데이트 8-3A). 서버가 보낸 값(monsterTargets)과 화면에 그려진 자리(monsterShown).
 * 매 프레임 쓰고 읽는 값이라 React 상태가 아니라 모듈 변수로 둔다 (주민의 villagerTargets 와 같은 방식).
 * 몬스터는 모두 모험의 숲('adventure') 공간에 있다.
 */
export interface MonsterTarget {
  kind: MonsterKind;
  x: number;
  z: number;
  rotY: number;
  hp: number;
  maxHp: number;
  state: MonsterStateName;
  /** 공격 몸짓 횟수 (바뀌면 몸짓 한 번) */
  seq: number;
}

export const monsterTargets = new Map<string, MonsterTarget>();
/** 화면에 그려진 위치 (미니맵 빨간 점) — Monsters 가 그릴 때 채운다 */
export const monsterShown = new Map<string, { x: number; z: number }>();

export function clearMonsters(): void {
  monsterTargets.clear();
  monsterShown.clear();
}

// 개발 모드에서만: 브라우저 콘솔·자동 확인용 (다른 __lf* 값과 같은 방식)
if (import.meta.env.DEV && typeof window !== 'undefined') {
  (window as unknown as { __lfMonsters?: object }).__lfMonsters = { targets: monsterTargets, shown: monsterShown };
}
