import type { InputSource, MoveInput } from './InputSource';

/**
 * 키보드 입력. e.code(물리 키 위치)를 쓰므로 한글 입력 상태에서도 WASD 가 동작한다.
 * 채팅 입력창 등에 글자를 칠 때는 무시한다.
 */
const pressed = new Set<string>();
const keyListeners = new Set<(code: string) => void>();
let attachCount = 0;

const MOVE_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable;
}

function onKeyDown(e: KeyboardEvent) {
  if (isTyping(e.target)) return;
  // 방향키로 페이지가 스크롤되지 않게, Space 가 마지막에 누른 버튼을 다시 누르지 않게
  if (MOVE_KEYS.has(e.code) || e.code === 'Space') e.preventDefault();
  if (!e.repeat) keyListeners.forEach((fn) => fn(e.code));
  pressed.add(e.code);
}

function onKeyUp(e: KeyboardEvent) {
  pressed.delete(e.code);
}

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
