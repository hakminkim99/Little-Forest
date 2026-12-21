/**
 * 채팅·인사 규칙 — 클라(보내기 전 미리 검사)와 서버(최종 판단)가 함께 쓴다.
 */

/** 채팅 한 줄 최대 글자 수 (이모지도 1글자로 셈) */
export const CHAT_MAX_LENGTH = 80;
/** 도배 방지: 잠깐 사이에 연달아 보낼 수 있는 개수, 그 뒤로는 이 간격마다 1개씩 회복 */
export const CHAT_BURST = 4;
export const CHAT_REFILL_MS = 1500;
/** 연달아 보낼 때 최소 간격 */
export const CHAT_MIN_INTERVAL_MS = 400;
/** 같은 말을 다시 보낼 수 있을 때까지 */
export const CHAT_DUPLICATE_WINDOW_MS = 8000;
/** 입장할 때 보여 줄 최근 기록 수 */
export const SOCIAL_HISTORY_SIZE = 30;

/** 인사할 수 있는 거리 (서버 기준). 클라는 조금 더 가까울 때 버튼을 보여 준다 */
export const GREET_RANGE = 3;
export const GREET_PROMPT_RANGE = 2.6;
export const GREET_COOLDOWN_MS = 2500;

export type ChatCheck = { ok: true; text: string } | { ok: false; reason: string };

/**
 * 채팅 글 다듬기: 보이지 않는 제어 문자 제거, 연속 공백 하나로, 앞뒤 공백 제거.
 * (화면에는 React 가 글자 그대로 표시하므로 HTML 이 실행될 걱정은 없다)
 */
export function sanitizeChatText(raw: unknown): ChatCheck {
  if (typeof raw !== 'string') return { ok: false, reason: '메시지 형식이 올바르지 않아요.' };
  const text = raw
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length === 0) return { ok: false, reason: '빈 메시지는 보낼 수 없어요.' };
  if (Array.from(text).length > CHAT_MAX_LENGTH) return { ok: false, reason: `메시지는 ${CHAT_MAX_LENGTH}글자까지 보낼 수 있어요.` };
  return { ok: true, text };
}

/** 글자 수 (이모지 1개 = 1글자) */
export function chatLength(text: string): number {
  return Array.from(text).length;
}

// ───────────── 업데이트 23-B: 욕 거르기 (화면에도 필요한 것만 — 욕 단어 목록은 서버에만 있다) ─────────────

/** 욕을 바꿔 보여 줄 귀여운 숲 낱말. 바꿀 곳마다 서버가 무작위로 하나 고른다 */
export const PROFANITY_REPLACEMENTS = [
  '도토리',
  '버섯',
  '말랑말랑',
  '뽀송뽀송',
  '몽글몽글',
  '보들보들',
  '살랑살랑',
  '데굴데굴',
  '폭신폭신',
  '반짝반짝',
  '솜사탕',
  '꿀단지',
  '민들레',
  '클로버',
  '나뭇잎',
  '조약돌',
  '무지개',
  '구름빵',
  '딸기우유',
  '두근두근',
] as const;

/** 이름에 쓸 수 없는 말이 있을 때 */
export const BAD_NAME_TEXT = '그 이름은 쓸 수 없어요. 다른 이름을 지어 주세요 🙂';

/** 저장된 캐릭터 이름에 쓸 수 없는 말이 있으면 다른 사람에게 대신 보여 줄 이름 */
export const SAFE_NAME = '숲 친구';
