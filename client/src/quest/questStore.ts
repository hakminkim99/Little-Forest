import { create } from 'zustand';
import { questInteraction, type QuestId, type QuestResultEvent, type QuestState, type VillagerId } from '@little-forest/shared';

/**
 * Stage 5-4 퀘스트 화면 상태.
 * - state 는 서버가 보낸 값(QUEST_STATE)만 넣는다. 진행도·완료를 여기서 계산하거나 바꾸지 않는다.
 * - 수락·보상 버튼을 누르면 서버 답(QUEST_RESULT)이 올 때까지 다른 요청을 막는다. 답이 오기 전에는 성공으로 보여 주지 않는다.
 */
export type QuestPanelMode = 'offer' | 'progress' | 'claim' | 'thanks';

export interface QuestPanel {
  villagerId: VillagerId;
  mode: QuestPanelMode;
  /** thanks: 방금 보상을 받은 퀘스트 */
  questId?: QuestId;
}

interface QuestStoreState {
  state: QuestState | null;
  panel: QuestPanel | null;
  pending: 'start' | 'claim' | null;
  notice: { ok: boolean; text: string } | null;
  receiveState: (state: QuestState) => void;
  /** 이 주민과 할 퀘스트 일이 있으면 창을 열고 true */
  openFor: (villagerId: VillagerId) => boolean;
  begin: (action: 'start' | 'claim') => void;
  abort: (text: string) => void;
  receiveResult: (e: QuestResultEvent) => void;
  close: () => void;
  reset: () => void;
}

const initial = { state: null, panel: null, pending: null, notice: null };

export const useQuestStore = create<QuestStoreState>((set, get) => ({
  ...initial,
  receiveState: (state) => set({ state }),
  openFor: (villagerId) => {
    const it = questInteraction(get().state, villagerId);
    if (!it) return false;
    set({ panel: { villagerId, mode: it.kind }, notice: null, pending: null });
    return true;
  },
  begin: (action) => set({ pending: action, notice: null }),
  abort: (text) => set({ pending: null, notice: { ok: false, text } }),
  receiveResult: (e) => {
    const { pending, panel } = get();
    if (!pending || pending !== e.action) return;
    if (!e.ok) {
      set({ pending: null, notice: { ok: false, text: e.message } });
      return;
    }
    if (e.action === 'start') {
      set({ pending: null, notice: { ok: true, text: e.message }, panel: panel ? { ...panel, mode: 'progress' } : null });
    } else {
      set({ pending: null, notice: { ok: true, text: e.message }, panel: panel ? { villagerId: panel.villagerId, mode: 'thanks', questId: e.questId } : null });
    }
  },
  close: () => set({ panel: null, pending: null, notice: null }),
  reset: () => set({ ...initial }),
}));
