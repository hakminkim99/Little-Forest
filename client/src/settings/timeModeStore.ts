import { create } from 'zustand';
import { isTimeMode, type DayPhase, type TimeMode } from '../game/environment/dayNight';

/**
 * 업데이트 7-A: 시간대 설정 (자동 / 아침 / 낮 / 밤 고정). 내 브라우저에만 저장한다 (DB 에는 저장하지 않음).
 * phase 는 지금 화면이 보여 주는 시간대 — DayNightDriver 가 적고, 설정 화면·배경음악이 읽는다.
 */
export const TIME_MODE_STORAGE_KEY = 'lf.timeMode';

function load(): TimeMode {
  try {
    const v = globalThis.localStorage?.getItem(TIME_MODE_STORAGE_KEY);
    return isTimeMode(v) ? v : 'auto';
  } catch {
    return 'auto';
  }
}

interface TimeModeState {
  mode: TimeMode;
  phase: DayPhase;
  setMode: (mode: TimeMode) => void;
  setPhase: (phase: DayPhase) => void;
}

export const useTimeModeStore = create<TimeModeState>((set, get) => ({
  mode: load(),
  phase: 'day',
  setMode: (mode) => {
    if (!isTimeMode(mode)) return;
    try {
      globalThis.localStorage?.setItem(TIME_MODE_STORAGE_KEY, mode);
    } catch {
      // 저장이 막힌 브라우저 (사생활 보호 모드 등) — 이번 접속에서만 적용
    }
    set({ mode });
  },
  setPhase: (phase) => {
    if (get().phase !== phase) set({ phase });
  },
}));
