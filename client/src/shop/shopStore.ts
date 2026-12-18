import { create } from 'zustand';
import type { HomeStorageItem, ShopResultEvent, ShopResultType, ShopStateEvent } from '@little-forest/shared';

/**
 * Stage 5-3 도토리 상점 화면 상태.
 * - 가방·도토리 잔액은 progressStore(서버가 보낸 PLAYER_DATA)를 그대로 읽는다. 여기서 바꾸지 않는다.
 * - 거래 버튼을 누르면 요청 id 를 하나 만들어 보내고, 서버 답(SHOP_RESULT)이 올 때까지 다른 거래를 막는다.
 *   서버 답이 오기 전에는 성공했다고 보여 주지 않는다.
 */
export interface ShopPending {
  requestId: string;
  /** 'pet' = 반려동물 구매 (업데이트 6-1A) */
  type: ShopResultType;
  productId: string;
  quantity: number;
}

export interface ShopNotice {
  ok: boolean;
  text: string;
}

interface ShopState {
  /** closed → opening(서버 확인 중) → open */
  status: 'closed' | 'opening' | 'open';
  /** 가구 보관함 (보유 수량 표시용). 못 읽었으면 null */
  storage: HomeStorageItem[] | null;
  /** 오늘 산 실용품 개수 (상품 id → 개수, 하루 한도 표시용 — 서버가 알려 준 값) */
  goodsBought: Record<string, number>;
  pending: ShopPending | null;
  notice: ShopNotice | null;
  requestOpen: () => void;
  receiveState: (e: ShopStateEvent) => { ok: boolean; reason?: string };
  beginTrade: (p: ShopPending) => void;
  /** 거래를 보내지 못함 (연결 끊김 등) */
  abortTrade: (text: string) => void;
  /** 내 거래의 결과면 반영하고 true */
  receiveResult: (e: ShopResultEvent) => boolean;
  close: () => void;
  reset: () => void;
}

const initial = { status: 'closed' as const, storage: null, goodsBought: {} as Record<string, number>, pending: null, notice: null };

export const useShopStore = create<ShopState>((set, get) => ({
  ...initial,
  requestOpen: () => set({ status: 'opening', notice: null, pending: null }),
  receiveState: (e) => {
    if (get().status !== 'opening') return { ok: false };
    if (!e.ok) {
      set({ status: 'closed' });
      return { ok: false, reason: e.reason };
    }
    set({ status: 'open', storage: e.storage, goodsBought: e.goodsBought ?? {} });
    return { ok: true };
  },
  beginTrade: (p) => set({ pending: p, notice: null }),
  abortTrade: (text) => set({ pending: null, notice: { ok: false, text } }),
  receiveResult: (e) => {
    const p = get().pending;
    if (!p || p.requestId !== e.requestId) return false;
    if (e.ok) {
      set({
        pending: null,
        notice: { ok: true, text: e.message },
        ...(e.storage ? { storage: e.storage } : {}),
        ...(e.type === 'goods' && typeof e.boughtToday === 'number' ? { goodsBought: { ...get().goodsBought, [e.productId]: e.boughtToday } } : {}),
      });
    } else {
      set({ pending: null, notice: { ok: false, text: e.message } });
    }
    return true;
  },
  close: () => set({ status: 'closed', pending: null, notice: null }),
  reset: () => set({ ...initial }),
}));
