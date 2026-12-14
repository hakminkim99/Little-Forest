import type { InputSource, MoveInput } from './InputSource';

/**
 * 키보드 입력. e.code(물리 키 위치)를 쓰므로 한글 입력 상태에서도 WASD 가 동작한다.
 * 채팅 입력창 등에 글자를 칠 때는 무시한다.
 */
const pressed = new Set<string>();
const keyListeners = new Set<(code: string) => void>();
let attachCount = 0;

const MOVE_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

/**
 * 키 가로채기 (개인 집 꾸미기 4-4단계): 켜져 있으면 키를 먼저 받아, 처리했다고 하면(true)
 * 캐릭터 이동·다른 단축키로 보내지 않는다. 글자 입력 중에는 부르지 않는다.
 */
export type KeyCapture = (code: string, info: { shift: boolean; repeat: boolean }) => boolean;
let capture: KeyCapture | null = null;

/** 가로채기 켜기 (null = 끄기). 켤 때 눌려 있던 방향키는 놓은 것으로 → 캐릭터가 계속 걷지 않게 */
export function setKeyCapture(fn: KeyCapture | null): void {
  capture = fn;
  if (fn) for (const code of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']) pressed.delete(code);
}

function isTyping(target: EventTarget | null): boolean {
  if (typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) return false;
  return target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable;
}

type KeyDown = Pick<KeyboardEvent, 'code' | 'repeat' | 'shiftKey' | 'target' | 'preventDefault'> &
  Partial<Pick<KeyboardEvent, 'ctrlKey' | 'altKey' | 'metaKey'>>;

/**
 * 업데이트 8-3B: 전투 키 처리 (모험의 숲의 J·Shift). 처리했다고 하면(true) 브라우저 기본 동작을 막고
 * 다른 단축키로 보내지 않는다. 글자 입력 중(채팅 등)에는 부르지 않는다.
 */
export type CombatKeyHandler = (code: string, info: { repeat: boolean; ctrl: boolean; alt: boolean; meta: boolean }) => boolean;
let combatHandler: CombatKeyHandler | null = null;

export function setCombatKeyHandler(fn: CombatKeyHandler | null): void {
  combatHandler = fn;
}

/** keydown 처리 (테스트에서도 직접 부른다) */
export function handleKeyDown(e: KeyDown) {
  if (isTyping(e.target)) return;
  if (capture && capture(e.code, { shift: e.shiftKey, repeat: e.repeat })) {
    e.preventDefault();
    return;
  }
  if (combatHandler && combatHandler(e.code, { repeat: e.repeat, ctrl: !!e.ctrlKey, alt: !!e.altKey, meta: !!e.metaKey })) {
    e.preventDefault();
    pressed.add(e.code);
    return;
  }
  // 방향키로 페이지가 스크롤되지 않게, Space 가 마지막에 누른 버튼을 다시 누르지 않게
  if (MOVE_KEYS.has(e.code) || e.code === 'Space') e.preventDefault();
  if (!e.repeat) keyListeners.forEach((fn) => fn(e.code));
  pressed.add(e.code);
}

const onKeyDown = (e: KeyboardEvent) => handleKeyDown(e);

/** keyup 처리 (테스트에서도 직접 부른다) */
export function handleKeyUp(e: Pick<KeyboardEvent, 'code'>) {
  pressed.delete(e.code);
}
const onKeyUp = (e: KeyboardEvent) => handleKeyUp(e);

function clearAll() {
  pressed.clear();
}

/** 키보드 감지 시작. 돌려받은 함수를 호출하면 해제된다 (여러 곳에서 불러도 안전). */
export function attachKeyboard(): () => void {
  if (attachCount++ === 0) {
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', clearAll);
  }
  return () => {
    if (--attachCount === 0) {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', clearAll);
      clearAll();
    }
  };
}

/** 특정 키를 "눌렀을 때" 한 번 실행 (예: C = 충돌 영역 보기). 해제 함수를 돌려준다. */
export function onKeyPress(handler: (code: string) => void): () => void {
  keyListeners.add(handler);
  return () => keyListeners.delete(handler);
}

export const keyboardInput: InputSource = {
  getMove(): MoveInput {
    const has = (...codes: string[]) => codes.some((c) => pressed.has(c));
    let x = 0;
    let forward = 0;
    if (has('KeyW', 'ArrowUp')) forward += 1;
    if (has('KeyS', 'ArrowDown')) forward -= 1;
    if (has('KeyD', 'ArrowRight')) x += 1;
    if (has('KeyA', 'ArrowLeft')) x -= 1;
    const len = Math.hypot(x, forward);
    return len > 1 ? { x: x / len, forward: forward / len } : { x, forward };
  },
};
