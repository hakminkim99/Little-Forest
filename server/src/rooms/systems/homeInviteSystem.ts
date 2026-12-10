/**
 * 개인 집 초대 상태 (개인 집 시스템 4-6단계) — 서버 메모리에만 있다. DB·방 상태(schema)에는 넣지 않는다.
 *
 * - 초대 = 주인(인증된 userId + 그 연결 sessionId) → 대상(인증된 userId + 그 연결 sessionId).
 *   누가 주인인지·누가 대상인지, 주인이 정말 자기 집에 있는지 등 "방 상태" 검사는 VillageRoom 이 끝낸 뒤에 부른다.
 *   이 클래스는 초대 목록·제한(정원·쿨다운)·만료 타이머·당사자에게만 가는 알림을 맡는다.
 * - inviteId 는 암호학적으로 안전한 무작위 값 (node:crypto). 알림에는 inviteId·이름·만료 시각만 넣는다.
 * - 활성 초대 = pending(대기) + accepted(수락했지만 아직 안 들어옴). 거절·취소·만료되면 목록에서 빼고 슬롯을 돌려준다.
 * - 4-7단계: 손님 슬롯 = 방문 중 손님 수(VillageRoom 이 넘겨줌) + 활성 초대 수 ≤ maxGuests.
 *   입장에 쓰인 초대는 consume 으로 목록에서 빠진다 (그 자리를 방문 중 손님 한 명이 이어받는다 — 합계는 그대로).
 * - 끝난 초대는 잠깐(ended) 기억해 두었다가, 당사자가 다시 수락하려 하면 "만료됨/이미 처리됨"으로 답한다
 *   (당사자가 아닌 사람에게는 언제나 "초대 없음").
 * - 방이 닫히면(dispose) 타이머와 목록을 모두 지운다 → 서버가 다시 켜지면 초대는 없다.
 */
import { randomBytes } from 'node:crypto';
import {
  EVENT,
  type HomeInviteActiveStatus,
  type HomeInviteCode,
  type HomeInviteEndStatus,
  type HomeInviteEvent,
  type HomeInvitePolicy,
  type HomeInviteResultEvent,
  type HomeInviteUpdateEvent,
} from '@little-forest/shared';

/** 초대의 한쪽 (서버가 실제 연결과 인증 정보로 확인한 값만 넣는다) */
export interface InviteParty {
  userId: string;
  sessionId: string;
  name: string;
}

export interface HomeInvite {
  id: string;
  owner: InviteParty;
  target: InviteParty;
  createdAt: number;
  expiresAt: number;
  status: HomeInviteActiveStatus;
}

export interface HomeInviteDeps {
  now(): number;
  setTimeout(fn: () => void, ms: number): { clear(): void };
  /** 정책은 부를 때마다 읽는다 (테스트에서 바꿀 수 있게) */
  policy(): HomeInvitePolicy;
  /** 그 연결 하나에만 보낸다 (없거나 끊긴 연결이면 보내지 않는다) */
  send(sessionId: string, type: string, payload: unknown): void;
  /** 테스트용. 없으면 node:crypto 의 무작위 값 */
  newId?(): string;
}

export type InviteLookup = { ok: true; invite: HomeInvite } | { ok: false; code: HomeInviteCode };

/** 끝난 초대를 기억해 두는 최대 개수 (오래된 것부터 버린다) */
const ENDED_MEMORY = 500;

export class HomeInviteSystem {
  private invites = new Map<string, HomeInvite>();
  private timers = new Map<string, { clear(): void }>();
  /** inviteId → 끝난 이유·당사자·시각 (재수락 시 알맞은 답을 주려고) */
  private ended = new Map<string, { status: HomeInviteEndStatus | 'used'; ownerUserId: string; targetUserId: string; at: number }>();
  /** 주인 userId → 마지막 초대 시각 */
  private lastSendAt = new Map<string, number>();
  /** `${주인 userId}|${대상 userId}` → 마지막 초대 시각 */
  private lastPairAt = new Map<string, number>();

  constructor(private deps: HomeInviteDeps) {}

  /** 지금 활성 초대 수 (테스트·4-7단계 정원 계산용) */
  get size(): number {
    return this.invites.size;
  }

