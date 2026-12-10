/**
 * 집 초대 상태 (4-6단계) — 시계·타이머를 테스트가 직접 움직인다 (실제 서버 없이).
 * 방 상태 검사(주인이 집 안인지 등)는 VillageRoom 이 하고, 여기서는 목록·제한·만료·알림 대상만 본다.
 */
import { describe, expect, it } from 'vitest';
import { EVENT, HOME_INVITE_POLICY, type HomeInvitePolicy } from '@little-forest/shared';
import { HomeInviteSystem, type InviteParty } from './homeInviteSystem';

interface Sent {
  to: string;
  type: string;
  payload: any;
}

function setup(policy: Partial<HomeInvitePolicy> = {}) {
  let now = 1_000_000;
  const timers: { at: number; fn: () => void; cleared: boolean }[] = [];
  const sent: Sent[] = [];
  const p: HomeInvitePolicy = { ...HOME_INVITE_POLICY, sendCooldownMs: 0, repeatCooldownMs: 0, ...policy };
  const sys = new HomeInviteSystem({
    now: () => now,
    setTimeout: (fn, ms) => {
      const t = { at: now + ms, fn, cleared: false };
      timers.push(t);
      return { clear: () => (t.cleared = true) };
    },
    policy: () => p,
    send: (to, type, payload) => sent.push({ to, type, payload }),
  });
  const advance = (ms: number) => {
    now += ms;
    for (const t of timers) if (!t.cleared && t.at <= now) (t.cleared = true), t.fn();
  };
  const liveTimers = () => timers.filter((t) => !t.cleared).length;
  return { sys, sent, advance, liveTimers, policy: p };
}

const party = (n: number): InviteParty => ({ userId: `user-${n}`, sessionId: `sess-${n}`, name: `이름${n}` });
const A = party(1);
const B = party(2);
const C = party(3);
const asCaller = (p: InviteParty) => ({ userId: p.userId, sessionId: p.sessionId });

describe('초대 만들기', () => {
  it('대상에게는 HOME_INVITE(inviteId·이름·만료 시각만), 주인에게는 결과. 다른 사람에게는 아무것도 없다', () => {
    const { sys, sent } = setup();
    const r = sys.create(A, B);
    expect(r.ok).toBe(true);
    const invite = r.ok ? r.invite : null!;
    expect(invite.status).toBe('pending');
    expect(invite.expiresAt - invite.createdAt).toBe(HOME_INVITE_POLICY.ttlMs);
    expect(sent.map((s) => [s.to, s.type])).toEqual([
      [B.sessionId, EVENT.HOME_INVITE],
      [A.sessionId, EVENT.HOME_INVITE_RESULT],
    ]);
    expect(Object.keys(sent[0].payload).sort()).toEqual(['expiresAt', 'fromName', 'inviteId']);
    expect(sent[0].payload).toEqual({ inviteId: invite.id, fromName: A.name, expiresAt: invite.expiresAt });
    expect(JSON.stringify(sent[0].payload)).not.toContain(A.userId);
    expect(sent[1].payload).toMatchObject({ ok: true, action: 'invite', inviteId: invite.id, status: 'pending', targetName: B.name });
    expect(sent.some((s) => s.to === C.sessionId)).toBe(false);
  });

  it('inviteId 는 추측하기 어려운 무작위 값 (24글자 base64url, 매번 다름)', () => {
    const { sys } = setup();
    const ids = new Set<string>();
    for (let i = 0; i < 50; i++) {
      const owner = party(100 + i);
      const r = sys.create(owner, party(200 + i));
      expect(r.ok).toBe(true);
      if (r.ok) {
        expect(r.invite.id).toMatch(/^[A-Za-z0-9_-]{24}$/);
        ids.add(r.invite.id);
      }
    }
    expect(ids.size).toBe(50);
  });

  it('한 대상에게 활성 초대는 하나 (다른 주인이 보내도)', () => {
    const { sys } = setup();
    expect(sys.create(A, B).ok).toBe(true);
    expect(sys.create(A, B)).toEqual({ ok: false, code: 'already_invited' });
    expect(sys.create(C, B)).toEqual({ ok: false, code: 'already_invited' });
  });

  it('한 주인의 활성 초대는 최대 4개 — 수락된 초대도 슬롯을 차지한다', () => {
    const { sys } = setup();
    const invites = [2, 3, 4, 5].map((n) => {
      const r = sys.create(A, party(n));
      if (!r.ok) throw new Error(r.code);
      return r.invite;
    });
    expect(sys.accept(invites[0])).toEqual({ ok: true });
    expect(sys.create(A, party(6))).toEqual({ ok: false, code: 'invite_limit' });
    // 다른 주인은 따로 센다
    expect(sys.create(party(7), party(8)).ok).toBe(true);
  });

  it('연속 초대 쿨다운과 같은 대상 반복 쿨다운', () => {
    const { sys, advance } = setup({ sendCooldownMs: 1500, repeatCooldownMs: 10_000 });
    const r = sys.create(A, B);
    expect(sys.create(A, C)).toEqual({ ok: false, code: 'cooldown' });
    advance(1500);
    expect(sys.create(A, C).ok).toBe(true);
    if (r.ok) sys.cancel(r.invite);
    advance(1500);
    // B 에게는 10초가 지나야 다시
    expect(sys.create(A, B)).toEqual({ ok: false, code: 'cooldown' });
    advance(7000);
    expect(sys.create(A, B).ok).toBe(true);
  });
});

