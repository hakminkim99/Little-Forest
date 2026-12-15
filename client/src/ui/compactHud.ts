import { useSyncExternalStore } from 'react';
import { useTouchControls } from './VirtualJoystick';

/** 휴대폰 크기 화면: 세로로 좁거나(600px 이하) 가로로 눕혀 낮은(560px 이하) 화면 */
export const PHONE_QUERY = '(max-width: 600px), (max-height: 560px)';

function subscribePhone(onChange: () => void): () => void {
  const mq = window.matchMedia(PHONE_QUERY);
  mq.addEventListener('change', onChange);
  return () => mq.removeEventListener('change', onChange);
}

/**
 * 업데이트 13: 휴대폰 간단 화면.
 * 손가락으로 조작하는 휴대폰 크기 화면이면 true → HUD 에 .compact 를 붙이고(global.css),
 * 친구 목록·채팅창은 처음에 접어 둔다. 태블릿·컴퓨터 화면은 그대로.
 */
export function useCompactHud(): boolean {
  const touch = useTouchControls();
  const phone = useSyncExternalStore(
    subscribePhone,
    () => window.matchMedia(PHONE_QUERY).matches,
    () => false,
  );
  return touch && phone;
}