  get(inviteId: string): HomeInvite | undefined {
    return this.invites.get(inviteId);
  }

  /** 이 주인의 활성 초대 (대기 + 수락) */
  ownedBy(ownerUserId: string): HomeInvite[] {
    return [...this.invites.values()].filter((i) => i.owner.userId === ownerUserId);
  }

  /**
   * 재접속한 주인에게 다시 알려 줄 초대 (4-9단계): 이 주인이 "바로 이 연결"로 보낸, 아직 대기 중인 초대만.
   * 다른 창(새 sessionId)으로 넘어간 경우는 넘어갈 때 이미 모두 취소되므로 여기서 나오지 않는다.
   */
  pendingSentBy(ownerUserId: string, ownerSessionId: string): HomeInvite[] {
    const now = this.deps.now();
    return [...this.invites.values()].filter(
      (i) => i.owner.userId === ownerUserId && i.owner.sessionId === ownerSessionId && i.status === 'pending' && now < i.expiresAt,
    );
  }

  /** 이 사람이 받은 활성 초대 (누가 보냈든 한 사람에게 하나뿐) */
  activeFor(targetUserId: string): HomeInvite | undefined {
    return [...this.invites.values()].find((i) => i.target.userId === targetUserId);
  }

  /**
   * 새 초대. 부르기 전에 VillageRoom 이 주인·대상의 연결·인증·장소를 확인한다.
   * 여기서는 중복·정원·쿨다운만 본다. 성공하면 대상에게 HOME_INVITE, 주인에게 HOME_INVITE_RESULT 를 보낸다.
   */
  create(owner: InviteParty, target: InviteParty, visitors = 0): InviteLookup {
    const now = this.deps.now();
    const policy = this.deps.policy();
    this.prune(now, policy);
    if (this.activeFor(target.userId)) return { ok: false, code: 'already_invited' };
    // 손님 슬롯: 방문 중인 손님 + 활성 초대(대기 + 수락)
    if (visitors + this.ownedBy(owner.userId).length >= policy.maxGuests) return { ok: false, code: 'invite_limit' };
    const lastSend = this.lastSendAt.get(owner.userId);
    if (lastSend !== undefined && now - lastSend < policy.sendCooldownMs) return { ok: false, code: 'cooldown' };
    const lastPair = this.lastPairAt.get(pairKey(owner.userId, target.userId));
    if (lastPair !== undefined && now - lastPair < policy.repeatCooldownMs) return { ok: false, code: 'cooldown' };

    const id = this.newId();
    const invite: HomeInvite = { id, owner: { ...owner }, target: { ...target }, createdAt: now, expiresAt: now + policy.ttlMs, status: 'pending' };
    this.invites.set(id, invite);
    this.lastSendAt.set(owner.userId, now);
    this.lastPairAt.set(pairKey(owner.userId, target.userId), now);
    this.timers.set(id, this.deps.setTimeout(() => this.expire(id, invite), policy.ttlMs));

    this.deps.send(target.sessionId, EVENT.HOME_INVITE, { inviteId: id, fromName: owner.name, expiresAt: invite.expiresAt } satisfies HomeInviteEvent);
    this.deps.send(owner.sessionId, EVENT.HOME_INVITE_RESULT, {
      ok: true,
      action: 'invite',
      inviteId: id,
      status: 'pending',
      expiresAt: invite.expiresAt,
      targetName: target.name,
    } satisfies HomeInviteResultEvent);
    return { ok: true, invite };
  }

  /**
   * 초대 찾기 + 요청한 사람이 그 초대의 당사자인지.
   * role: 'target' = 받은 사람만(수락·거절), 'owner' = 보낸 사람만(취소). userId 와 sessionId 가 모두 맞아야 한다
   * (같은 계정이라도 다른 연결 — 예전 창 — 이면 안 된다).
   * 시간이 지났으면 타이머를 기다리지 않고 여기서 만료시킨다.
   */
  find(inviteId: string, caller: { userId: string; sessionId: string }, role: 'target' | 'owner'): InviteLookup {
    let invite = this.invites.get(inviteId);
    if (invite && this.deps.now() >= invite.expiresAt) {
      this.expire(inviteId, invite);
      invite = undefined;
    }
    if (!invite) {
      const ended = this.ended.get(inviteId);
      if (ended && (ended.ownerUserId === caller.userId || ended.targetUserId === caller.userId)) {
        return { ok: false, code: ended.status === 'expired' ? 'invite_expired' : 'already_handled' };
      }
      return { ok: false, code: 'invite_not_found' };
    }
    const party = role === 'target' ? invite.target : invite.owner;
    if (party.userId !== caller.userId || party.sessionId !== caller.sessionId) {
      return { ok: false, code: role === 'target' ? 'not_invitee' : 'not_inviter' };
    }
    return { ok: true, invite };
  }

