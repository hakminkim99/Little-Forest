/**
 * 개인 집 초대 (개인 집 시스템 4-6단계. 4-7단계부터 수락 = 곧바로 입장 — 입장 자체는 homeGuest.test.ts) — 실제 서버 + 실제 WebSocket 클라이언트, DB 는 로컬 PGlite.
 *
 * 확인하는 것
 *  - 초대는 내 집 안의 주인만, 같은 방(마을)에 실제로 연결된 마을 안의 사람에게만. 메시지의 homeId·ownerId·userId 는 쓰지 않는다
 *  - 대상 본인(같은 연결)만 수락·거절, 주인 본인만 취소. 정원·쿨다운·만료
 *  - 끊김·재접속·다른 창으로 넘어감·집에서 나옴에 따른 정리
 *  - 개인정보: 초대 알림은 대상에게만. 제3자(C)가 받은 날 바이트·방 상태에 inviteId·집 id 가 없다.
 *    수락 전에는 집 배치·보관함·revision 이 대상에게 가지 않는다
 * (테스트에서 서버 쪽 캐릭터 위치를 직접 옮기는 것은 "그 자리까지 걸어간 상태"를 빨리 만들기 위해서다)
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { boot, type ColyseusTestServer } from '@colyseus/testing';
import { Room as SdkRoom, type Room as ClientRoom } from '@colyseus/sdk';
import type { PGlite } from '@electric-sql/pglite';
import {
  EVENT,
  HOME_GATE,
  HOME_INVITE_POLICY,
  MESSAGE,
  ROOM_NAME,
  doorstep,
  type HomeInviteEvent,
  type HomeInvitesSyncEvent,
  type HomeInviteResultEvent,
  type HomeInviteUpdateEvent,
  type MyHome,
  type MyHomeEvent,
  type PlayerDataEvent,
  type SpaceResultEvent,
} from '@little-forest/shared';
import { createGameServer } from '../app';
import { createTokenVerifier } from '../auth/tokenVerifier';
import { loadEnv } from '../config/env';
import { openLocalDatabase } from '../db/pgliteDb';
import { createLocalAuth, type LocalAuth } from '../dev/localAuth';
import { withDb } from '../services';
import { VillageRoom } from './VillageRoom';

const BASE = 'http://localhost:2568';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let colyseus: ColyseusTestServer;
let pg: PGlite;
let auth: LocalAuth;
let villageId = '';
let userCount = 0;

// ── 받은 날 바이트 모으기 (제3자가 초대 정보를 받지 않았는지) ──
const rawOf = new WeakMap<object, Buffer[]>();
const originalOnMessage = (SdkRoom.prototype as any).onMessageCallback;
(SdkRoom.prototype as any).onMessageCallback = function (this: object, event: { data: unknown }) {
  const list = rawOf.get(this) ?? [];
  list.push(Buffer.from(event.data as ArrayBuffer));
  rawOf.set(this, list);
  return originalOnMessage.call(this, event);
};

async function api(method: string, path: string, token?: string, body?: unknown) {
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, any> };
}

async function until(check: () => boolean, timeout = 4000) {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeout) throw new Error('시간 초과');
    await sleep(15);
  }
}

interface Member {
  userId: string;
  token: string;
}

async function newMember(name: string, village = villageId): Promise<Member> {
  const u = await auth.createUser(`homeinvite${++userCount}@test.local`, 'password-1234', name);
  await pg.query('insert into public.village_members (village_id, user_id) values ($1, $2)', [village, u.userId]);
  expect((await api('PUT', '/me/character', u.accessToken, { name, species: 'rabbit', colorId: 'snow' })).status).toBe(200);
  return { userId: u.userId, token: u.accessToken };
}

interface Joined {
  member: Member;
  room: ClientRoom<any, any>;
  results: SpaceResultEvent[];
  homes: MyHomeEvent[];
  invites: HomeInviteEvent[];
  replies: HomeInviteResultEvent[];
  updates: HomeInviteUpdateEvent[];
}

function listen(room: ClientRoom<any, any>, member: Member): Joined {
  const j: Joined = { member, room, results: [], homes: [], invites: [], replies: [], updates: [] };
  room.onMessage(EVENT.SPACE_RESULT, (e: SpaceResultEvent) => j.results.push(e));
  room.onMessage(EVENT.MY_HOME, (e: MyHomeEvent) => j.homes.push(e));
  room.onMessage(EVENT.HOME_INVITE, (e: HomeInviteEvent) => j.invites.push(e));
  room.onMessage(EVENT.HOME_INVITE_RESULT, (e: HomeInviteResultEvent) => j.replies.push(e));
  room.onMessage(EVENT.HOME_INVITE_UPDATE, (e: HomeInviteUpdateEvent) => j.updates.push(e));
  for (const t of [EVENT.VILLAGE_INFO, EVENT.SOCIAL_HISTORY, EVENT.SOCIAL, EVENT.GATHER_STATE, EVENT.SAVE_STATUS, EVENT.REJECTED, EVENT.HOME_EDIT_RESULT]) {
    room.onMessage(t, () => undefined);
  }
  return j;
}

async function join(m: Member, village = villageId): Promise<Joined> {
  colyseus.sdk.auth.token = m.token;
  const room = (await colyseus.sdk.joinOrCreate(ROOM_NAME, { villageId: village })) as ClientRoom<any, any>;
  let gotData = false;
  room.onMessage(EVENT.PLAYER_DATA, (_: PlayerDataEvent) => (gotData = true));
  const j = listen(room, m);
  await until(() => room.state?.players !== undefined && gotData);
  return j;
}

const serverRoom = (j: Joined) => colyseus.getRoomById(j.room.roomId) as unknown as VillageRoom;
const serverPlayer = (j: Joined) => serverRoom(j).state.players.get(j.room.sessionId)!;
const invitesOf = (j: Joined) => (serverRoom(j) as any).homeInvites as { size: number; get(id: string): { status: string } | undefined };
const received = (viewer: Joined, from = 0) => Buffer.concat((rawOf.get(viewer.room) ?? []).slice(from));
const receivedCount = (viewer: Joined) => (rawOf.get(viewer.room) ?? []).length;

/** 새 사용자로 들어와 내 집 안까지 */
async function inHome(name: string): Promise<{ j: Joined; home: MyHome }> {
  const j = await join(await newMember(name));
  await goHome(j);
  const ok = j.homes.filter((h): h is Extract<MyHomeEvent, { ok: true }> => h.ok);
  return { j, home: ok.at(-1)!.home };
}

