import { create } from 'zustand';
import { NO_OUTFIT, type OutfitResultEvent, type OutfitState, type OutfitStateEvent } from '@little-forest/shared';

/**
 * 업데이트 22-A: 내 옷 (입은 옷·산 옷). 값은 서버가 보낸 OUTFIT_STATE 그대로 — 여기서 바꾸지 않는다.
 * 사기·입기 버튼은 서버 답(OUTFIT_RESULT)이 올 때까지 잠근다.
 * 다른 사람이 입은 옷은 방 상태(PlayerState.hat/top/acc → NetPlayer)로 온다.
 */
interface OutfitStoreState {
  loaded: boolean;
  outfit: OutfitState;
  owned: string[];
  busy: boolean;
  notice: { ok: boolean; text: string } | null;
  /** "👕 옷 입기" 창 */
  panelOpen: boolean;
  receiveState: (e: OutfitStateEvent) => void;
  begin: () => void;
  abort: (text: string) => void;
  receiveResult: (e: OutfitResultEvent) => void;
  openPanel: () => void;
  closePanel: () => void;
  reset: () => void;
}

const initial = { loaded: false, outfit: { ...NO_OUTFIT }, owned: [] as string[], busy: false, notice: null, panelOpen: false };

export const useOutfitStore = create<OutfitStoreState>((set) => ({
  ...initial,
  receiveState: (e) => set({ loaded: true, outfit: e.outfit, owned: e.owned }),
  begin: () => set({ busy: true, notice: null }),
  abort: (text) => set({ busy: false, notice: { ok: false, text } }),
  receiveResult: (e) => set({ busy: false, notice: { ok: e.ok, text: e.message } }),
  openPanel: () => set({ panelOpen: true, notice: null }),
  closePanel: () => set({ panelOpen: false, notice: null }),
  reset: () => set({ ...initial, outfit: { ...NO_OUTFIT } }),
}));