  /**
   * 수락 (VillageRoom 이 주인이 아직 집에 있는지·대상이 마을에 있는지 확인한 뒤).
   * 아직 집으로 옮기지 않는다 — accepted 로 바꾸고 만료 시각은 그대로 둔다 (4-7단계가 입장 권한으로 쓴다).
   * 이미 수락한 초대면 아무것도 바꾸지 않고 already_handled.
   */
  accept(invite: HomeInvite): { ok: true } | { ok: false; code: HomeInviteCode } {
    if (this.invites.get(invite.id) !== invite) return { ok: false, code: 'invite_not_found' };
    if (invite.status !== 'pending') return { ok: false, code: 'already_handled' };
    invite.status = 'accepted';
    this.deps.send(invite.target.sessionId, EVENT.HOME_INVITE_RESULT, {
      ok: true,
      action: 'accept',
      inviteId: invite.id,
      status: 'accepted',
      expiresAt: invite.expiresAt,
    } satisfies HomeInviteResultEvent);
    this.update(invite.owner, invite.id, 'accepted', `${invite.target.name} 님이 초대를 수락했어요.`);
    return { ok: true };
  }

  /**
   * 입장에 쓰기 (4-7단계): 초대를 목록에서 빼고(다시 쓸 수 없음) 대상에게 수락 결과, 주인에게 알림.
   * VillageRoom 이 입장 검사를 모두 끝내고 실제로 집 안으로 옮긴 것과 같은 동기 구간에서 부른다.
   */
  consume(invite: HomeInvite): boolean {
    if (this.invites.get(invite.id) !== invite) return false;
    this.end(invite, 'used');
    this.deps.send(invite.target.sessionId, EVENT.HOME_INVITE_RESULT, {
      ok: true,
      action: 'accept',
      inviteId: invite.id,
      status: 'accepted',
      expiresAt: invite.expiresAt,
    } satisfies HomeInviteResultEvent);
    this.update(invite.owner, invite.id, 'accepted', `${invite.target.name} 님이 놀러 왔어요.`);
    return true;
  }

  /** 대상의 거절(대기 중) 또는 수락 철회(수락 후, 아직 안 들어옴) */
  decline(invite: HomeInvite): void {
    if (this.invites.get(invite.id) !== invite) return;
    const status: HomeInviteEndStatus = invite.status === 'accepted' ? 'withdrawn' : 'declined';
    this.end(invite, status);
    this.deps.send(invite.target.sessionId, EVENT.HOME_INVITE_RESULT, {
      ok: true,
      action: 'decline',
      inviteId: invite.id,
      status,
      expiresAt: invite.expiresAt,
    } satisfies HomeInviteResultEvent);
    const message = status === 'withdrawn' ? `${invite.target.name} 님이 수락을 취소했어요.` : `${invite.target.name} 님이 초대를 거절했어요.`;
    this.update(invite.owner, invite.id, status, message);
  }

  /** 주인의 취소 (대기 중이든 수락됐든, 들어오기 전이면) */
  cancel(invite: HomeInvite): void {
    if (this.invites.get(invite.id) !== invite) return;
    this.end(invite, 'cancelled');
    this.deps.send(invite.owner.sessionId, EVENT.HOME_INVITE_RESULT, {
      ok: true,
      action: 'cancel',
      inviteId: invite.id,
      status: 'cancelled',
      expiresAt: invite.expiresAt,
    } satisfies HomeInviteResultEvent);
    this.update(invite.target, invite.id, 'cancelled', `${invite.owner.name} 님이 초대를 취소했어요.`);
  }

