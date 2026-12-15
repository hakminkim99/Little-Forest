import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import { buildQualityLevels, isLowLevel, loadSavedQuality, saveQuality, useQualityStore } from './qualityLevels';

/**
 * 느린 기기에서 화질을 자동으로 낮춰 프레임을 지킨다 (단계표는 qualityLevels.ts).
 * - 평균 프레임 시간이 24ms(약 40fps)보다 길게 3초 이어지면 한 단계 낮춤 (해상도 → 그림자 순서)
 * - 12ms(약 80fps)보다 짧게 10초 이어지면 한 단계 올림
 * - 탭이 가려져 있거나 한 프레임이 0.25초 넘게 멈춘 경우(창 전환 등)는 세지 않는다
 * - 업데이트 11: 머문 단계를 브라우저에 저장해 다음 접속은 그 단계에서 시작한다.
 *   그림자까지 낮춘 기기는 다음 접속부터 안티에일리어싱을 끄고, 가장 좋은 단계에서 30초 넘게 여유로우면 다시 켠다.
 */
const SLOW_MS = 24;
const FAST_MS = 12;
/** 가장 좋은 단계에서 이만큼 여유로우면 다음 접속에 안티에일리어싱을 다시 켠다 */
const AA_BACK_AFTER_S = 30;

export function AdaptiveQuality({ antialias }: { antialias: boolean }) {
  const setDpr = useThree((s) => s.setDpr);
  const setShadow = useQualityStore((s) => s.setShadow);
  const setFx = useQualityStore((s) => s.setFx);
  const levels = useMemo(() => buildQualityLevels(window.devicePixelRatio || 1), []);
  const st = useRef({
    level: Math.min(loadSavedQuality().level, levels.length - 1),
    avg: 16,
    slowFor: 0,
    fastFor: 0,
    bestFor: 0,
    antialias,
  });

  const apply = (level: number) => {
    const s = st.current;
    s.level = level;
    setDpr(levels[level].dpr);
    setShadow(levels[level].shadow);
    setFx(levels[level].fx);
    if (isLowLevel(levels, level)) s.antialias = false;
    saveQuality({ level, antialias: s.antialias });
  };

  // 처음: 지난번에 저장한 단계로 시작
  useEffect(() => {
    apply(st.current.level);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useFrame((_, dt) => {
    // 개발 모드 전용: window.__lfPinQuality = 단계 번호 를 넣으면 그 단계로 고정 (화면 비교·스크린샷용)
    if (import.meta.env.DEV) {
      const pin = (window as unknown as { __lfPinQuality?: number }).__lfPinQuality;
      if (typeof pin === 'number') {
        if (pin !== st.current.level && pin >= 0 && pin < levels.length) apply(pin);
        return;
      }
    }
    if (document.visibilityState !== 'visible' || dt > 0.25) return;
    const s = st.current;
    s.avg += (dt * 1000 - s.avg) * 0.05;
    s.slowFor = s.avg > SLOW_MS ? s.slowFor + dt : 0;
    s.fastFor = s.avg < FAST_MS ? s.fastFor + dt : 0;
    if (s.slowFor > 3 && s.level < levels.length - 1) {
      s.slowFor = 0;
      apply(s.level + 1);
    } else if (s.fastFor > 10 && s.level > 0) {
      s.fastFor = 0;
      apply(s.level - 1);
    }
    // 가장 좋은 단계에서 계속 여유로우면 안티에일리어싱을 다음 접속에 다시 켠다
    s.bestFor = s.level === 0 && s.avg < SLOW_MS ? s.bestFor + dt : 0;
    if (!s.antialias && s.bestFor > AA_BACK_AFTER_S) {
      s.antialias = true;
      saveQuality({ level: 0, antialias: true });
    }
    if (import.meta.env.DEV) {
      const l = levels[s.level];
      (window as unknown as { __lfQuality?: object }).__lfQuality = { level: s.level, dpr: l.dpr, shadow: l.shadow, fx: l.fx, antialias, avgMs: +s.avg.toFixed(1) };
    }
  });
  return null;
}
