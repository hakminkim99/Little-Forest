import { create } from 'zustand';
import { hasUnreadPosts, type BoardPost, type BoardResultEvent, type GiftReceivedEvent, type GiftResultEvent } from '@little-forest/shared';

/**
 * 업데이트 18: 친구와 함께 — 화면 상태.
 * - 가방은 progressStore 를 그대로 읽는다. 선물이 저장됐는지는 서버 답(GIFT_RESULT)으로만 정한다.
 * - 게시판 쪽지는 서버가 보낸 목록 그대로. 마지막으로 본 시각은 이 기기에 기억한다 (새 쪽지 점).
 */
export interface GiftPending {
  requestId: string;
  targetSessionId: string;
  itemId: string;
  quantity: number;
  note: string;
}

export interface ReceivedGift extends GiftReceivedEvent {
  id: number;
}

interface FriendsState {
  /** 선물 창 (null = 닫힘). target = 미리 고른 친구의 연결 id */
  giftOpen: { target: string | null } | null;
  giftPending: GiftPending | null;
  giftNotice: { ok: boolean; text: string } | null;
  /** 받은 선물 카드 (화면 위쪽에 하나씩) */
  received: ReceivedGift[];

  boardOpen: boolean;
  posts: BoardPost[];
  /** 서버에서 목록을 한 번이라도 받았는지 */
  boardLoaded: boolean;
  boardLastSeenAt: number;
  /** 붙이는 중인 쪽지 요청 id */
  boardPendingId: string | null;
  boardBusy: boolean;
  boardNotice: { ok: boolean; text: string } | null;

  openGift: (target?: string | null) => void;
  closeGift: () => void;
  beginGift: (p: GiftPending) => void;
  abortGift: (text: string) => void;
  /** 내 요청의 결과면 반영하고 true */
  receiveGiftResult: (e: GiftResultEvent) => boolean;
  receiveGift: (e: GiftReceivedEvent) => void;
  dismissGift: (id: number) => void;

  setBoardOpen: (open: boolean) => void;
  receivePosts: (posts: BoardPost[]) => void;
  beginBoard: (requestId: string | null) => void;
  abortBoard: (text: string) => void;
  receiveBoardResult: (e: BoardResultEvent) => void;
  reset: () => void;
}

const SEEN_KEY = 'lf.boardSeenAt';

function loadSeenAt(): number {
  try {
    const v = Number(localStorage.getItem(SEEN_KEY));
    return Number.isFinite(v) ? v : 0;
  } catch {
    return 0;
  }
}

function saveSeenAt(at: number) {
  try {
    localStorage.setItem(SEEN_KEY, String(at));
  } catch {
    // 저장할 수 없는 브라우저(사생활 보호 모드 등)는 이번 접속 동안만 기억
  }
}

let giftSeq = 0;

const initial = {
  giftOpen: null,
  giftPending: null,
  giftNotice: null,
  received: [] as ReceivedGift[],
  boardOpen: false,
  posts: [] as BoardPost[],
  boardLoaded: false,
  boardPendingId: null,
  boardBusy: false,
  boardNotice: null,
};

export const useFriendsStore = create<FriendsState>((set, get) => ({
  ...initial,
  boardLastSeenAt: loadSeenAt(),

  openGift: (target = null) => set({ giftOpen: { target }, giftNotice: null }),
  closeGift: () => set({ giftOpen: null, giftNotice: null }),
  beginGift: (p) => set({ giftPending: p, giftNotice: null }),
  abortGift: (text) => set({ giftPending: null, giftNotice: { ok: false, text } }),
  receiveGiftResult: (e) => {
    const p = get().giftPending;
    if (!p || p.requestId !== e.requestId) return false;
    set({ giftPending: null, giftNotice: { ok: e.ok, text: e.ok ? `${e.message} (오늘 ${e.giftsLeftToday}번 더 줄 수 있어요)` : e.message } });
    return true;
  },
  receiveGift: (e) => set((s) => ({ received: [...s.received, { ...e, id: ++giftSeq }].slice(-3) })),
  dismissGift: (id) => set((s) => ({ received: s.received.filter((g) => g.id !== id) })),

  setBoardOpen: (open) => {
    if (open || get().boardOpen) {
      // 열거나 닫을 때 "여기까지 읽음"
      const at = Math.max(Date.now(), ...get().posts.map((p) => p.createdAt));
      saveSeenAt(at);
      set({ boardLastSeenAt: at });
    }
    set({ boardOpen: open, boardNotice: open ? null : get().boardNotice });
  },
  receivePosts: (posts) => {
    set({ posts, boardLoaded: true });
    // 보고 있는 동안 온 쪽지는 읽은 것으로
    if (get().boardOpen) {
      const at = Math.max(get().boardLastSeenAt, ...posts.map((p) => p.createdAt));
      saveSeenAt(at);
      set({ boardLastSeenAt: at });
    }
  },
  beginBoard: (requestId) => set({ boardBusy: true, boardPendingId: requestId, boardNotice: null }),
  abortBoard: (text) => set({ boardBusy: false, boardPendingId: null, boardNotice: { ok: false, text } }),
  receiveBoardResult: (e) => set({ boardBusy: false, boardPendingId: null, boardNotice: { ok: e.ok, text: e.message } }),
  reset: () => set({ ...initial }),
}));

/** 새 쪽지가 있는지 (☰·게시판 버튼의 점) */
export function useBoardUnread(selfUserId: string | null): boolean {
  return useFriendsStore((s) => s.boardLoaded && !s.boardOpen && hasUnreadPosts(s.posts, s.boardLastSeenAt, selfUserId));
}

/** 선물·게시판 창이 열려 있는지 (열려 있는 동안 캐릭터는 멈춘다) */
export function friendsPanelOpen(): boolean {
  const s = useFriendsStore.getState();
  return Boolean(s.giftOpen) || s.boardOpen;
}
