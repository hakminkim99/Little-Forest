import { useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { useTimeModeStore } from '../../settings/timeModeStore';
import { gameTimeAt, weatherAt } from '@little-forest/shared';
import { approachLook, blendLook, copyLook, createLook, dominantPhase, sceneLook, weightsFor } from './dayNight';
import { applyOvercast, overcastAmount, stepSeasonWeather } from './seasonLook';
import { serverNow } from './gameClock';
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
  /** 시간대만으로 정한 모습 (0.5초마다) */
  const base = useRef(createLook());
  /** base 에 날씨(흐림)를 더한 목표 모습 (매 프레임) */
  const target = useRef(createLook());
  const since = useRef(CLOCK_EVERY);
  const first = useRef(true);

  const season = useRef(gameTimeAt(serverNow()).season);
  const weather = useRef(weatherAt(serverNow()));

  useFrame((_, dt) => {
    since.current += dt;
    if (since.current >= CLOCK_EVERY || first.current) {
      since.current = 0;
      const { mode, setPhase } = useTimeModeStore.getState();
      // 업데이트 10: 내 기기 시계 대신 숲의 시계 (숲의 하루 = 실제 48분)
      const now = serverNow();
      const t = gameTimeAt(now);
      season.current = t.season;
      weather.current = weatherAt(now);
      const w = weightsFor(mode, t.hour);
      blendLook(base.current, w);
      setPhase(dominantPhase(w));
    }
    // 업데이트 10: 계절 색·날씨 세기를 천천히 맞추고, 비·눈이 오면 하늘을 흐리게
    stepSeasonWeather(season.current, weather.current, dt, first.current);
    copyLook(target.current, base.current);
    applyOvercast(target.current, overcastAmount());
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