async function goHome(j: Joined) {
  const s = doorstep(HOME_GATE);
  const p = serverPlayer(j);
  p.x = s.x;
  p.z = s.z;
  await sleep(60);
  const n = j.results.length;
  j.room.send(MESSAGE.ENTER_HOME, {});
  await until(() => j.results.length > n && j.homes.some((h) => h.ok));
  expect(j.results.at(-1)!.ok).toBe(true);
}

async function request(j: Joined, type: string, payload: unknown): Promise<HomeInviteResultEvent> {
  const n = j.replies.length;
  j.room.send(type, payload);
  await until(() => j.replies.length > n);
  return j.replies[j.replies.length - 1];
}
const invite = (owner: Joined, target: Joined | string, extra: Record<string, unknown> = {}) =>
  request(owner, MESSAGE.INVITE_TO_HOME, { targetSessionId: typeof target === 'string' ? target : target.room.sessionId, ...extra });
const accept = (j: Joined, inviteId: string) => request(j, MESSAGE.ACCEPT_HOME_INVITE, { inviteId });
const decline = (j: Joined, inviteId: string) => request(j, MESSAGE.DECLINE_HOME_INVITE, { inviteId });
const cancel = (j: Joined, inviteId: string) => request(j, MESSAGE.CANCEL_HOME_INVITE, { inviteId });
const codeOf = (r: HomeInviteResultEvent) => (r.ok ? 'ok' : r.code);

/** 초대가 대상에게 도착할 때까지 기다려 inviteId 를 돌려준다 */
async function invited(owner: Joined, target: Joined): Promise<string> {
  const n = target.invites.length;
  const r = await invite(owner, target);
  expect(r).toMatchObject({ ok: true, action: 'invite', status: 'pending' });
  await until(() => target.invites.length > n);
  const got = target.invites.at(-1)!;
  expect(r.ok && r.inviteId).toBe(got.inviteId);
  return got.inviteId;
}

async function leaveAll(...list: Joined[]) {
  for (const j of list) if (j.room.connection.isOpen) await j.room.leave();
}

beforeAll(async () => {
  const local = await openLocalDatabase();
  pg = local.pg;
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  const services = withDb(createTokenVerifier({ issuer: auth.issuer, keys: auth.keys }), local.db, 'local', auth);
  colyseus = await boot(createGameServer(loadEnv({ NODE_ENV: 'test', LOCAL_SUPABASE: 'true', INVITE_RATE_LIMIT_PER_MINUTE: '1000' }), services));
  const o = await auth.createUser('homeinviteowner@test.local', 'password-1234', '초대촌장');
  villageId = (await api('POST', '/villages', o.accessToken, { name: '초대 마을' })).body.villageId;
});
beforeEach(() => {
  // 쿨다운은 따로 확인하는 테스트에서만 켠다
  VillageRoom.homeInvitePolicy = { ...HOME_INVITE_POLICY, sendCooldownMs: 0, repeatCooldownMs: 0 };
});
afterAll(async () => {
  VillageRoom.homeInvitePolicy = { ...HOME_INVITE_POLICY };
  await colyseus.shutdown();
});

