/**
 * 로그인 토큰(Supabase Auth 가 발급한 JWT) 검증.
 * - 서명: Supabase 프로젝트의 공개키(JWKS)로 확인 → 위조 토큰 거부
 * - 발급자(iss)·대상(aud='authenticated')·만료(exp) 확인
 * 예전 방식(HS256 공유 비밀) 프로젝트는 JWKS 로 확인할 수 없으므로 Supabase Auth 에 직접 물어본다.
 */
import { createRemoteJWKSet, decodeProtectedHeader, jwtVerify, type JWTVerifyGetKey } from 'jose';

export interface VerifiedUser {
  userId: string;
  email: string | null;
}

export class InvalidTokenError extends Error {}

export type TokenVerifier = (token: string | undefined | null) => Promise<VerifiedUser>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createTokenVerifier(options: {
  issuer: string;
  /** 공개키 묶음 (로컬·테스트) — 없으면 `${issuer}/.well-known/jwks.json` 에서 가져온다 */
  keys?: JWTVerifyGetKey;
  /** HS256 토큰일 때 Supabase Auth 에 확인 요청할 키 (서버 전용) */
  apiKey?: string;
}): TokenVerifier {
  const keys = options.keys ?? createRemoteJWKSet(new URL(`${options.issuer}/.well-known/jwks.json`));
  return async (token) => {
    if (!token || typeof token !== 'string' || token.length > 4096) throw new InvalidTokenError('로그인이 필요해요.');
    let alg: string | undefined;
    try {
      alg = decodeProtectedHeader(token).alg;
    } catch {
      throw new InvalidTokenError('로그인 정보가 올바르지 않아요.');
    }
    if (alg === 'HS256') {
      if (!options.apiKey) throw new InvalidTokenError('로그인 정보가 올바르지 않아요.');
      return verifyWithAuthServer(options.issuer, options.apiKey, token);
    }
    try {
      const { payload } = await jwtVerify(token, keys, {
        issuer: options.issuer,
        audience: 'authenticated',
        algorithms: ['ES256', 'RS256', 'EdDSA'],
      });
      if (typeof payload.sub !== 'string' || !UUID.test(payload.sub) || payload.role !== 'authenticated') {
        throw new InvalidTokenError('로그인 정보가 올바르지 않아요.');
      }
      return { userId: payload.sub, email: typeof payload.email === 'string' ? payload.email : null };
    } catch (e) {
      if (e instanceof InvalidTokenError) throw e;
      throw new InvalidTokenError('로그인이 만료되었거나 올바르지 않아요. 다시 로그인해 주세요.');
    }
  };
}

async function verifyWithAuthServer(issuer: string, apiKey: string, token: string): Promise<VerifiedUser> {
  const res = await fetch(`${issuer}/user`, { headers: { apikey: apiKey, Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new InvalidTokenError('로그인이 만료되었거나 올바르지 않아요. 다시 로그인해 주세요.');
  const user = (await res.json()) as { id?: string; email?: string };
  if (!user.id || !UUID.test(user.id)) throw new InvalidTokenError('로그인 정보가 올바르지 않아요.');
  return { userId: user.id, email: user.email ?? null };
}
