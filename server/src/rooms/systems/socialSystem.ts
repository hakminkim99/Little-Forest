/**
 * 채팅 도배 방지 + 최근 기록.
 * 사용자(userId) 기준으로 센다 → 다시 접속해도 제한이 초기화되지 않는다.
 *
 * 규칙 (값은 shared/net/social.ts)
 * - 한 번에 CHAT_BURST 개까지 연달아 보낼 수 있고, 그 뒤로는 CHAT_REFILL_MS 마다 1개씩 회복 (토큰 통)
 * - 너무 빠른 연타(CHAT_MIN_INTERVAL_MS 미만)는 거부
 * - 같은 말을 CHAT_DUPLICATE_WINDOW_MS 안에 다시 보내면 거부
 */
import {
  CHAT_BURST,
  CHAT_DUPLICATE_WINDOW_MS,
  CHAT_MIN_INTERVAL_MS,
  CHAT_REFILL_MS,
  SOCIAL_HISTORY_SIZE,
  type SocialEvent,
} from '@little-forest/shared';

interface SenderState {
  tokens: number;
  updatedAt: number;
  lastSentAt: number;
  lastText: string;
}

export type ChatDecision = { ok: true } | { ok: false; reason: string; retryInMs: number };

export class ChatRateLimiter {
  private senders = new Map<string, SenderState>();

  constructor(private readonly now: () => number = Date.now) {}

  check(userId: string, text: string): ChatDecision {
    const now = this.now();
    let s = this.senders.get(userId);
    if (!s) {
      s = { tokens: CHAT_BURST, updatedAt: now, lastSentAt: -Infinity, lastText: '' };
      this.senders.set(userId, s);
    }
    // 시간이 흐른 만큼 회복
    s.tokens = Math.min(CHAT_BURST, s.tokens + (now - s.updatedAt) / CHAT_REFILL_MS);
    s.updatedAt = now;

    const sinceLast = now - s.lastSentAt;
    if (sinceLast < CHAT_MIN_INTERVAL_MS) {
      return { ok: false, reason: '조금 천천히 보내 주세요.', retryInMs: CHAT_MIN_INTERVAL_MS - sinceLast };
    }
    if (text.toLowerCase() === s.lastText && sinceLast < CHAT_DUPLICATE_WINDOW_MS) {
      return { ok: false, reason: '같은 말을 연달아 보낼 수 없어요.', retryInMs: CHAT_DUPLICATE_WINDOW_MS - sinceLast };
    }
    if (s.tokens < 1) {
      return { ok: false, reason: '메시지를 너무 많이 보냈어요. 잠시 후에 다시 보내 주세요.', retryInMs: Math.ceil((1 - s.tokens) * CHAT_REFILL_MS) };
    }
    s.tokens -= 1;
    s.lastSentAt = now;
    s.lastText = text.toLowerCase();
    return { ok: true };
  }

  forget(userId: string): void {
    this.senders.delete(userId);
  }
}

/** 최근 채팅·인사 기록 (새로 들어온 사람에게 보여 줌). 방 메모리에만 있다. */
export class SocialHistory {
  private events: SocialEvent[] = [];
  private nextId = 1;

  add(event: Omit<SocialEvent, 'id' | 'at'>, at = Date.now()): SocialEvent {
    const full: SocialEvent = { ...event, id: this.nextId++, at };
    this.events.push(full);
    if (this.events.length > SOCIAL_HISTORY_SIZE) this.events.shift();
    return full;
  }

  /** 번호·시각만 붙이고 기록에는 남기지 않는다 (개인 집 안 인사처럼 일부에게만 보내는 이벤트용 — 번호는 add 와 같은 순서를 쓴다) */
  stamp(event: Omit<SocialEvent, 'id' | 'at'>, at = Date.now()): SocialEvent {
    return { ...event, id: this.nextId++, at };
  }

  recent(): SocialEvent[] {
    return [...this.events];
  }
}