describe('초대 보내기 권한', () => {
  it('로그인하지 않으면 방에 들어올 수 없어 초대 자체를 못 한다', async () => {
    colyseus.sdk.auth.token = '';
    await expect(colyseus.sdk.joinOrCreate(ROOM_NAME, { villageId })).rejects.toThrow();
  });

  it('인증 정보가 없는 연결의 요청은 not_logged_in (서버 안 검사)', async () => {
    const { j: a } = await inHome('인증없음');
    const b = await join(await newMember('대상'));
    const sent: HomeInviteResultEvent[] = [];
    const fake = { sessionId: a.room.sessionId, auth: undefined, send: (_t: string, e: HomeInviteResultEvent) => sent.push(e) };
    // replyInvite 는 이 방의 연결에만 답한다 → 진짜 연결 목록에 있는 sessionId 를 쓴 가짜 연결
    (serverRoom(a) as any).handleInviteToHome(fake, { targetSessionId: b.room.sessionId });
    expect(sent.map(codeOf)).toEqual(['not_logged_in']);
    expect(invitesOf(a).size).toBe(0);
    expect(b.invites).toEqual([]);
    await leaveAll(a, b);
  });

  it('마을(내 집 밖)에서는 초대할 수 없다 — homeId·ownerId·userId 를 보내도', async () => {
    const a = await join(await newMember('마을주인'));
    const b = await join(await newMember('마을대상'));
    const forged = { homeId: '00000000-0000-4000-8000-000000000000', ownerId: a.member.userId, userId: a.member.userId };
    expect(await invite(a, b, forged)).toMatchObject({ ok: false, action: 'invite', code: 'not_in_own_home' });
    await sleep(80);
    expect(b.invites).toEqual([]);
    await leaveAll(a, b);
  });

  it('공용 집 안이나 다른 사람의 집 공간에 있어도 "내 집"이 아니면 거절', async () => {
    const { j: a } = await inHome('집주인');
    const b = await join(await newMember('남의집'));
    const c = await join(await newMember('셋째'));
    // B 가 A 의 집 공간에 있다고 가정 (아직 손님 입장 기능은 없다 — 서버 상태만 바꿔 본다)
    serverPlayer(b).space = serverPlayer(a).space;
    expect(codeOf(await invite(b, c))).toBe('not_in_own_home');
    serverPlayer(b).space = 'house-sky';
    expect(codeOf(await invite(b, c))).toBe('not_in_own_home');
    serverPlayer(b).space = '';
    expect(c.invites).toEqual([]);
    await leaveAll(a, b, c);
  });

  it('위조한 ownerId·userId·homeId 는 읽지 않는다 — 초대는 언제나 인증된 보낸 사람의 이름으로', async () => {
    const { j: a } = await inHome('진짜주인');
    const { j: other } = await inHome('다른주인');
    const b = await join(await newMember('위조대상'));
    const otherHome = serverPlayer(other).space;
    const r = await invite(a, b, { ownerId: other.member.userId, userId: other.member.userId, homeId: otherHome.slice(5), fromName: '가짜' });
    expect(r.ok).toBe(true);
    await until(() => b.invites.length > 0);
    expect(b.invites[0].fromName).toBe('진짜주인');
    // 다른 주인의 초대 목록에는 아무것도 없다
    expect((serverRoom(a) as any).homeInvites.ownedBy(other.member.userId)).toEqual([]);
    expect((serverRoom(a) as any).homeInvites.ownedBy(a.member.userId)).toHaveLength(1);
    await leaveAll(a, other, b);
  });

  it('자기 자신·없는 sessionId·잘못된 형식은 거절 (연결은 끊기지 않는다)', async () => {
    const { j: a } = await inHome('혼자');
    expect(codeOf(await invite(a, a))).toBe('self_invite');
    expect(codeOf(await invite(a, 'no-such-session'))).toBe('target_not_found');
    expect(codeOf(await request(a, MESSAGE.INVITE_TO_HOME, {}))).toBe('invalid_message');
    expect(codeOf(await request(a, MESSAGE.INVITE_TO_HOME, { targetSessionId: 42 }))).toBe('invalid_message');
    expect(codeOf(await request(a, MESSAGE.INVITE_TO_HOME, { targetSessionId: '../x y' }))).toBe('invalid_message');
    expect(codeOf(await request(a, MESSAGE.ACCEPT_HOME_INVITE, { inviteId: { $ne: 1 } }))).toBe('invalid_message');
    expect(a.room.connection.isOpen).toBe(true);
    await leaveAll(a);
  });

  it('다른 마을(다른 방)에 있는 사람의 sessionId 로는 초대할 수 없다', async () => {
    const { j: a } = await inHome('이쪽주인');
    // 마을 만들기 API 는 처음 사용자만 쓸 수 있다 → 로컬 테스트 DB 에 두 번째 마을을 직접 만든다
    const o2 = await auth.createUser(`homeinvite-v2-${++userCount}@test.local`, 'password-1234', '저쪽촌장');
    const village2 = (await pg.query<{ id: string }>("insert into public.villages (name, owner_id) values ('저쪽 마을', $1) returning id", [o2.userId])).rows[0].id;
    await pg.query("insert into public.village_members (village_id, user_id, role) values ($1, $2, 'owner')", [village2, o2.userId]);
    const far = await join(await newMember('저쪽사람', village2), village2);
    expect((serverRoom(far) as any).villageId).toBe(village2);
    expect(far.room.roomId).not.toBe(a.room.roomId);
    expect(codeOf(await invite(a, far))).toBe('target_not_found');
    await sleep(80);
    expect(far.invites).toEqual([]);
    await leaveAll(a, far);
  });
});

