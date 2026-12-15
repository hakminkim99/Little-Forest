import { create } from 'zustand';
import type { EquipmentSlot, SmithResultEvent, SmithStateEvent } from '@little-forest/shared';

/**
 * 업데이트 8-3C 뚝딱의 대장간 창 상태.
 * - 가방(재료)은 progressStore, 지금 장비 등급은 방 상태(combatStore.gear)를 그대로 읽는다. 여기서 바꾸지 않는다.
 * - 만들기 버튼을 누르면 요청 id 를 하나 만들어 보내고, 서버 답(SMITH_RESULT)이 올 때까지 다른 버튼을 막는다.
 *   서버 답이 오기 전에는 성공했다고 보여 주지 않는다.
 */
export interface SmithPending {
  requestId: string;
  slot: EquipmentSlot;
  toTier: number;
}

export interface SmithNotice {
  ok: boolean;
  text: string;
}

interface SmithState {
  status: 'closed' | 'opening' | 'open';
  pending: SmithPending | null;
  notice: SmithNotice | null;
  /** 마지막으로 성공한 칸과 시각 (반짝 연출, performance.now) */
  sparkle: { slot: EquipmentSlot; at: number } | null;
  requestOpen: () => void;
  receiveState: (e: SmithStateEvent) => { ok: boolean; reason?: string };
  beginCraft: (p: SmithPending) => void;
  abortCraft: (text: string) => void;
  /** 내 요청의 결과면 반영하고 true */
  receiveResult: (e: SmithResultEvent) => boolean;
  close: () => void;
}

const initial = { status: 'closed' as const, pending: null, notice: null, sparkle: null };

export const useSmithStore = create<SmithState>((set, get) => ({
  ...initial,
  requestOpen: () => set({ status: 'opening', notice: null, pending: null }),
  receiveState: (e) => {
    if (get().status !== 'opening') return { ok: false };
    if (!e.ok) {
      set({ status: 'closed' });
      return { ok: false, reason: e.reason };
    }
    set({ status: 'open' });
    return { ok: true };
  },
  beginCraft: (p) => set({ pending: p, notice: null }),
  abortCraft: (text) => set({ pending: null, notice: { ok: false, text } }),
  receiveResult: (e) => {
    const p = get().pending;
    if (!p || p.requestId !== e.requestId) return false;
    if (e.ok) set({ pending: null, notice: { ok: true, text: `🦫 ${e.message}` }, sparkle: { slot: e.slot, at: performance.now() } });
    else set({ pending: null, notice: { ok: false, text: e.message } });
    return true;
  },
  close: () => set({ ...initial }),
}));
