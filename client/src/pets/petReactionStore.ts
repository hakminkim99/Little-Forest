import { create } from 'zustand';
import { isPetKind, isPetReaction, type PetKind, type PetReaction, type PetReactionEvent } from '@little-forest/shared';

/**
 * 업데이트 6-1C: 반려동물 반응 (서버가 고른 것 그대로). 주인 sessionId 별로 마지막 반응만.
 * seq 가 바뀌면 화면의 반려동물이 새 반응(말풍선·폴짝·꼬리)을 한 번 보여 준다.
 */
export interface PetReactionView {
  kind: PetKind;
  reaction: PetReaction;
  byName: string;
  seq: number;
  /** 업데이트 19-B: 공놀이(fetch) 모습을 정하는 숫자 (서버가 정한다) */
  seed?: number;
}

interface PetReactionState {
  byOwner: Record<string, PetReactionView>;
  receive: (e: PetReactionEvent) => void;
  reset: () => void;
}

let seq = 0;

export const usePetReactionStore = create<PetReactionState>((set) => ({
  byOwner: {},
  receive: (e) => {
    if (!isPetKind(e.kind) || !isPetReaction(e.reaction) || typeof e.ownerSessionId !== 'string') return;
    set((s) => ({ byOwner: { ...s.byOwner, [e.ownerSessionId]: { kind: e.kind, reaction: e.reaction, byName: e.byName, seq: ++seq, ...(typeof e.seed === 'number' && Number.isFinite(e.seed) ? { seed: e.seed } : {}) } } }));
  },
  reset: () => set({ byOwner: {} }),
}));