describe('초대 대상', () => {
  it('마을에 있는 사람만 — 공용 집·자기 개인 집 안에 있는 사람은 거절', async () => {
    const { j: a } = await inHome('대상검사주인');
    const { j: b } = await inHome('자기집에있음');
    expect(codeOf(await invite(a, b))).toBe('target_not_in_village');
    const c = await join(await newMember('공용집'));
    serverPlayer(c).space = 'house-sky';
    expect(codeOf(await invite(a, c))).toBe('target_not_in_village');
    serverPlayer(c).space = '';
    expect(codeOf(await invite(a, c))).toBe('ok');
    expect(b.invites).toEqual([]);
    await leaveAll(a, b, c);
  });

  it('대상 본인만 수락·거절, 주인 본인만 취소 (다른 사람이 inviteId 를 알아도)', async () => {
    const { j: a } = await inHome('본인주인');
    const b = await join(await newMember('본인대상'));
    const c = await join(await newMember('엿보기'));
    const id = await invited(a, b);
    expect(codeOf(await accept(c, id))).toBe('not_invitee');
    expect(codeOf(await decline(c, id))).toBe('not_invitee');
    expect(codeOf(await cancel(c, id))).toBe('not_inviter');
    expect(codeOf(await cancel(b, id))).toBe('not_inviter');
    expect(codeOf(await accept(a, id))).toBe('not_invitee');
    expect(invitesOf(a).get(id)?.status).toBe('pending');
    await leaveAll(a, b, c);
  });

  it('같은 계정이 다른 창으로 넘어가면 예전 연결의 초대는 취소되고, 새 창으로 수락할 수 없다', async () => {
    const { j: a } = await inHome('인계주인');
    const bm = await newMember('인계대상');
    const b = await join(bm);
    const id = await invited(a, b);
    const b2 = await join(bm);
    await until(() => a.updates.some((u) => u.inviteId === id && u.status === 'cancelled'));
    expect(invitesOf(a).size).toBe(0);
    expect(codeOf(await accept(b2, id))).toBe('already_handled');
    await leaveAll(a, b2);
  });
});

describe('초대 제한', () => {
  it('한 대상에게 활성 초대는 하나 (다른 주인이 보내도)', async () => {
    const { j: a } = await inHome('중복주인1');
    const { j: d } = await inHome('중복주인2');
    const b = await join(await newMember('중복대상'));
    await invited(a, b);
    expect(codeOf(await invite(a, b))).toBe('already_invited');
    expect(codeOf(await invite(d, b))).toBe('already_invited');
    expect(b.invites).toHaveLength(1);
    await leaveAll(a, d, b);
  });

  it('주인당 활성 초대 최대 4개, 수락된 초대도 센다. 취소·거절하면 슬롯이 돌아온다', async () => {
    const { j: a } = await inHome('정원주인');
    const targets: Joined[] = [];
    for (let i = 0; i < 5; i++) targets.push(await join(await newMember(`정원${i}`)));
    const ids: string[] = [];
    for (let i = 0; i < 4; i++) ids.push(await invited(a, targets[i]));
    expect(codeOf(await accept(targets[0], ids[0]))).toBe('ok');
    expect(codeOf(await invite(a, targets[4]))).toBe('invite_limit');
    expect(codeOf(await cancel(a, ids[1]))).toBe('ok');
    const fifth = await invited(a, targets[4]);
    expect(codeOf(await invite(a, targets[1]))).toBe('invite_limit');
    expect(codeOf(await decline(targets[2], ids[2]))).toBe('ok');
    expect(codeOf(await invite(a, targets[1]))).toBe('ok');
    expect(fifth).toBeTruthy();
    await leaveAll(a, ...targets);
  });

  it('연속 초대 쿨다운과 같은 사람 반복 쿨다운', async () => {
    VillageRoom.homeInvitePolicy = { ...HOME_INVITE_POLICY, sendCooldownMs: 400, repeatCooldownMs: 1200 };
    const { j: a } = await inHome('쿨다운주인');
    const b = await join(await newMember('쿨다운대상1'));
    const c = await join(await newMember('쿨다운대상2'));
    const id = await invited(a, b);
    expect(codeOf(await invite(a, c))).toBe('cooldown');
    await sleep(450);
    expect(codeOf(await cancel(a, id))).toBe('ok');
    expect(codeOf(await invite(a, b))).toBe('cooldown');
    expect(codeOf(await invite(a, c))).toBe('ok');
    await sleep(800);
    expect(codeOf(await invite(a, b))).toBe('ok');
    await leaveAll(a, b, c);
  });
});