  /**
   * 주인이 집에서 나왔거나 마을을 떠났을 때: 그 사람이 보낸 초대를 모두 취소하고 대상에게 알린다.
   * 주인이 잠깐 끊긴 동안(재접속 대기)에는 부르지 않는다 — 초대는 만료 시각까지 남는다.
   */
  cancelOwnedBy(ownerUserId: string, message: (owner: InviteParty) => string): number {
    const list = this.ownedBy(ownerUserId);
    for (const invite of list) {
      this.end(invite, 'cancelled');
      this.update(invite.target, invite.id, 'cancelled', message(invite.owner));
    }
    return list.length;
  }

  /**
   * 이 연결이 더는 초대를 쓸 수 없을 때 (끊김·떠남·다른 창으로 넘어감).
   * roles: 'target' = 이 연결이 받은 초대만, 'any' = 보낸 것도.
   * 남은 쪽에게 취소를 알린다. 예전 sessionId 로 남은 초대는 하나도 없게 된다.
   */
  dropSession(sessionId: string, roles: 'target' | 'any'): number {
    const list = [...this.invites.values()].filter((i) => i.target.sessionId === sessionId || (roles === 'any' && i.owner.sessionId === sessionId));
    for (const invite of list) {
      this.end(invite, 'cancelled');
      if (invite.target.sessionId === sessionId) {
        this.update(invite.owner, invite.id, 'cancelled', `${invite.target.name} 님이 자리를 비워 초대가 취소되었어요.`);
      } else {
        this.update(invite.target, invite.id, 'cancelled', `${invite.owner.name} 님이 자리를 비워 초대가 취소되었어요.`);
      }
    }
    return list.length;
  }

  /** 방이 닫힐 때: 타이머와 기록을 모두 지운다 (알림은 보내지 않는다 — 모두 나가는 중) */
  dispose(): void {
    for (const t of this.timers.values()) t.clear();
    this.timers.clear();
    this.invites.clear();
    this.ended.clear();
    this.lastSendAt.clear();
    this.lastPairAt.clear();
  }

  // ───────────── 내부 ─────────────

  /** 만료: 같은 초대 객체가 아직 목록에 있을 때만 (이미 끝난 초대를 타이머가 다시 처리하지 않게) */
  private expire(id: string, invite: HomeInvite): void {
    if (this.invites.get(id) !== invite) return;
    this.end(invite, 'expired');
    this.update(invite.owner, id, 'expired', `${invite.target.name} 님에게 보낸 초대가 만료되었어요.`);
    this.update(invite.target, id, 'expired', `${invite.owner.name} 님의 초대가 만료되었어요.`);
  }

  private end(invite: HomeInvite, status: HomeInviteEndStatus | 'used'): void {
    this.timers.get(invite.id)?.clear();
    this.timers.delete(invite.id);
    this.invites.delete(invite.id);
    this.ended.set(invite.id, { status, ownerUserId: invite.owner.userId, targetUserId: invite.target.userId, at: this.deps.now() });
    while (this.ended.size > ENDED_MEMORY) this.ended.delete(this.ended.keys().next().value!);
  }

  private update(to: InviteParty, inviteId: string, status: HomeInviteUpdateEvent['status'], message: string): void {
    this.deps.send(to.sessionId, EVENT.HOME_INVITE_UPDATE, { inviteId, status, message } satisfies HomeInviteUpdateEvent);
  }

  /** 오래된 쿨다운·끝난 초대 기록 정리 */
  private prune(now: number, policy: HomeInvitePolicy): void {
    for (const [k, at] of this.lastSendAt) if (now - at >= policy.sendCooldownMs) this.lastSendAt.delete(k);
    for (const [k, at] of this.lastPairAt) if (now - at >= policy.repeatCooldownMs) this.lastPairAt.delete(k);
    const keepEnded = Math.max(policy.ttlMs, policy.repeatCooldownMs) * 2;
    for (const [k, e] of this.ended) if (now - e.at >= keepEnded) this.ended.delete(k);
  }

  private newId(): string {
    for (;;) {
      const id = this.deps.newId ? this.deps.newId() : randomBytes(18).toString('base64url');
      if (!this.invites.has(id) && !this.ended.has(id)) return id;
    }
  }
}

function pairKey(ownerUserId: string, targetUserId: string): string {
  return `${ownerUserId}|${targetUserId}`;
}
