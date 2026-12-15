import { create } from 'zustand';
import type { SocialEvent } from '@little-forest/shared';
import { useProgressStore } from '../progress/progressStore';

/** 채팅창에 남겨 두는 줄 수 (오래된 것부터 지움) */
const MAX_LINES = 100;
/** 머리 위 채팅 말풍선이 떠 있는 시간 */
export const CHAT_BUBBLE_MS = 6000;
const TOAST_MS = 3200;

/**
 * 음소거 목록은 계정의 개인 설정(서버 저장)에 있다 → progress/progressStore 의 settings.mutedUserIds.
 * 여기서는 그 값을 읽어 채팅·말풍선을 거른다.
 */
const mutedNow = () => useProgressStore.getState().settings.mutedUserIds;

export interface ChatBubble {
  id: number;
  text: string;
  until: number;
}

export interface Toast {
  id: number;
  text: string;
  tone: 'info' | 'warn';
}

interface SocialState {
  /** 채팅창에 보이는 기록 (채팅 + 입장/퇴장/인사 알림) */
  lines: SocialEvent[];
  /** sessionId → 머리 위 채팅 말풍선 */
  bubbles: Record<string, ChatBubble>;
  toasts: Toast[];
  /** 내 sessionId (나에게 온 인사 알림에 사용) */
  selfSessionId: string | null;

  receive: (event: SocialEvent, selfSessionId: string | null) => void;
  setHistory: (events: SocialEvent[], selfSessionId: string | null) => void;
  toggleMute: (userId: string) => void;
  toast: (text: string, tone?: Toast['tone']) => void;
  clear: () => void;
}

let toastSeq = 0;

export const useSocialStore = create<SocialState>()((set, get) => ({
  lines: [],
  bubbles: {},
  toasts: [],
  selfSessionId: null,

  receive: (event, selfSessionId) => {
    set((s) => {
      if (s.lines.some((l) => l.id === event.id)) return s; // 같은 이벤트가 두 번 와도 한 번만
      const lines = [...s.lines, event].slice(-MAX_LINES);
      let bubbles = s.bubbles;
      if (event.kind === 'chat' && event.text && isVisibleLine(event, mutedNow(), selfSessionId)) {
        bubbles = { ...s.bubbles, [event.sessionId]: { id: event.id, text: event.text, until: Date.now() + CHAT_BUBBLE_MS } };
      }
      return { lines, bubbles, selfSessionId };
    });
    // 시간이 지난 말풍선은 목록에서도 빼서 감정 말풍선이 제자리로 돌아오게 한다
    if (event.kind === 'chat') {
      setTimeout(() => {
        set((s) => {
          if (s.bubbles[event.sessionId]?.id !== event.id) return s;
          const bubbles = { ...s.bubbles };
          delete bubbles[event.sessionId];
          return { bubbles };
        });
      }, CHAT_BUBBLE_MS + 400);
    }
    // 누가 나에게 인사하면 화면에 알림
    if (event.kind === 'greet' && selfSessionId && event.targetSessionId === selfSessionId && isVisibleLine(event, mutedNow(), selfSessionId)) {
      get().toast(`👋 ${event.name} 님이 나에게 인사했어요!`);
    }
  },

  // 새로 입장할 때 서버가 보내는 최근 기록으로 통째로 바꾼다 (방이 새로 만들어지면 id 가 처음부터 다시 시작하므로)
  setHistory: (events, selfSessionId) => set({ lines: events.slice(-MAX_LINES), bubbles: {}, selfSessionId }),

  /** 음소거 켜기/끄기 → 계정 설정에 저장 (서버). 음소거하면 그 사람의 말풍선도 바로 내린다 */
  toggleMute: (userId) => {
    const wasMuted = mutedNow().includes(userId);
    useProgressStore.getState().updateSettings((st) => ({
      ...st,
      mutedUserIds: wasMuted ? st.mutedUserIds.filter((id) => id !== userId) : [...st.mutedUserIds, userId],
    }));
    if (!wasMuted) {
      set((s) => {
        const bubbles = { ...s.bubbles };
        for (const e of s.lines) if (e.userId === userId) delete bubbles[e.sessionId];
        return { bubbles };
      });
    }
  },

  toast: (text, tone = 'info') => {
    const id = ++toastSeq;
    // 같은 알림이 겹쳐 쌓이지 않게: 이미 떠 있으면 새것으로 바꿔 시간을 다시 잰다
    set((s) => ({ toasts: [...s.toasts.filter((t) => t.text !== text), { id, text, tone }].slice(-3) }));
    setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), TOAST_MS);
  },

  clear: () => set({ lines: [], bubbles: {}, toasts: [], selfSessionId: null }),
}));

/**
 * 이 줄을 채팅창에 보여 줄지 (음소거한 사람의 채팅·인사는 숨김).
 * 내가 보낸 것은 항상 보인다 — 같은 브라우저의 다른 탭에서 이 캐릭터를 음소거해 둔 경우에도.
 */
export function isVisibleLine(event: SocialEvent, muted: string[], selfSessionId: string | null): boolean {
  if (event.sessionId === selfSessionId) return true;
  if (event.kind === 'chat' || event.kind === 'greet' || event.kind === 'gift') return !muted.includes(event.userId);
  return true;
}