describe('슬롯 돌려받기', () => {
  for (const how of ['cancel', 'decline', 'expire'] as const) {
    it(`${how} 뒤에는 슬롯이 다시 생긴다`, () => {
      const { sys, advance, policy } = setup();
      const list = [2, 3, 4, 5].map((n) => sys.create(A, party(n)));
      const first = list[0].ok ? list[0].invite : null!;
      expect(sys.create(A, party(6))).toEqual({ ok: false, code: 'invite_limit' });
      if (how === 'cancel') sys.cancel(first);
      if (how === 'decline') sys.decline(first);
      if (how === 'expire') advance(policy.ttlMs);
      if (how === 'expire') {
        // 네 개가 모두 함께 만료된다
        expect(sys.size).toBe(0);
      } else {
        expect(sys.size).toBe(3);
      }
      expect(sys.create(A, party(6)).ok).toBe(true);
    });
  }
});

describe('찾기 (당사자 확인)', () => {
  it('대상 본인(userId + sessionId)만 수락·거절할 수 있고, 주인 본인만 취소할 수 있다', () => {
    const { sys } = setup();
    const r = sys.create(A, B);
    const id = r.ok ? r.invite.id : '';
    expect(sys.find(id, asCaller(B), 'target').ok).toBe(true);
    expect(sys.find(id, asCaller(C), 'target')).toEqual({ ok: false, code: 'not_invitee' });
    expect(sys.find(id, asCaller(A), 'target')).toEqual({ ok: false, code: 'not_invitee' });
    // 같은 계정이라도 다른 연결(예전 창 등)이면 안 된다
    expect(sys.find(id, { userId: B.userId, sessionId: 'other-session' }, 'target')).toEqual({ ok: false, code: 'not_invitee' });
    expect(sys.find(id, asCaller(A), 'owner').ok).toBe(true);
    expect(sys.find(id, asCaller(B), 'owner')).toEqual({ ok: false, code: 'not_inviter' });
    expect(sys.find(id, asCaller(C), 'owner')).toEqual({ ok: false, code: 'not_inviter' });
  });

  it('없는 id 는 invite_not_found', () => {
    const { sys } = setup();
    expect(sys.find('nope', asCaller(B), 'target')).toEqual({ ok: false, code: 'invite_not_found' });
  });

  it('끝난 초대: 당사자에게는 만료/이미 처리됨, 남에게는 그냥 없음', () => {
    const { sys, advance, policy } = setup();
    const r1 = sys.create(A, B);
    const expiredId = r1.ok ? r1.invite.id : '';
    advance(policy.ttlMs);
    expect(sys.find(expiredId, asCaller(B), 'target')).toEqual({ ok: false, code: 'invite_expired' });
    expect(sys.find(expiredId, asCaller(C), 'target')).toEqual({ ok: false, code: 'invite_not_found' });
    const r2 = sys.create(A, C);
    const cancelledId = r2.ok ? r2.invite.id : '';
    if (r2.ok) sys.cancel(r2.invite);
    expect(sys.find(cancelledId, asCaller(C), 'target')).toEqual({ ok: false, code: 'already_handled' });
    expect(sys.find(cancelledId, asCaller(B), 'target')).toEqual({ ok: false, code: 'invite_not_found' });
  });

  it('시간이 지났는데 타이머가 아직 안 돌았어도 찾는 순간 만료된다', () => {
    let now = 0;
    const sent: Sent[] = [];
    const sys = new HomeInviteSystem({
      now: () => now,
      setTimeout: () => ({ clear: () => undefined }), // 타이머가 끝내 돌지 않는 경우
      policy: () => ({ ...HOME_INVITE_POLICY }),
      send: (to, type, payload) => sent.push({ to, type, payload }),
    });
    const r = sys.create(A, B);
    now = HOME_INVITE_POLICY.ttlMs;
    expect(sys.find(r.ok ? r.invite.id : '', asCaller(B), 'target')).toEqual({ ok: false, code: 'invite_expired' });
    expect(sys.size).toBe(0);
    expect(sent.filter((s) => s.type === EVENT.HOME_INVITE_UPDATE).map((s) => [s.to, s.payload.status])).toEqual([
      [A.sessionId, 'expired'],
      [B.sessionId, 'expired'],
    ]);
  });
});

