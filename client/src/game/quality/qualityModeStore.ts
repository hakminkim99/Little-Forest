import { create } from 'zustand';
import { isQualityMode, type QualityMode } from './qualityLevels';

/**
 * 업데이트 25-D: 화질 설정 (자동 / 선명하게 / 부드럽게). 내 브라우저에만 저장한다 (DB 에는 저장하지 않음).
 * AdaptiveQuality 가 구독해서 바꾸면 바로 적용한다 (안티에일리어싱만 다음 접속부터).
 */
export const QUALITY_MODE_STORAGE_KEY = 'lf.qualityMode';

export function loadQualityMode(): QualityMode {
  try {
    const v = globalThis.localStorage?.getItem(QUALITY_MODE_STORAGE_KEY);
    return isQualityMode(v) ? v : 'auto';
  } catch {
    return 'auto';
  }
}

interface QualityModeState {
  mode: QualityMode;
  setMode: (mode: QualityMode) => void;
}

export const useQualityModeStore = create<QualityModeState>((set, get) => ({
  mode: loadQualityMode(),
  setMode: (mode) => {
    if (!isQualityMode(mode) || get().mode === mode) return;
    try {
      globalThis.localStorage?.setItem(QUALITY_MODE_STORAGE_KEY, mode);
    } catch {
      // 저장이 막힌 브라우저 — 이번 접속에서만 적용
    }
    set({ mode });
  },
}));
