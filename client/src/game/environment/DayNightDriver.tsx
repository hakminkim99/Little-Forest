import { useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { useTimeModeStore } from '../../settings/timeModeStore';
import { gameTimeAt, weatherAt } from '@little-forest/shared';
import { approachLook, blendLook, copyLook, createLook, dominantPhase, duskFor, sceneLook, weightsFor } from './dayNight';
import { applyOvercast, overcastAmount, stepSeasonWeather, weatherState } from './seasonLook';
import { serverNow } from './gameClock';
import { applyNightGlow } from './nightGlow';
import { waterUniforms } from './waterSparkle';
import { useQualityStore } from '../quality/qualityLevels';

const WHITE = new THREE.Color('#ffffff');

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

  useFrame(({ clock }, dt) => {
    since.current += dt;
    if (since.current >= CLOCK_EVERY || first.current) {
      since.current = 0;
      const { mode, setPhase } = useTimeModeStore.getState();
      // 업데이트 10: 내 기기 시계 대신 숲의 시계 (숲의 하루 = 실제 48분)
      const now = serverNow();
      const t = gameTimeAt(now);
      season.current = t.season;
      weather.current = weatherAt(now);
      // 개발 모드 전용: window.__lfHourOverride 로 숲의 시각을 바꿔 볼 수 있다 (노을 확인용)
      const devHour = import.meta.env.DEV ? (window as unknown as { __lfHourOverride?: number }).__lfHourOverride : undefined;
      const hour = typeof devHour === 'number' ? devHour : t.hour;
      const w = weightsFor(mode, hour);
      // 업데이트 16: 자동 모드에서 해 질 녘이면 노을빛을 덧칠한다
      blendLook(base.current, w, duskFor(mode, hour));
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
    if (scene.fog instanceof THREE.Fog) {
      scene.fog.color.copy(sceneLook.fog);
      // 업데이트 16: 먼 곳 안개 (아침엔 물안개처럼 가깝게, 비 오는 날엔 더 가깝게)
      const wet = Math.min(1, weatherState.rain + weatherState.snow * 0.8);
      scene.fog.near = sceneLook.fogNear * (1 - 0.35 * wet);
      scene.fog.far = sceneLook.fogFar * (1 - 0.3 * wet);
    }
    gl.setClearColor(sceneLook.skyHorizon);
    // 업데이트 16: 물결 반짝임 (흐린 날엔 약하게, 밤엔 은은한 달빛, 가장 가벼운 화질에선 끄기)
    const fx = useQualityStore.getState().fx;
    waterUniforms.uWaterTime.value = clock.elapsedTime;
    waterUniforms.uSparkle.value = fx === 0 ? 0 : (1 - 0.75 * sceneLook.stars) * (1 - 0.8 * overcastAmount());
    waterUniforms.uSparkleColor.value.copy(sceneLook.sunColor).lerp(WHITE, 0.4);
    applyNightGlow(sceneLook.glow);
  });
  return null;
}
