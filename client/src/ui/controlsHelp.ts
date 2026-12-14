/**
 * 화면 아래 조작 안내(WASD·드래그·E·Q …)를 접어 둘지. 내 브라우저에만 저장한다 (DB 에는 저장하지 않음).
 * 처음 온 사람은 펼쳐진 채로 보고, 한 번 접으면 다음에 들어와도 접혀 있다.
 */
export const CONTROLS_HELP_STORAGE_KEY = 'lf.controlsHelpOpen';

export function loadControlsHelpOpen(): boolean {
  try {
    return globalThis.localStorage?.getItem(CONTROLS_HELP_STORAGE_KEY) !== '0';
  } catch {
    return true;
  }
}

export function saveControlsHelpOpen(open: boolean): void {
  try {
    globalThis.localStorage?.setItem(CONTROLS_HELP_STORAGE_KEY, open ? '1' : '0');
  } catch {
    // 저장이 막힌 브라우저 — 이번 접속에서만 적용
  }
}
