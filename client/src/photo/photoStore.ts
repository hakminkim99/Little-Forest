import { create } from 'zustand';
import { cameraFocus } from '../game/camera/cameraFocus';
import { useUiStore } from '../store/uiStore';
import type { PhotoFilter } from './photoFilters';

/**
 * 업데이트 18: 사진 찍기 모드 상태 (내 화면에서만 — 서버·다른 사람과 상관없다).
 * 켜면 HUD 를 숨기고 사진 조작판만 보인다. 찍은 사진은 이 기기에만 저장된다 (서버로 보내지 않음).
 */
export interface PhotoShot {
  url: string;
  blob: Blob;
  fileName: string;
}

interface PhotoState {
  active: boolean;
  hideNames: boolean;
  frame: boolean;
  filter: PhotoFilter;
  /** 찍는 중 (셔터 누른 뒤 사진이 나오기 전) */
  busy: boolean;
  shot: PhotoShot | null;
  error: string | null;
  open: () => void;
  close: () => void;
  setHideNames: (v: boolean) => void;
  setFrame: (v: boolean) => void;
  setFilter: (f: PhotoFilter) => void;
  setBusy: (v: boolean) => void;
  setShot: (shot: PhotoShot | null) => void;
  setError: (e: string | null) => void;
}

export const usePhotoStore = create<PhotoState>((set, get) => ({
  active: false,
  hideNames: false,
  frame: true,
  filter: 'none',
  busy: false,
  shot: null,
  error: null,
  open: () => {
    const ui = useUiStore.getState();
    ui.setMenuOpen(false);
    ui.setBagOpen(false);
    ui.setMessage(null);
    cameraFocus.photoMode = true;
    set({ active: true, error: null });
  },
  close: () => {
    const shot = get().shot;
    if (shot) URL.revokeObjectURL(shot.url);
    cameraFocus.photoMode = false;
    set({ active: false, shot: null, busy: false, error: null });
  },
  setHideNames: (hideNames) => set({ hideNames }),
  setFrame: (frame) => set({ frame }),
  setFilter: (filter) => set({ filter }),
  setBusy: (busy) => set({ busy }),
  setShot: (shot) => {
    const prev = get().shot;
    if (prev && prev !== shot) URL.revokeObjectURL(prev.url);
    set({ shot });
  },
  setError: (error) => set({ error }),
}));

/** 이름표를 그릴지 (사진 모드에서 "이름표 숨기기"를 켜면 모두 숨긴다) */
export function useNamesVisible(): boolean {
  return usePhotoStore((s) => !(s.active && s.hideNames));
}
