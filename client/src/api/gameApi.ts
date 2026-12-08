/**
 * 게임 서버 REST API. 로그인 토큰을 붙여 보내고, 권한 판단은 전부 서버가 한다.
 */
import type { AvatarAppearance, PlayerSettings, VillageInfoEvent, VillageSettings } from '@little-forest/shared';
import { getAccessToken } from '../auth/supabaseClient';
import { GAME_SERVER_URL } from '../net/config';

export type VillageRole = 'owner' | 'member';
export interface MyVillage {
  id: string;
  name: string;
  role: VillageRole;
}
export interface Me {
  userId: string;
  email: string | null;
  displayName: string;
  /** 캐릭터를 아직 안 만들었으면 null (DB 에 저장된 값) */
  character: AvatarAppearance | null;
  lastSeenAt: string | null;
  villages: MyVillage[];
  canCreateVillage: boolean;
}
export type InviteStatus = 'active' | 'expired' | 'revoked' | 'used_up';
export interface InviteRow {
  id: string;
  label: string;
  createdAt: string;
  expiresAt: string;
  maxUses: number;
  useCount: number;
  revokedAt: string | null;
  status: InviteStatus;
}
export interface MemberRow {
  userId: string;
  displayName: string;
  role: VillageRole;
  joinedAt: string;
}
export interface InvitePeek {
  villageName: string;
  status: InviteStatus;
  expiresAt: string;
  remainingUses: number;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
    /** 서버가 함께 보낸 값 (예: 설정 충돌 시 최신 설정) */
    readonly body: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown, auth = true): Promise<T> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (auth) {
    const token = await getAccessToken();
    if (!token) throw new ApiError('로그인이 필요해요.', 401, 'unauthorized');
    headers.authorization = `Bearer ${token}`;
  }
  let res: Response;
  try {
    res = await fetch(`${GAME_SERVER_URL}/api${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError('게임 서버에 연결할 수 없어요.', 0, 'network');
  }
  const json = (await res.json().catch(() => ({}))) as { error?: string; code?: string } & T;
  if (!res.ok) throw new ApiError(json.error ?? '요청을 처리할 수 없어요.', res.status, json.code ?? 'error', json as Record<string, unknown>);
  return json;
}

export const gameApi = {
  me: () => request<Me>('GET', '/me'),
  saveCharacter: (character: AvatarAppearance) => request<{ character: AvatarAppearance }>('PUT', '/me/character', character),
  /** 409(code=conflict) 이면 err.body 에 최신 settings/settingsVersion */
  saveSettings: (settings: PlayerSettings, version: number) =>
    request<{ settings: PlayerSettings; settingsVersion: number }>('PUT', '/me/settings', { settings, version }),
  updateVillage: (villageId: string, name: string, settings: VillageSettings) =>
    request<VillageInfoEvent>('PATCH', `/villages/${villageId}`, { name, settings }),
  createVillage: (name: string) => request<{ villageId: string; name: string }>('POST', '/villages', { name }),
  peekInvite: (token: string) => request<InvitePeek>('POST', '/invites/peek', { token }, false),
  redeemInvite: (token: string) =>
    request<{ villageId: string; villageName: string; alreadyMember: boolean }>('POST', '/invites/redeem', { token }),
  listInvites: (villageId: string) => request<{ invites: InviteRow[] }>('GET', `/villages/${villageId}/invites`),
  createInvite: (villageId: string, input: { label: string; expiresInHours: number; maxUses: number }) =>
    request<{ inviteId: string; url: string; expiresAt: string; maxUses: number }>('POST', `/villages/${villageId}/invites`, input),
  revokeInvite: (villageId: string, inviteId: string) => request<{ ok: true }>('DELETE', `/villages/${villageId}/invites/${inviteId}`),
  listMembers: (villageId: string) => request<{ members: MemberRow[] }>('GET', `/villages/${villageId}/members`),
  removeMember: (villageId: string, userId: string) => request<{ ok: true }>('DELETE', `/villages/${villageId}/members/${userId}`),
};
