import { useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { useTimeModeStore } from '../../settings/timeModeStore';
import { approachLook, blendLook, copyLook, createLook, dominantPhase, hourOf, sceneLook, weightsFor } from './dayNight';
import { applyNightGlow } from './nightGlow';

/** 시계는 0.5초마다만 다시 본다 */
const CLOCK_EVERY = 0.5;
/** 시간대를 손으로 바꿨을 때 따라가는 빠르기 (약 1.5초) */
const FOLLOW_RATE = 2.2;

/**
 * 업데이트 7-A: 지금 시간대에 맞는 모습을 sceneLook 에 적고, 안개·배경색·밤 불빛을 맞춘다.
 * 조명·하늘·구름·별은 각자 sceneLook 을 읽는다.
 */
export function DayNightDriver() {
  const scene = useThree((s) => s.scene);
  const gl = useThree((s) => s.gl);
  const target = useRef(createLook());
  const since = useRef(CLOCK_EVERY);
  const first = useRef(true);

  useFrame((_, dt) => {
    since.current += dt;
    if (since.current >= CLOCK_EVERY || first.current) {
      since.current = 0;
      const { mode, setPhase } = useTimeModeStore.getState();
      const w = weightsFor(mode, hourOf(new Date()));
      blendLook(target.current, w);
      setPhase(dominantPhase(w));
    }
    if (first.current) {
      copyLook(sceneLook, target.current);
      first.current = false;
    } else {
      approachLook(sceneLook, target.current, 1 - Math.exp(-Math.min(dt, 0.1) * FOLLOW_RATE));
    }
    if (scene.fog instanceof THREE.Fog) scene.fog.color.copy(sceneLook.fog);
    gl.setClearColor(sceneLook.skyHorizon);
    applyNightGlow(sceneLook.glow);
  });
  return null;
}
