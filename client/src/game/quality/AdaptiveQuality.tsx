import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useRef } from 'react';
import { saveQuality, useQualityStore, type QualityLevel } from './qualityLevels';
import { QualityController } from './qualityController';
import { useQualityModeStore } from './qualityModeStore';
import { useSpaceTransition } from '../space/spaceTransition';

/**
 * 느린 기기에서 화질을 자동으로 낮춰 프레임을 지킨다 (단계표는 qualityLevels.ts, 판단은 qualityController.ts).
 * - 탭이 가려져 있거나 한 프레임이 0.25초 넘게 멈춘 경우(창 전환 등)는 세지 않는다
 * - 업데이트 11: 머문 단계를 브라우저에 저장한다 (다음 접속은 업데이트 25-D 부터 한 단계 위에서 시작)
 * - 업데이트 25-D: 공간 이동(문·포탈) 중과 끝난 뒤 3초, 탭으로 돌아온 뒤 2초는 세지 않는다.
 *   화질 설정(자동/선명하게/부드럽게)을 바꾸면 바로 적용한다.
 * 측정값은 React 상태에 넣지 않는다 (컨트롤러 객체 안에서만 바뀐다).
 */
const TRANSITION_HOLD_S = 3;
const VISIBLE_HOLD_S = 2;

const nowS = () => performance.now() / 1000;

export function AdaptiveQuality({ levels, startLevel, antialias }: { levels: readonly QualityLevel[]; startLevel: number; antialias: boolean }) {
  const setDpr = useThree((s) => s.setDpr);
  const setShadow = useQualityStore((s) => s.setShadow);
  const setFx = useQualityStore((s) => s.setFx);
  const ctrl = useRef<QualityController | null>(null);
  ctrl.current ??= new QualityController({ levels, startLevel, mode: useQualityModeStore.getState().mode, antialias, now: nowS() });

  const save = () => {
    const c = ctrl.current!;
    saveQuality({ level: c.level, antialias: c.antialiasNext, at: Date.now() });
  };
  const apply = (level: number) => {
    setDpr(levels[level].dpr);
    setShadow(levels[level].shadow);
    setFx(levels[level].fx);
    save();
  };

  useEffect(() => {
    // 처음: 시작 단계 적용
    apply(ctrl.current!.level);
    // 화질 설정이 바뀌면 바로
    const offMode = useQualityModeStore.subscribe((s, prev) => {
      if (s.mode !== prev.mode) apply(ctrl.current!.setMode(s.mode, nowS()));
    });
    // 문·포탈로 공간을 옮기는 동안과 끝난 뒤 잠깐은 끊겨도 세지 않는다
    const offMove = useSpaceTransition.subscribe((s) => {
      if (s.phase !== 'idle') ctrl.current!.hold(nowS(), TRANSITION_HOLD_S);
    });
    const onVisible = () => {
      if (document.visibilityState === 'visible') ctrl.current!.hold(nowS(), VISIBLE_HOLD_S);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      offMode();
      offMove();
      document.removeEventListener('visibilitychange', onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useFrame((_, dt) => {
    const c = ctrl.current!;
    // 개발 모드 전용: window.__lfPinQuality = 단계 번호 를 넣으면 그 단계로 고정 (화면 비교·스크린샷용)
    if (import.meta.env.DEV) {
      const pin = (window as unknown as { __lfPinQuality?: number }).__lfPinQuality;
      if (typeof pin === 'number') {
        if (pin !== c.level && pin >= 0 && pin < levels.length) {
          c.level = pin;
          apply(pin);
        }
        return;
      }
    }
    if (document.visibilityState !== 'visible' || dt > 0.25) return;
    const r = c.tick(dt, nowS());
    if (r.level !== undefined) apply(r.level);
    else if (r.aaBack) save();
    if (import.meta.env.DEV) {
      const l = levels[c.level];
      (window as unknown as { __lfQuality?: object }).__lfQuality = {
        level: c.level, dpr: l.dpr, shadow: l.shadow, fx: l.fx, mode: c.mode, antialias, antialiasNext: c.antialiasNext,
        avgMs: +c.avg.toFixed(1), refreshMs: +c.refreshMs.toFixed(1), fastMs: +c.fastMs().toFixed(1),
      };
    }
  });
  return null;
}
