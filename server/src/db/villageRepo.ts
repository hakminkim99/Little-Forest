/**
 * 마을·구성원·초대 DB 작업 (모두 supabase/migrations 의 lf_* 함수 호출).
 * 권한 검사(소유자인가, 구성원인가, 초대가 유효한가)는 SQL 함수 안에서 한 번 더 한다.
 */
import type { Db } from './db';

export type Fail = { ok: false; code: string };
export type Result<T> = ({ ok: true } & T) | Fail;

export type VillageRole = 'owner' | 'member';
export type InviteStatus = 'active' | 'expired' | 'revoked' | 'used_up';

export interface MyVillage {
  id: string;
  name: string;
  role: VillageRole;
}
export interface Me {
  userId: string;
  displayName: string;
  /** 캐릭터를 아직 안 만들었으면 null */
  character: { name: string; species: string; colorId: string } | null;
  lastSeenAt: string | null;
  villages: MyVillage[];
  canCreateVillage: boolean;
}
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

export function villageRepo(db: Db) {
  return {
    getMe: (userId: string, allowCreate: boolean) => db.rpc<Result<Me>>('lf_get_me', { p_user: userId, p_allow_create: allowCreate }),
    createVillage: (userId: string, name: string, allowCreate: boolean) =>
      db.rpc<Result<{ villageId: string; name: string }>>('lf_create_village', { p_user: userId, p_name: name, p_allow_create: allowCreate }),
    checkMembership: (userId: string, villageId: string) =>
      db.rpc<Result<{ role: VillageRole; displayName: string }>>('lf_check_membership', { p_user: userId, p_village: villageId }),
    createInvite: (userId: string, villageId: string, tokenHash: string, label: string, expiresAt: Date, maxUses: number) =>
      db.rpc<Result<{ inviteId: string; expiresAt: string; maxUses: number }>>('lf_create_invite', {
        p_user: userId,
        p_village: villageId,
        p_token_hash: tokenHash,
        p_label: label,
        p_expires_at: expiresAt.toISOString(),
        p_max_uses: maxUses,
      }),
    listInvites: (userId: string, villageId: string) =>
      db.rpc<Result<{ invites: InviteRow[] }>>('lf_list_invites', { p_user: userId, p_village: villageId }),
    revokeInvite: (userId: string, villageId: string, inviteId: string) =>
      db.rpc<Result<object>>('lf_revoke_invite', { p_user: userId, p_village: villageId, p_invite: inviteId }),
    peekInvite: (tokenHash: string) =>
      db.rpc<Result<{ villageName: string; expiresAt: string; remainingUses: number; status: InviteStatus }>>('lf_peek_invite', {
        p_token_hash: tokenHash,
      }),
    redeemInvite: (userId: string, tokenHash: string) =>
      db.rpc<Result<{ villageId: string; villageName: string; alreadyMember: boolean }>>('lf_redeem_invite', {
        p_user: userId,
        p_token_hash: tokenHash,
      }),
    listMembers: (userId: string, villageId: string) =>
      db.rpc<Result<{ members: MemberRow[] }>>('lf_list_members', { p_user: userId, p_village: villageId }),
    removeMember: (userId: string, villageId: string, targetId: string) =>
      db.rpc<Result<object>>('lf_remove_member', { p_user: userId, p_village: villageId, p_target: targetId }),
  };
}

export type VillageRepo = ReturnType<typeof villageRepo>;