describe('수락·거절·취소·만료', () => {
  it('수락: accepted 로 바뀌고 만료 시각은 그대로, 대상에게 결과·주인에게 알림', () => {
    const { sys, sent } = setup();
    const r = sys.create(A, B);
    const invite = r.ok ? r.invite : null!;
    const expiresAt = invite.expiresAt;
    sent.length = 0;
    expect(sys.accept(invite)).toEqual({ ok: true });
    expect(invite.status).toBe('accepted');
    expect(invite.expiresAt).toBe(expiresAt);
    expect(sent.map((s) => [s.to, s.type, s.payload.status])).toEqual([
      [B.sessionId, EVENT.HOME_INVITE_RESULT, 'accepted'],
      [A.sessionId, EVENT.HOME_INVITE_UPDATE, 'accepted'],
    ]);
  });

  it('중복 수락은 already_handled — 상태도 알림도 바뀌지 않는다', () => {
    const { sys, sent } = setup();
    const r = sys.create(A, B);
    const invite = r.ok ? r.invite : null!;
    sys.accept(invite);
    const n = sent.length;
    expect(sys.accept(invite)).toEqual({ ok: false, code: 'already_handled' });
    expect(invite.status).toBe('accepted');
    expect(sent.length).toBe(n);
    expect(sys.size).toBe(1);
  });

  it('거절(대기 중) → declined, 수락 철회(수락 후) → withdrawn. 둘 다 목록에서 빠지고 주인에게 알림', () => {
    const { sys, sent } = setup();
    const r1 = sys.create(A, B);
    if (r1.ok) sys.decline(r1.invite);
    expect(sent.at(-2)).toMatchObject({ to: B.sessionId, type: EVENT.HOME_INVITE_RESULT, payload: { ok: true, action: 'decline', status: 'declined' } });
    expect(sent.at(-1)).toMatchObject({ to: A.sessionId, type: EVENT.HOME_INVITE_UPDATE, payload: { status: 'declined' } });
    const r2 = sys.create(A, C);
    if (r2.ok) {
      sys.accept(r2.invite);
      sys.decline(r2.invite);
    }
    expect(sent.at(-1)).toMatchObject({ to: A.sessionId, type: EVENT.HOME_INVITE_UPDATE, payload: { status: 'withdrawn' } });
    expect(sys.size).toBe(0);
  });

  it('주인 취소 (수락된 초대도) → 대상에게 알림, 다시 수락할 수 없다', () => {
    const { sys, sent } = setup();
    const r = sys.create(A, B);
    const invite = r.ok ? r.invite : null!;
    sys.accept(invite);
    sys.cancel(invite);
    expect(sent.at(-2)).toMatchObject({ to: A.sessionId, type: EVENT.HOME_INVITE_RESULT, payload: { ok: true, action: 'cancel', status: 'cancelled' } });
    expect(sent.at(-1)).toMatchObject({ to: B.sessionId, type: EVENT.HOME_INVITE_UPDATE, payload: { status: 'cancelled' } });
    expect(sys.accept(invite)).toEqual({ ok: false, code: 'invite_not_found' });
    expect(sys.find(invite.id, asCaller(B), 'target')).toEqual({ ok: false, code: 'already_handled' });
  });

  it('만료: 대기·수락 모두 60초 뒤 끝나고 양쪽에 알림, 타이머가 남지 않는다', () => {
    const { sys, sent, advance, liveTimers } = setup();
    const r = sys.create(A, B);
    if (r.ok) sys.accept(r.invite);
    sys.create(A, C);
    expect(liveTimers()).toBe(2);
    advance(HOME_INVITE_POLICY.ttlMs - 1);
    expect(sys.size).toBe(2);
    advance(1);
    expect(sys.size).toBe(0);
    expect(liveTimers()).toBe(0);
    const expired = sent.filter((s) => s.type === EVENT.HOME_INVITE_UPDATE && s.payload.status === 'expired').map((s) => s.to);
    expect(expired.sort()).toEqual([A.sessionId, A.sessionId, B.sessionId, C.sessionId].sort());
  });

  it('취소·거절하면 타이머도 정리되고, 지난 타이머가 끝난 초대를 다시 처리하지 않는다', () => {
    const { sys, sent, advance, liveTimers } = setup();
    const r = sys.create(A, B);
    if (r.ok) sys.cancel(r.invite);
    expect(liveTimers()).toBe(0);
    const n = sent.length;
    advance(HOME_INVITE_POLICY.ttlMs * 2);
    expect(sent.length).toBe(n);
  });
});

