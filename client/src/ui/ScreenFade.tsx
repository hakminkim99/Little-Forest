import { FADE_IN_MS, FADE_OUT_MS, useSpaceTransition } from '../game/space/spaceTransition';

/**
 * 집 입장·퇴장 때 3D 화면을 덮는 페이드 막 (HUD 는 위에 그대로 보인다).
 * 어두워지는 동안·서버 응답을 기다리는 동안은 화면을 덮고 클릭(카메라 돌리기)도 막는다.
 */
export function ScreenFade() {
  const phase = useSpaceTransition((s) => s.phase);
  const dark = phase === 'out' || phase === 'waiting';
  return (
    <div
      className={dark ? 'screen-fade dark' : 'screen-fade'}
      style={{ transitionDuration: `${dark ? FADE_OUT_MS : FADE_IN_MS}ms` }}
      aria-hidden="true"
    />
  );
}
