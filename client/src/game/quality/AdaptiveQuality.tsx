import { useFrame, useThree } from '@react-three/fiber';
import { useRef } from 'react';

/**
 * 느린 기기에서 화면 해상도(픽셀 비율)를 자동으로 낮춰 프레임을 지킨다.
 * - 평균 프레임 시간이 24ms(약 40fps)보다 길게 3초 이어지면 한 단계 낮춤
 * - 12ms(약 80fps)보다 짧게 10초 이어지면 한 단계 올림 (기기 최대값까지)
 * - 탭이 가려져 있거나 한 프레임이 0.25초 넘게 멈춘 경우(창 전환 등)는 세지 않는다
 */
const STEPS = [2, 1.75, 1.5, 1.25, 1];
const SLOW_MS = 24;
const FAST_MS = 12;

export function AdaptiveQuality() {
  const setDpr = useThree((s) => s.setDpr);
  const max = Math.min(window.devicePixelRatio || 1, 2);
  const steps = STEPS.filter((d) => d <= max + 0.01);
  if (steps.length === 0 || steps[0] < max) steps.unshift(max);
  const st = useRef({ level: 0, avg: 16, slowFor: 0, fastFor: 0 });

  useFrame((_, dt) => {
    if (document.visibilityState !== 'visible' || dt > 0.25) return;
    const s = st.current;
    s.avg += (dt * 1000 - s.avg) * 0.05;
    s.slowFor = s.avg > SLOW_MS ? s.slowFor + dt : 0;
    s.fastFor = s.avg < FAST_MS ? s.fastFor + dt : 0;
    if (s.slowFor > 3 && s.level < steps.length - 1) {
      s.level++;
      s.slowFor = 0;
      setDpr(steps[s.level]);
    } else if (s.fastFor > 10 && s.level > 0) {
      s.level--;
      s.fastFor = 0;
      setDpr(steps[s.level]);
    }
    if (import.meta.env.DEV) (window as unknown as { __lfQuality?: object }).__lfQuality = { dpr: steps[s.level], avgMs: +s.avg.toFixed(1) };
  });
  return null;
}
