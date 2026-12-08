/**
 * 초대 토큰: 32바이트(256비트) 암호학적 난수 → URL 에 넣기 좋은 base64url 43글자.
 * DB 에는 SHA-256 해시만 저장한다. 원문은 만든 순간 관리자에게 한 번만 보여 준다.
 */
import { createHash, randomBytes } from 'node:crypto';

export const INVITE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function generateInviteToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashInviteToken(token) };
}

export function hashInviteToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}