describe('초대 상태', () => {
  it('정상 초대 → 수락(4-7단계부터 = 바로 입장): 양쪽에 개별 알림, 초대는 한 번 쓰이고 다시 쓸 수 없다', async () => {
    const { j: a } = await inHome('수락주인');
    const b = await join(await newMember('수락대상'));
    const id = await invited(a, b);
    const expiresAt = b.invites[0].expiresAt;
    const r = await accept(b, id);
    expect(r).toEqual({ ok: true, action: 'accept', inviteId: id, status: 'accepted', expiresAt });
    await until(() => a.updates.length > 0);
    expect(a.updates.at(-1)).toMatchObject({ inviteId: id, status: 'accepted' });
    // 입장에 쓰인 초대는 활성 목록에서 빠진다 (그 자리는 방문 중 손님 한 명이 이어받는다)
    expect(invitesOf(a).get(id)).toBeUndefined();
    expect(serverPlayer(b).space).toBe(serverPlayer(a).space);
    // 중복 수락: 이미 처리됨, 주인에게 다시 알리지 않는다
    expect(codeOf(await accept(b, id))).toBe('already_handled');
    await sleep(80);
    expect(a.updates).toHaveLength(1);
    await leaveAll(a, b);
  });

  it('거절 → 주인에게 declined, 다시 수락할 수 없다', async () => {
    const { j: a } = await inHome('거절주인');
    const b = await join(await newMember('거절대상'));
    const id = await invited(a, b);
    expect(await decline(b, id)).toMatchObject({ ok: true, action: 'decline', status: 'declined' });
    await until(() => a.updates.some((u) => u.status === 'declined'));
    expect(codeOf(await accept(b, id))).toBe('already_handled');
    expect(invitesOf(a).size).toBe(0);
    await leaveAll(a, b);
  });

  // 4-7단계부터 수락은 곧바로 입장이라 "수락했지만 아직 안 들어온(accepted)" 상태는 방에서 잠깐도 남지 않는다.
  // 그래도 상태 규칙(철회·취소·만료)은 HomeInviteSystem 에 남아 있으므로, 그 상태를 서버 쪽에서 직접 만들어 확인한다.
  const markAccepted = (owner: Joined, id: string) => {
    const sys = (serverRoom(owner) as any).homeInvites;
    expect(sys.accept(sys.get(id))).toEqual({ ok: true });
  };

  it('수락 철회 (accepted 상태에서) → 주인에게 withdrawn', async () => {
    const { j: a } = await inHome('철회주인');
    const b = await join(await newMember('철회대상'));
    const id = await invited(a, b);
    markAccepted(a, id);
    expect(await decline(b, id)).toMatchObject({ ok: true, action: 'decline', status: 'withdrawn' });
    await until(() => a.updates.some((u) => u.status === 'withdrawn'));
    expect(invitesOf(a).size).toBe(0);
    expect(serverPlayer(b).space).toBe('');
    await leaveAll(a, b);
  });

  it('주인 취소(accepted 상태 초대도) → 대상에게 cancelled, 취소된 초대는 수락(입장) 불가', async () => {
    const { j: a } = await inHome('취소주인');
    const b = await join(await newMember('취소대상'));
    const c = await join(await newMember('취소대상2'));
    const id1 = await invited(a, b);
    const id2 = await invited(a, c);
    markAccepted(a, id2);
    expect(await cancel(a, id1)).toMatchObject({ ok: true, action: 'cancel', status: 'cancelled' });
    expect(await cancel(a, id2)).toMatchObject({ ok: true, action: 'cancel', status: 'cancelled' });
    await until(() => b.updates.some((u) => u.status === 'cancelled') && c.updates.some((u) => u.status === 'cancelled'));
    expect(codeOf(await accept(b, id1))).toBe('already_handled');
    expect(codeOf(await accept(c, id2))).toBe('already_handled');
    expect(codeOf(await cancel(a, id1))).toBe('already_handled');
    expect(serverPlayer(b).space).toBe('');
    expect(serverPlayer(c).space).toBe('');
    await leaveAll(a, b, c);
  });

  it('만료: 양쪽에 expired, 만료된 초대는 수락 불가, 슬롯이 돌아온다', async () => {
    VillageRoom.homeInvitePolicy = { ...HOME_INVITE_POLICY, ttlMs: 400, sendCooldownMs: 0, repeatCooldownMs: 0, maxGuests: 1 };
    const { j: a } = await inHome('만료주인');
    const b = await join(await newMember('만료대상'));
    const c = await join(await newMember('만료대상2'));
    const id = await invited(a, b);
    expect(codeOf(await invite(a, c))).toBe('invite_limit');
    await until(() => a.updates.some((u) => u.status === 'expired') && b.updates.some((u) => u.status === 'expired'));
    expect(codeOf(await accept(b, id))).toBe('invite_expired');
    expect(serverPlayer(b).space).toBe('');
    expect(codeOf(await invite(a, c))).toBe('ok');
    await leaveAll(a, b, c);
  });

  it('accepted 상태로 남은 초대도 원래 시각에 만료되고, 그 뒤에는 입장할 수 없다', async () => {
    VillageRoom.homeInvitePolicy = { ...HOME_INVITE_POLICY, ttlMs: 500, sendCooldownMs: 0, repeatCooldownMs: 0 };
    const { j: a } = await inHome('수락만료주인');
    const b = await join(await newMember('수락만료대상'));
    const id = await invited(a, b);
    markAccepted(a, id);
    await until(() => b.updates.some((u) => u.inviteId === id && u.status === 'expired'));
    expect(invitesOf(a).size).toBe(0);
    expect(codeOf(await accept(b, id))).toBe('invite_expired');
    expect(serverPlayer(b).space).toBe('');
    await leaveAll(a, b);
  });

  it('주인이 집에서 나오면 보낸 초대가 모두 취소되고, 수락하려 하면 거절', async () => {
    const { j: a } = await inHome('나가는주인');
    const b = await join(await newMember('남은대상'));
    const id = await invited(a, b);
    await sleep(1100); // 집 드나들기 쿨다운
    const ip = serverPlayer(a);
    const interior = (await import('@little-forest/shared')).getHouseInterior(ip.space)!;
    ip.x = interior.door.x;
    ip.z = interior.door.z - 0.6;
    await sleep(60);
    const n = a.results.length;
    a.room.send(MESSAGE.EXIT_HOUSE, {});
    await until(() => a.results.length > n);
    expect(a.results.at(-1)!.ok).toBe(true);
    await until(() => b.updates.some((u) => u.inviteId === id && u.status === 'cancelled'));
    expect(codeOf(await accept(b, id))).toBe('already_handled');
    // 마을로 나온 주인은 새 초대도 못 한다
    expect(codeOf(await invite(a, b))).toBe('not_in_own_home');
    await leaveAll(a, b);
  });

  it('주인이 마을을 떠나면 보낸 초대가 모두 취소된다', async () => {
    const { j: a } = await inHome('떠나는주인');
    const b = await join(await newMember('떠남대상'));
    const id = await invited(a, b);
    const room = serverRoom(b);
    await a.room.leave();
    await until(() => b.updates.some((u) => u.inviteId === id && u.status === 'cancelled'));
    expect((room as any).homeInvites.size).toBe(0);
    await leaveAll(b);
  });
});

