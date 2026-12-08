import { describe, expect, it } from 'vitest';
import { CHAT_BURST, CHAT_DUPLICATE_WINDOW_MS, CHAT_MIN_INTERVAL_MS, CHAT_REFILL_MS, SOCIAL_HISTORY_SIZE } from '@little-forest/shared';
import { ChatRateLimiter, SocialHistory } from './socialSystem';

function limiter() {
  let now = 1_000_000;
  const l = new ChatRateLimiter(() => now);
  return { l, advance: (ms: number) => (now += ms) };
}

describe('ChatRateLimiter (도배 방지)', () => {
  it(`연달아 보내면 처음 ${CHAT_BURST}개 남짓만 통과하고 그 뒤는 거부`, () => {
    const { l, advance } = limiter();
    const results = [];
    for (let i = 0; i < 10; i++) {
      results.push(l.check('u', `메시지 ${i}`));
      advance(CHAT_MIN_INTERVAL_MS);
    }
    const accepted = results.filter((r) => r.ok).length;
    // 0.4초 간격이면 그 사이 조금씩 회복되므로 4~5개
    expect(accepted).toBeGreaterThanOrEqual(CHAT_BURST);
    expect(accepted).toBeLessThanOrEqual(CHAT_BURST + 2);
    const firstRejected = results.find((r) => !r.ok);
    expect(firstRejected && !firstRejected.ok && firstRejected.retryInMs).toBeGreaterThan(0);
  });

  it('막힌 뒤에도 시간이 지나면 다시 보낼 수 있다', () => {
    const { l, advance } = limiter();
    let i = 0;
    while (l.check('u', `m${i++}`).ok) advance(CHAT_MIN_INTERVAL_MS);
    advance(CHAT_REFILL_MS);
    expect(l.check('u', 'y').ok).toBe(true);
  });

  it('너무 빠른 연타는 거부', () => {
    const { l, advance } = limiter();
    expect(l.check('u', 'a').ok).toBe(true);
    advance(CHAT_MIN_INTERVAL_MS / 2);
    expect(l.check('u', 'b').ok).toBe(false);
  });

  it('같은 말 반복은 일정 시간 동안 거부 (대소문자 무시)', () => {
    const { l, advance } = limiter();
    expect(l.check('u', 'Hello').ok).toBe(true);
    advance(CHAT_REFILL_MS * 2);
    expect(l.check('u', 'hello').ok).toBe(false);
    advance(CHAT_DUPLICATE_WINDOW_MS);
    expect(l.check('u', 'hello').ok).toBe(true);
  });

  it('사람마다 따로 센다', () => {
    const { l } = limiter();
    expect(l.check('a', 'hi').ok).toBe(true);
    expect(l.check('b', 'hi').ok).toBe(true);
  });
});

it('최근 기록은 정해진 개수만 남는다', () => {
  const h = new SocialHistory();
  for (let i = 0; i < SOCIAL_HISTORY_SIZE + 5; i++) {
    h.add({ kind: 'chat', userId: 'u', sessionId: 's', name: 'n', species: 'cat', colorId: 'calico', text: String(i) });
  }
  const recent = h.recent();
  expect(recent).toHaveLength(SOCIAL_HISTORY_SIZE);
  expect(recent[recent.length - 1].text).toBe(String(SOCIAL_HISTORY_SIZE + 4));
  expect(recent[0].id).toBe(6);
});