describe('연결·집 상태에 따른 정리', () => {
  it('대상 연결이 끊기면(target) 받은 초대만 취소, 보낸 초대는 남는다', () => {
    const { sys, sent } = setup();
    sys.create(A, B);
    sys.create(B, C); // (B 가 보낸 초대 — 실제로는 집 안에서만 가능하지만 여기서는 목록만 본다)
    expect(sys.dropSession(B.sessionId, 'target')).toBe(1);
    expect(sys.activeFor(B.userId)).toBeUndefined();
    expect(sys.activeFor(C.userId)).toBeDefined();
    expect(sent.at(-1)).toMatchObject({ to: A.sessionId, type: EVENT.HOME_INVITE_UPDATE, payload: { status: 'cancelled' } });
  });

  it('완전히 떠나거나 다른 창으로 넘어가면(any) 보낸 것·받은 것 모두 취소, 상대에게 알림', () => {
    const { sys, sent } = setup();
    sys.create(A, B);
    sys.create(A, C);
    expect(sys.dropSession(A.sessionId, 'any')).toBe(2);
    expect(sys.size).toBe(0);
    const notified = sent.filter((s) => s.type === EVENT.HOME_INVITE_UPDATE).map((s) => s.to);
    expect(notified.sort()).toEqual([B.sessionId, C.sessionId]);
  });

  it('주인이 집에서 나오면 그 주인의 초대만 모두 취소', () => {
    const { sys } = setup();
    sys.create(A, B);
    sys.create(C, party(9));
    expect(sys.cancelOwnedBy(A.userId, (o) => `${o.name} 나감`)).toBe(1);
    expect(sys.ownedBy(A.userId)).toEqual([]);
    expect(sys.ownedBy(C.userId)).toHaveLength(1);
  });

  it('dispose: 타이머·목록·쿨다운을 모두 지우고 알림은 보내지 않는다', () => {
    const { sys, sent, liveTimers, advance } = setup({ sendCooldownMs: 10_000 });
    sys.create(A, B);
    sys.create(C, party(9));
    const n = sent.length;
    sys.dispose();
    // (가짜 타이머는 clear 를 기록만 한다 — 실제 방에서는 Colyseus clock 도 함께 멈춘다)
    expect(liveTimers()).toBe(0);
    expect(sys.size).toBe(0);
    advance(HOME_INVITE_POLICY.ttlMs);
    expect(sent.length).toBe(n);
    expect(sys.create(A, B).ok).toBe(true);
  });
});