describe('연결 수명', () => {
  it('주인이 잠깐 끊긴 동안 수락은 owner_reconnecting, 다시 붙으면 같은 초대를 수락할 수 있다', async () => {
    const { j: a } = await inHome('끊김주인');
    const b = await join(await newMember('기다림대상'));
    const id = await invited(a, b);
    const room = serverRoom(a);
    const { sessionId, reconnectionToken } = a.room;
    a.room.reconnection.enabled = false;
    a.room.connection.close();
    await until(() => room.state.players.get(sessionId)?.connected === false);
    expect(codeOf(await accept(b, id))).toBe('owner_reconnecting');
    // 끊긴 연결로 새 초대: 서버 안 검사 (끊긴 연결은 메시지를 보낼 수 없으므로 처리 함수를 직접 부른다)
    const sent: HomeInviteResultEvent[] = [];
    const ghost = { sessionId, auth: { userId: a.member.userId }, send: (_t: string, e: HomeInviteResultEvent) => sent.push(e) };
    (room as any).handleInviteToHome(ghost, { targetSessionId: b.room.sessionId });
    expect(invitesOf(b).get(id)?.status).toBe('pending');
    expect((room as any).homeInvites.ownedBy(a.member.userId)).toHaveLength(1);

    const back = (await colyseus.sdk.reconnect(reconnectionToken)) as ClientRoom<any, any>;
    const a2 = listen(back, a.member);
    await until(() => back.state?.players?.get(sessionId)?.connected === true);
    expect(invitesOf(b).get(id)?.status).toBe('pending');
    expect(codeOf(await accept(b, id))).toBe('ok');
    await until(() => a2.updates.some((u) => u.inviteId === id && u.status === 'accepted'));
    await leaveAll(a2, b);
  });

  it('4-9: 주인이 다시 붙으면 그 주인에게만 아직 대기 중인 보낸 초대를 알려 준다 (끝난 초대·남의 초대 없음)', async () => {
    const { j: a } = await inHome('복원주인');
    const b = await join(await newMember('복원대상'));
    const d = await join(await newMember('끝난대상'));
    const { j: other } = await inHome('다른주인');
    const c = await join(await newMember('구경꾼복원'));
    const live = await invited(a, b);
    // 쿨다운이 지나야 두 번째 초대를 보낼 수 있다
    const room = serverRoom(a) as any;
    room.homeInvites.lastSendAt.clear();
    const done = await invited(a, d);
    expect(await decline(d, done)).toMatchObject({ ok: true });
    const othersInvite = await invited(other, c);

    const { sessionId, reconnectionToken } = a.room;
    a.room.reconnection.enabled = false;
    const cBefore = receivedCount(c);
    a.room.connection.close();
    await until(() => room.state.players.get(sessionId)?.connected === false);

    const back = (await colyseus.sdk.reconnect(reconnectionToken)) as ClientRoom<any, any>;
    const syncs: HomeInvitesSyncEvent[] = [];
    back.onMessage(EVENT.HOME_INVITES_SYNC, (e: HomeInvitesSyncEvent) => syncs.push(e));
    const a2 = listen(back, a.member);
    await until(() => syncs.length > 0);
    expect(syncs).toHaveLength(1);
    expect(syncs[0].sent).toEqual([{ inviteId: live, targetName: '복원대상', targetSessionId: b.room.sessionId, expiresAt: expect.any(Number) }]);
    expect(JSON.stringify(syncs[0])).not.toContain(othersInvite);
    expect(JSON.stringify(syncs[0])).not.toMatch(/userId|homeId|revision/);
    // 다른 사람에게는 이 알림이 가지 않는다
    expect(received(c, cBefore).includes(Buffer.from(live))).toBe(false);
    expect(received(b).includes(Buffer.from(EVENT.HOME_INVITES_SYNC))).toBe(false);
    // 알려 준 초대는 다시 붙은 연결에서 취소할 수 있다
    expect(await cancel(a2, live)).toMatchObject({ ok: true, action: 'cancel' });
    await until(() => b.updates.some((u) => u.inviteId === live && u.status === 'cancelled'));
    await leaveAll(a2, b, d, other, c);
  });

  it('4-9: 대기 중 초대가 없으면 다시 붙은 주인에게 빈 목록을 보낸다 (받은 초대는 되살리지 않는다)', async () => {
    const { j: owner } = await inHome('빈목록주인');
    const t = await join(await newMember('받았다끊김'));
    const id = await invited(owner, t);
    const { reconnectionToken } = t.room;
    t.room.reconnection.enabled = false;
    t.room.connection.close();
    await until(() => owner.updates.some((u) => u.inviteId === id && u.status === 'cancelled'));
    const back = (await colyseus.sdk.reconnect(reconnectionToken)) as ClientRoom<any, any>;
    const syncs: HomeInvitesSyncEvent[] = [];
    back.onMessage(EVENT.HOME_INVITES_SYNC, (e: HomeInvitesSyncEvent) => syncs.push(e));
    const t2 = listen(back, t.member);
    await until(() => syncs.length > 0);
    expect(syncs[0].sent).toEqual([]);
    expect(t2.invites).toHaveLength(0);
    await leaveAll(owner, t2);
  });

  it('대상의 연결이 끊기면 그 연결이 받은 초대는 바로 정리되고 주인에게 알린다', async () => {
    const { j: a } = await inHome('대상끊김주인');
    const b = await join(await newMember('끊기는대상'));
    const id = await invited(a, b);
    const { reconnectionToken } = b.room;
    b.room.reconnection.enabled = false;
    b.room.connection.close();
    await until(() => a.updates.some((u) => u.inviteId === id && u.status === 'cancelled'));
    expect(invitesOf(a).size).toBe(0);
    // 다시 붙어도 예전 초대는 쓸 수 없다
    const back = (await colyseus.sdk.reconnect(reconnectionToken)) as ClientRoom<any, any>;
    const b2 = listen(back, b.member);
    await until(() => back.state?.players?.get(back.sessionId)?.connected === true);
    expect(codeOf(await accept(b2, id))).toBe('already_handled');
    await leaveAll(a, b2);
  });

  it('주인이 다른 창으로 넘어가면 예전 연결이 보낸 초대가 취소된다', async () => {
    const am = await newMember('창바꾸는주인');
    const a = await join(am);
    await goHome(a);
    const b = await join(await newMember('창대상'));
    const id = await invited(a, b);
    const a2 = await join(am);
    await until(() => b.updates.some((u) => u.inviteId === id && u.status === 'cancelled'));
    // 새 창은 집 안 상태를 이어받지만, 예전 초대를 취소·사용할 수 없다
    expect(serverPlayer(a2).space).not.toBe('');
    expect(codeOf(await cancel(a2, id))).toBe('already_handled');
    expect(codeOf(await accept(b, id))).toBe('already_handled');
    await leaveAll(a2, b);
  });

  it('모두 떠나 방이 닫히면 초대와 타이머가 남지 않는다', async () => {
    const { j: a } = await inHome('닫힘주인');
    const b = await join(await newMember('닫힘대상'));
    await invited(a, b);
    const room = serverRoom(a) as any;
    const dispose = room.homeInvites.dispose.bind(room.homeInvites);
    let disposed = false;
    room.homeInvites.dispose = () => ((disposed = true), dispose());
    await leaveAll(a, b);
    await until(() => disposed);
    expect(room.homeInvites.size).toBe(0);
  });
});

