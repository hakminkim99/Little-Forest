import { useEffect, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent } from 'react';
import { PressOnce, touchInput } from '../input/touchInput';
import { useUiStore } from '../store/uiStore';
import { useActivityStore } from '../activity/activityStore';
import { useQuestStore } from '../quest/questStore';
import { pressJumpButton, useJumpAllowed } from '../game/player/jumpControls';

/**
 * 모바일 조작 (업데이트 4단계): 왼쪽 아래 가상 조이스틱 + 오른쪽 아래 점프 버튼.
 * 3D 캔버스 바깥의 HTML 층에 있으므로, 여기를 누른 손가락은 카메라를 돌리지 않는다.
 * 캔버스(빈 화면)를 누른 다른 손가락은 그대로 카메라를 돌린다 → 이동하면서 카메라 회전 가능.
 */

const COARSE_QUERY = '(pointer: coarse)';

function subscribeCoarse(onChange: () => void) {
  const mq = window.matchMedia(COARSE_QUERY);
  mq.addEventListener('change', onChange);
  return () => mq.removeEventListener('change', onChange);
}

/**
 * 손가락이 주된 입력 장치인 기기인가 (휴대폰·태블릿).
 * 화면 너비가 아니라 입력 장치로 판단한다: 작은 창의 데스크톱은 false, 큰 태블릿은 true.
 */
export function useTouchControls(): boolean {
  return useSyncExternalStore(
    subscribeCoarse,
    () => window.matchMedia(COARSE_QUERY).matches,
    () => false,
  );
}

/** 글자 입력창에 포커스가 있는가 (채팅 중에는 화면 키보드가 올라오므로 조작 버튼을 숨긴다) */
function useTyping(): boolean {
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    const check = () => {
      const el = document.activeElement;
      setTyping(el instanceof HTMLElement && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable));
    };
    // 포커스가 빠진 직후에는 activeElement 가 아직 바뀌지 않았으므로 한 박자 뒤에 확인
    const later = () => setTimeout(check, 0);
    check();
    document.addEventListener('focusin', check);
    document.addEventListener('focusout', later);
    return () => {
      document.removeEventListener('focusin', check);
      document.removeEventListener('focusout', later);
    };
  }, []);
  return typing;
}

/** 모바일 조작 묶음. 터치 기기가 아니거나 창·대화(주민 부탁 창 포함)·채팅 입력 중이면 그리지 않는다 (조이스틱 입력도 0) */
export function MobileControls() {
  const touch = useTouchControls();
  const typing = useTyping();
  const panelOpen = useUiStore((s) => s.menuOpen || s.bagOpen || s.questJournalOpen || s.minimapOpen || s.adminOpen);
  const talking = useActivityStore((s) => Boolean(s.dialogue));
  // Stage 5-6: 부탁 창이 열려 있는 동안은 이동·점프가 잠겨 있으므로, 일반 대화처럼 조작 버튼도 숨긴다 (창과 겹쳐 보이지 않게)
  const questOpen = useQuestStore((s) => s.panel !== null);
  const visible = touch && !typing && !panelOpen && !talking && !questOpen;

  useEffect(() => {
    if (!visible) touchInput.reset();
  }, [visible]);
  // 앱 전환·화면 끄기 등으로 손가락 신호를 못 받아도 입력이 남지 않게
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') touchInput.reset();
    };
    const stop = () => touchInput.reset();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', stop);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', stop);
      touchInput.reset();
    };
  }, []);

  if (!visible) return null;
  return (
    <div className="mobile-controls">
      <VirtualJoystick />
      <JumpButton />
    </div>
  );
}

/** 포인터 캡처 (이미 끝난 손가락이면 브라우저가 예외를 던지므로 조용히 넘어간다 — 그때는 up/cancel 로 정리됨) */
function capture(el: Element, pointerId: number) {
  try {
    el.setPointerCapture(pointerId);
  } catch {
    /* 무시 */
  }
}

/** 공통: 터치 기본 동작(스크롤·확대·길게 눌러 메뉴·글자 선택) 막기 */
const stopDefault = (e: { preventDefault(): void }) => e.preventDefault();

export function VirtualJoystick() {
  const base = useRef<HTMLDivElement>(null);
  const knob = useRef<HTMLDivElement>(null);

  const draw = () => {
    const k = knob.current;
    const b = base.current;
    if (!k || !b) return;
    const { x, y } = touchInput.knob;
    k.style.transform = `translate(calc(-50% + ${x}px), calc(-50% + ${y}px))`;
    b.classList.toggle('active', touchInput.activePointer !== null);
  };

  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const b = base.current;
    if (!b) return;
    const r = b.getBoundingClientRect();
    if (!touchInput.press(e.pointerId, e.clientX, e.clientY, r.left + r.width / 2, r.top + r.height / 2)) return;
    // 손가락이 조이스틱 밖·화면 밖으로 나가도 이 손가락의 움직임과 떼기를 계속 받는다
    capture(b, e.pointerId);
    draw();
  };
  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (touchInput.move(e.pointerId, e.clientX, e.clientY)) draw();
  };
  const onEnd = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (touchInput.release(e.pointerId)) draw();
  };

  // 밖에서 멈췄을 때(창 숨김 등) 손잡이도 가운데로
  useEffect(() => {
    const off = touchInput.onReset(draw);
    return () => {
      off();
      touchInput.reset();
    };
  }, []);

  return (
    <div
      ref={base}
      className="joystick"
      role="presentation"
      aria-hidden
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onEnd}
      onPointerCancel={onEnd}
      onLostPointerCapture={onEnd}
      onContextMenu={stopDefault}
    >
      <div className="joystick-ring" />
      <div ref={knob} className="joystick-knob">
        <span aria-hidden>🐾</span>
      </div>
    </div>
  );
}

export function JumpButton() {
  const allowed = useJumpAllowed();
  const press = useRef(new PressOnce());
  const [down, setDown] = useState(false);

  const onDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    // 포커스·클릭·길게 누르기 기본 동작을 막아 다른 버튼이 눌리거나 확대되지 않게
    e.preventDefault();
    if (!press.current.down(e.pointerId)) return;
    capture(e.currentTarget, e.pointerId);
    setDown(true);
    if (allowed) pressJumpButton(); // 키보드 Space 와 같은 점프 요청 (꾹 눌러도 한 번)
  };
  const onEnd = (e: ReactPointerEvent<HTMLButtonElement>) => {
    press.current.up(e.pointerId);
    if (!press.current.pressed) setDown(false);
  };

  return (
    <button
      type="button"
      tabIndex={-1}
      className={`jump-button${down ? ' pressed' : ''}${allowed ? '' : ' disabled'}`}
      aria-label="점프"
      aria-disabled={!allowed}
      onPointerDown={onDown}
      onPointerUp={onEnd}
      onPointerCancel={onEnd}
      onLostPointerCapture={onEnd}
      onContextMenu={stopDefault}
    >
      <svg viewBox="0 0 48 48" aria-hidden>
        {/* 위로 뛰는 화살표 + 바닥 선 */}
        <path d="M24 9 L35 21 H28.5 V31 H19.5 V21 H13 Z" fill="currentColor" strokeLinejoin="round" />
        <path d="M13 38 H35" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" fill="none" opacity="0.55" />
      </svg>
    </button>
  );
}
