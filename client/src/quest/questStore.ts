import { create } from 'zustand';
import {
  questInteraction,
  type DailyResultEvent,
  type DailyState,
  type DailyTemplateId,
  type QuestId,
  type QuestResultEvent,
  type QuestState,
  type VillagerId,
} from '@little-forest/shared';
import { dailyInteraction } from './dailyJournal';

/**
 * Stage 5-4 퀘스트 화면 상태.
 * - state 는 서버가 보낸 값(QUEST_STATE)만 넣는다. 진행도·완료를 여기서 계산하거나 바꾸지 않는다.
 * - 수락·보상 버튼을 누르면 서버 답(QUEST_RESULT)이 올 때까지 다른 요청을 막는다. 답이 오기 전에는 성공으로 보여 주지 않는다.
 * - 업데이트 8-2: 오늘의 부탁도 같은 창(panel.daily)을 쓴다. 상태는 서버가 보낸 DAILY_STATE 그대로 (daily).
 *   창이 하나라서 대화·공격·단축키가 "창이 열려 있는지"를 따로 알 필요가 없다.
 */
export type QuestPanelMode = 'offer' | 'progress' | 'claim' | 'thanks';

export interface QuestPanel {
  villagerId: VillagerId;
  mode: QuestPanelMode;
  /** thanks: 방금 보상을 받은 퀘스트 */
  questId?: QuestId;
  /** 업데이트 8-2: 오늘의 부탁 창 (mode 는 thanks 만 쓰고, 나머지는 서버 상태·가방으로 그때그때 정한다) */
  daily?: boolean;
  /** 오늘의 부탁 thanks: 방금 보고한 부탁 */
  templateId?: DailyTemplateId;
}

type Inventory = readonly { itemId: string; quantity: number }[] | null | undefined;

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
  /** 업데이트 8-2: 오늘의 부탁 (서버가 보낸 값) */
  daily: DailyState | null;
  receiveDaily: (state: DailyState) => void;
  /** 이 주민의 오늘의 부탁 창을 연다 (받았거나 받을 수 있을 때만). 열었으면 true */
  openDailyFor: (villagerId: VillagerId, inventory: Inventory) => boolean;
  receiveDailyResult: (e: DailyResultEvent) => void;
  close: () => void;
  reset: () => void;
}

const initial = { state: null, panel: null, pending: null, notice: null, daily: null };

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
    if (!pending || pending !== e.action || panel?.daily) return;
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
  receiveDaily: (daily) => set({ daily }),
  openDailyFor: (villagerId, inventory) => {
    const it = dailyInteraction(get().daily, villagerId, inventory);
    if (!it || it.kind === 'done') return false;
    set({ panel: { villagerId, mode: it.kind, daily: true }, notice: null, pending: null });
    return true;
  },
  receiveDailyResult: (e) => {
    const { pending, panel } = get();
    if (!pending || pending !== e.action || !panel?.daily || panel.villagerId !== e.villagerId) return;
    if (!e.ok) {
      set({ pending: null, notice: { ok: false, text: e.message } });
      return;
    }
    set({
      pending: null,
      notice: { ok: true, text: e.message },
      panel: e.action === 'start' ? { ...panel, mode: 'progress' } : { villagerId: panel.villagerId, mode: 'thanks', daily: true, templateId: e.templateId },
    });
  },
  close: () => set({ panel: null, pending: null, notice: null }),
  reset: () => set({ ...initial }),
}));
