import { useEffect, useState } from 'react';
import { gameTimeAt, weatherAt, type GameTime, type Weather } from '@little-forest/shared';
import { useActivityStore } from '../../activity/activityStore';

/**
 * 업데이트 10: 화면에서 쓰는 숲의 시계.
 * 서버 시각 = 내 시계 - clockOffset (입장할 때 서버가 알려 준 시각으로 맞춘 값). 그래서 친구와 같은 시간·계절·날씨가 보인다.
 */
export function serverNow(now = Date.now()): number {
  return now - useActivityStore.getState().clockOffset;
}

export interface ForestClock {
  time: GameTime;
  weather: Weather;
}

export function forestClockAt(serverMs: number): ForestClock {
  return { time: gameTimeAt(serverMs), weather: weatherAt(serverMs) };
}

/** HUD 용: 숲의 시각·계절·날씨 (숲의 10분 = 실제 약 3.3초라 3초마다 다시 본다) */
export function useForestClock(everyMs = 3000): ForestClock {
  const [clock, setClock] = useState(() => forestClockAt(serverNow()));
  useEffect(() => {
    const id = setInterval(() => setClock(forestClockAt(serverNow())), everyMs);
    return () => clearInterval(id);
  }, [everyMs]);
  return clock;
}
