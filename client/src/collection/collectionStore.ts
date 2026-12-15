import { create } from 'zustand';
import type { CollectionResultEvent, CollectionStateEvent } from '@little-forest/shared';

/**
 * 업데이트 10: 받은 도감 보상(= 가진 칭호)과 이름표 칭호. 값은 서버가 보낸 COLLECTION_STATE 그대로.
 * 받기·칭호 바꾸기 버튼은 서버 답(COLLECTION_RESULT)이 올 때까지 잠근다.
 */
interface CollectionState {
  loaded: boolean;
  claimed: string[];
  activeTitle: string | null;
  busy: boolean;
  notice: { ok: boolean; text: string } | null;
  receiveState: (e: CollectionStateEvent) => void;
  begin: () => void;
  abort: (text: string) => void;
  receiveResult: (e: CollectionResultEvent) => void;
  reset: () => void;
}

const initial = { loaded: false, claimed: [] as string[], activeTitle: null, busy: false, notice: null };

export const useCollectionStore = create<CollectionState>((set) => ({
  ...initial,
  receiveState: (e) => set({ loaded: true, claimed: e.claimed, activeTitle: e.activeTitle }),
  begin: () => set({ busy: true, notice: null }),
  abort: (text) => set({ busy: false, notice: { ok: false, text } }),
  receiveResult: (e) => set({ busy: false, notice: { ok: e.ok, text: e.message } }),
  reset: () => set({ ...initial }),
}));
