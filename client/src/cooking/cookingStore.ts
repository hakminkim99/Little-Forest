import { create } from 'zustand';
import type { CookResultEvent } from '@little-forest/shared';

/**
 * 업데이트 10 모닥불 부엌 창 상태.
 * - 재료(가방)는 progressStore 를 그대로 읽는다. 여기서 바꾸지 않는다.
 * - 요리 버튼을 누르면 요청 id 를 하나 만들어 보내고, 서버 답(COOK_RESULT)이 올 때까지 다른 버튼을 막는다.
 *   서버 답이 오기 전에는 만들었다고 보여 주지 않는다.
 */
export interface CookPending {
  requestId: string;
  recipeId: string;
}

interface CookingState {
  pending: CookPending | null;
  notice: { ok: boolean; text: string } | null;
  /** 마지막으로 완성한 요리와 시각 (반짝 연출) */
  done: { recipeId: string; at: number } | null;
  begin: (p: CookPending) => void;
  abort: (text: string) => void;
  /** 내 요청의 결과면 반영하고 true */
  receiveResult: (e: CookResultEvent) => boolean;
  reset: () => void;
}

const initial = { pending: null, notice: null, done: null };

export const useCookingStore = create<CookingState>((set, get) => ({
  ...initial,
  begin: (p) => set({ pending: p, notice: null }),
  abort: (text) => set({ pending: null, notice: { ok: false, text } }),
  receiveResult: (e) => {
    const p = get().pending;
    if (!p || p.requestId !== e.requestId) return false;
    if (e.ok) set({ pending: null, notice: { ok: true, text: e.message }, done: { recipeId: e.recipeId, at: Date.now() } });
    else set({ pending: null, notice: { ok: false, text: e.message } });
    return true;
  },
  reset: () => set({ ...initial }),
}));
