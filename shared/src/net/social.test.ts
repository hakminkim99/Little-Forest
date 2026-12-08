import { describe, expect, it } from 'vitest';
import { CHAT_MAX_LENGTH, chatLength, sanitizeChatText } from './social';

describe('sanitizeChatText', () => {
  it('앞뒤 공백·연속 공백·제어 문자를 정리한다', () => {
    expect(sanitizeChatText('  안녕\n\n  반가워\u0000요​  ')).toEqual({ ok: true, text: '안녕 반가워 요' });
  });
  it('빈 메시지와 문자열이 아닌 값은 거부', () => {
    expect(sanitizeChatText('   ').ok).toBe(false);
    expect(sanitizeChatText(42).ok).toBe(false);
  });
  it(`${CHAT_MAX_LENGTH}글자까지 허용, 이모지는 1글자로 센다`, () => {
    expect(sanitizeChatText('가'.repeat(CHAT_MAX_LENGTH)).ok).toBe(true);
    expect(sanitizeChatText('가'.repeat(CHAT_MAX_LENGTH + 1)).ok).toBe(false);
    expect(chatLength('🌸🌸')).toBe(2);
    expect(sanitizeChatText('🌸'.repeat(CHAT_MAX_LENGTH)).ok).toBe(true);
  });
  it('HTML 은 글자 그대로 남는다 (화면은 React 가 글자로만 표시)', () => {
    expect(sanitizeChatText('<b>hi</b>')).toEqual({ ok: true, text: '<b>hi</b>' });
  });
});