describe('4-7단계: 손님 슬롯·입장에 쓰기', () => {
  it('손님 슬롯 = 방문 중 손님 + 활성 초대 (방문 3 + 초대 1 = 4 → 더 못 보냄)', () => {
    const { sys } = setup();
    expect(sys.create(A, B, 3).ok).toBe(true);
    expect(sys.create(A, C, 3)).toEqual({ ok: false, code: 'invite_limit' });
    expect(sys.create(A, party(8), 4)).toEqual({ ok: false, code: 'invite_limit' });
  });

  it('consume: 대기·수락 초대 모두 한 번만 쓰이고, 대상에게 결과·주인에게 알림, 다시 찾으면 already_handled', () => {
    const { sys, sent, liveTimers } = setup();
    const r1 = sys.create(A, B);
    const r2 = sys.create(A, C);
    if (!r1.ok || !r2.ok) throw new Error('초대 실패');
    sys.accept(r2.invite);
    sent.length = 0;
    expect(sys.consume(r1.invite)).toBe(true);
    expect(sys.consume(r2.invite)).toBe(true);
    expect(sys.consume(r1.invite)).toBe(false);
    expect(sys.size).toBe(0);
    expect(liveTimers()).toBe(0);
    expect(sent.filter((s) => s.type === EVENT.HOME_INVITE_RESULT).map((s) => [s.to, s.payload.action, s.payload.status])).toEqual([
      [B.sessionId, 'accept', 'accepted'],
      [C.sessionId, 'accept', 'accepted'],
    ]);
    expect(sent.filter((s) => s.type === EVENT.HOME_INVITE_UPDATE).map((s) => s.to)).toEqual([A.sessionId, A.sessionId]);
    expect(sys.find(r1.invite.id, asCaller(B), 'target')).toEqual({ ok: false, code: 'already_handled' });
  });
});

describe('재접속한 주인에게 다시 알려 줄 초대 (4-9단계)', () => {
  it('그 주인이 바로 그 연결로 보낸 대기 중 초대만 — 다른 연결·다른 주인·수락됨·만료는 빠진다', () => {
    const { sys, advance } = setup();
    const r1 = sys.create(A, B);
    const D = party(4);
    const r2 = sys.create(A, D);
    const r3 = sys.create(C, party(5));
    expect(r1.ok && r2.ok && r3.ok).toBe(true);
    const id1 = r1.ok ? r1.invite.id : '';
    const id2 = r2.ok ? r2.invite.id : '';
    // D 는 수락 (대기 아님)
    expect(sys.accept(sys.get(id2)!)).toEqual({ ok: true });
    expect(sys.pendingSentBy(A.userId, A.sessionId).map((i) => i.id)).toEqual([id1]);
    // 같은 사용자라도 다른 연결(sessionId)이면 아무것도 없다
    expect(sys.pendingSentBy(A.userId, 'sess-other')).toEqual([]);
    // 같은 연결 번호라도 다른 사용자면 아무것도 없다
    expect(sys.pendingSentBy(C.userId, A.sessionId)).toEqual([]);
    // 만료되면 빠진다
    advance(HOME_INVITE_POLICY.ttlMs + 1);
    expect(sys.pendingSentBy(A.userId, A.sessionId)).toEqual([]);
  });
});
