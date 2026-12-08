/**
 * 마을 입장 권한 검사 — "초대받은 사람만 그 마을 방에 들어온다"를 지키는 관문.
 * VillageRoom 의 static onAuth 가 매 입장마다(방을 찾거나 만들기 전에) 이 함수를 부른다.
 *  1) 로그인 토큰(JWT) 서명·만료 검증 → 검증된 userId
 *  2) DB 에서 (마을, 사용자) 구성원인지 확인
 * 여기서 거부되면 방에 들어올 수 없으므로 이동·채팅·감정 표현도 자동으로 구성원끼리만 오간다.
 */
import type { VillageRepo, VillageRole } from '../db/villageRepo';
import { InvalidTokenError, type TokenVerifier } from './tokenVerifier';

export interface AccessRequest {
  token: string | undefined;
  villageId: unknown;
}

export interface VerifiedAccess {
  userId: string;
  villageId: string;
  role: VillageRole;
}

export class AccessDeniedError extends Error {}

export type AccessVerifier = (request: AccessRequest) => Promise<VerifiedAccess>;

export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function createAccessVerifier(deps: { verifyToken: TokenVerifier; repo: VillageRepo }): AccessVerifier {
  return async ({ token, villageId }) => {
    if (typeof villageId !== 'string' || !UUID_PATTERN.test(villageId)) {
      throw new AccessDeniedError('마을 주소가 올바르지 않아요.');
    }
    let userId: string;
    try {
      ({ userId } = await deps.verifyToken(token));
    } catch (e) {
      if (e instanceof InvalidTokenError) throw new AccessDeniedError(e.message);
      throw e;
    }
    const membership = await deps.repo.checkMembership(userId, villageId);
    if (!membership.ok) throw new AccessDeniedError('이 마을에 초대받지 않았어요. 초대 링크로 먼저 가입해 주세요.');
    return { userId, villageId, role: membership.role };
  };
}
