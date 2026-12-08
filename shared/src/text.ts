/**
 * 한국어 조사 붙이기: 앞 글자에 받침이 있는지 보고 "을/를", "이/가", "와/과", "은/는" 을 고른다.
 * 예) withJosa('송사리', '을/를') → '송사리를', withJosa('곰돌', '와/과') → '곰돌과'
 */
export type Josa = '을/를' | '이/가' | '와/과' | '은/는';

export function hasBatchim(word: string): boolean {
  const last = word.trim().slice(-1);
  const code = last.charCodeAt(0) - 0xac00;
  if (code < 0 || code > 11171) return false; // 한글이 아니면 받침 없음으로
  return code % 28 !== 0;
}

/** [받침이 있을 때, 없을 때] — "와/과"는 순서가 반대라서 표로 정해 둔다 */
const FORMS: Record<Josa, readonly [string, string]> = {
  '을/를': ['을', '를'],
  '이/가': ['이', '가'],
  '와/과': ['과', '와'],
  '은/는': ['은', '는'],
};

export function withJosa(word: string, josa: Josa): string {
  const [withFinal, withoutFinal] = FORMS[josa];
  return word + (hasBatchim(word) ? withFinal : withoutFinal);
}