describe('개인정보: A(주인)·B(대상)·C(제3자)', () => {
  it('초대는 B 에게만, C 의 날 바이트·방 상태에 inviteId·집 id 없음. 수락 전에는 집 데이터가 B 에게 가지 않는다', async () => {
    const { j: a, home } = await inHome('비밀주인');
    const b = await join(await newMember('비밀대상'));
    const c = await join(await newMember('구경꾼'));
    const homeId = home.homeId;
    const furnitureIds = home.furniture.map((f) => f.id);
    const bFrom = receivedCount(b);
    const cFrom = receivedCount(c);

    const id = await invited(a, b);
    expect(b.invites).toEqual([{ inviteId: id, fromName: '비밀주인', expiresAt: expect.any(Number) }]);
    expect(Object.keys(b.invites[0]).sort()).toEqual(['expiresAt', 'fromName', 'inviteId']);
    await sleep(200); // 몇 번의 상태 패치가 지나가게

    // 수락 전: B 의 space 그대로, 손님 기록 없음, 서로 보이지 않는다, 집 배치·좌표 없음
    expect(serverPlayer(b).space).toBe('');
    expect(b.room.state.players.get(a.room.sessionId)).toBeUndefined();
    expect((serverRoom(a) as any).homeVisits.size).toBe(0);
    expect([...(serverRoom(a) as any).homeSpaces.keys()]).toEqual([a.member.userId]);
    expect(b.homes).toEqual([]);
    expect(c.invites).toEqual([]);
    expect(c.replies).toEqual([]);
    expect(c.updates).toEqual([]);

    const bRaw = received(b, bFrom);
    const cRaw = received(c, cFrom);
    // C: 초대 id·집 id·초대 메시지 이름이 어디에도 없다
    expect(cRaw.includes(Buffer.from(id))).toBe(false);
    expect(cRaw.includes(Buffer.from(homeId))).toBe(false);
    for (const t of [EVENT.HOME_INVITE, EVENT.HOME_INVITE_RESULT, EVENT.HOME_INVITE_UPDATE]) expect(cRaw.includes(Buffer.from(t))).toBe(false);
    // B (수락 전): 집 id·가구 id·주인 userId·보관함·revision 이 오지 않는다
    expect(bRaw.includes(Buffer.from(homeId))).toBe(false);
    expect(bRaw.includes(Buffer.from(a.member.userId))).toBe(false);
    for (const fid of furnitureIds) expect(bRaw.includes(Buffer.from(fid))).toBe(false);
    expect(bRaw.includes(Buffer.from('storage'))).toBe(false);
    expect(bRaw.includes(Buffer.from('revision'))).toBe(false);
    expect(bRaw.includes(Buffer.from(EVENT.MY_HOME))).toBe(false);
    // 방 상태(schema)에도 초대 정보가 없다
    expect(JSON.stringify(c.room.state.toJSON())).not.toContain(id);
    expect(JSON.stringify(b.room.state.toJSON())).not.toContain(id);

    // 취소 뒤 B 는 수락(입장)할 수 없다
    expect(codeOf(await cancel(a, id))).toBe('ok');
    expect(codeOf(await accept(b, id))).toBe('already_handled');
    expect(serverPlayer(b).space).toBe('');
    await leaveAll(a, b, c);
  });

  it('만료된 초대는 수락할 수 없고, 만료 알림도 C 에게 가지 않는다', async () => {
    VillageRoom.homeInvitePolicy = { ...HOME_INVITE_POLICY, ttlMs: 300, sendCooldownMs: 0, repeatCooldownMs: 0 };
    const { j: a } = await inHome('만료비밀주인');
    const b = await join(await newMember('만료비밀대상'));
    const c = await join(await newMember('만료구경꾼'));
    const cFrom = receivedCount(c);
    const id = await invited(a, b);
    await until(() => b.updates.some((u) => u.status === 'expired'));
    expect(codeOf(await accept(b, id))).toBe('invite_expired');
    expect(c.updates).toEqual([]);
    expect(received(c, cFrom).includes(Buffer.from(id))).toBe(false);
    await leaveAll(a, b, c);
  });
});
