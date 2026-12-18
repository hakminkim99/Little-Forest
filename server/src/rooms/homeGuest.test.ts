/**
 * 개인 집 손님 입장·퇴장 (개인 집 시스템 4-7단계) — 실제 서버 + 실제 WebSocket 클라이언트, DB 는 로컬 PGlite.
 *
 * A = 집 주인, B·D·E·F = 초대받은 손님, C = 초대받지 않은 마을 사람.
 * 확인하는 것
 *  - 수락 = 입장: 검사(초대·주인·대상·슬롯·빈자리)를 모두 통과해야 들어가고, 초대는 한 번만 쓰인다
 *  - 손님 슬롯 (방문 중 + 활성 초대 ≤ 4), 입장 자리, StateView(같은 집끼리만 보임)
 *  - 손님 권한: 가구 앉기·눕기·점프는 되고, 꾸미기·보관함·초대·내보내기는 안 된다
 *  - 직접 나가기·내보내기·주인이 집을 나감·떠남·끊김·다른 창, 손님의 재접속·다른 창
 *  - 방문 중 주인이 가구를 바꾸면 손님에게 배치만 간다 (보관함·revision 없이)
 * (테스트에서 서버 쪽 캐릭터 위치를 직접 옮기는 것은 "그 자리까지 걸어간 상태"를 빨리 만들기 위해서다)
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { boot, type ColyseusTestServer } from '@colyseus/testing';
import { Room as SdkRoom, type Room as ClientRoom } from '@colyseus/sdk';
import type { PGlite } from '@electric-sql/pglite';
import {
  CHARACTER_CLEARANCE,
  EVENT,
  FURNITURE_TOGGLE_COOLDOWN_MS,
  HOME_GATE,
  HOME_INVITE_POLICY,
  HOUSE_TRANSITION_COOLDOWN_MS,
  MESSAGE,
  ROOM_NAME,
  doorstep,
  findFurnitureSpot,
  getHouseInterior,
  type HomeEditResultEvent,
  type HomeFurnitureKind,
  type HomeInviteEvent,
  type HomeInviteResultEvent,
  type HomeInviteUpdateEvent,
  type HomeLayoutUpdateEvent,
  type HomeVisitEndedEvent,
  type HomeVisitResultEvent,
  type HomeVisitorsEvent,
  type MyHome,
  type MyHomeEvent,
  type PlayerDataEvent,
  type RejectedEvent,
  type SocialEvent,
  type SpaceResultEvent,
  type VisitHomeEvent,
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
/** 집 드나들기 쿨다운이 지나기를 기다리는 시간 */
const SWITCH_WAIT = HOUSE_TRANSITION_COOLDOWN_MS + 80;
let colyseus: ColyseusTestServer;
let pg: PGlite;
let auth: LocalAuth;
let villageId = '';
let userCount = 0;

// ── 받은 날 바이트 모으기 ──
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

async function newMember(name: string): Promise<Member> {
  const u = await auth.createUser(`homeguest${++userCount}@test.local`, 'password-1234', name);
  await pg.query('insert into public.village_members (village_id, user_id) values ($1, $2)', [villageId, u.userId]);
  expect((await api('PUT', '/me/character', u.accessToken, { name, species: 'rabbit', colorId: 'snow' })).status).toBe(200);
  return { userId: u.userId, token: u.accessToken };
}

interface Joined {
  member: Member;
  room: ClientRoom<any, any>;
  rejected: RejectedEvent[];
  results: SpaceResultEvent[];
  homes: MyHomeEvent[];
  edits: HomeEditResultEvent[];
  invites: HomeInviteEvent[];
  replies: HomeInviteResultEvent[];
  updates: HomeInviteUpdateEvent[];
  visits: VisitHomeEvent[];
  layouts: HomeLayoutUpdateEvent[];
  ended: HomeVisitEndedEvent[];
  visitors: HomeVisitorsEvent[];
  kicks: HomeVisitResultEvent[];
  social: SocialEvent[];
  history: SocialEvent[][];
}

/** 이 테스트에서 연 연결 (실패해도 다음 테스트가 가득 찬 방을 만나지 않게 끝나면 모두 닫는다) */
const opened: Joined[] = [];

function listen(room: ClientRoom<any, any>, member: Member): Joined {
  const j: Joined = {
    member,
    room,
    rejected: [],
    results: [],
    homes: [],
    edits: [],
    invites: [],
    replies: [],
    updates: [],
    visits: [],
    layouts: [],
    ended: [],
    visitors: [],
    kicks: [],
    social: [],
    history: [],
  };
  opened.push(j);
  room.onMessage(EVENT.REJECTED, (e: RejectedEvent) => j.rejected.push(e));
  room.onMessage(EVENT.SPACE_RESULT, (e: SpaceResultEvent) => j.results.push(e));
  room.onMessage(EVENT.MY_HOME, (e: MyHomeEvent) => j.homes.push(e));
  room.onMessage(EVENT.HOME_EDIT_RESULT, (e: HomeEditResultEvent) => j.edits.push(e));
  room.onMessage(EVENT.HOME_INVITE, (e: HomeInviteEvent) => j.invites.push(e));
  room.onMessage(EVENT.HOME_INVITE_RESULT, (e: HomeInviteResultEvent) => j.replies.push(e));
  room.onMessage(EVENT.HOME_INVITE_UPDATE, (e: HomeInviteUpdateEvent) => j.updates.push(e));
  room.onMessage(EVENT.VISIT_HOME, (e: VisitHomeEvent) => j.visits.push(e));
  room.onMessage(EVENT.HOME_LAYOUT_UPDATE, (e: HomeLayoutUpdateEvent) => j.layouts.push(e));
  room.onMessage(EVENT.HOME_VISIT_ENDED, (e: HomeVisitEndedEvent) => j.ended.push(e));
  room.onMessage(EVENT.HOME_VISITORS, (e: HomeVisitorsEvent) => j.visitors.push(e));
  room.onMessage(EVENT.HOME_VISIT_RESULT, (e: HomeVisitResultEvent) => j.kicks.push(e));
  room.onMessage(EVENT.SOCIAL, (e: SocialEvent) => j.social.push(e));
  room.onMessage(EVENT.SOCIAL_HISTORY, (e: SocialEvent[]) => j.history.push(e));
  for (const t of [EVENT.VILLAGE_INFO, EVENT.GATHER_STATE, EVENT.SAVE_STATUS]) room.onMessage(t, () => undefined);
  return j;
}

async function join(m: Member): Promise<Joined> {
  colyseus.sdk.auth.token = m.token;
  const room = (await colyseus.sdk.joinOrCreate(ROOM_NAME, { villageId })) as ClientRoom<any, any>;
  let gotData = false;
  room.onMessage(EVENT.PLAYER_DATA, (_: PlayerDataEvent) => (gotData = true));
  const j = listen(room, m);
  await until(() => room.state?.players !== undefined && gotData);
  return j;
}

const serverRoom = (j: Joined) => colyseus.getRoomById(j.room.roomId) as unknown as VillageRoom;
const serverPlayer = (j: Joined) => serverRoom(j).state.players.get(j.room.sessionId)!;
const visitsOf = (j: Joined) => (serverRoom(j) as any).homeVisits as { size: number; count(o: string): number; get(g: string): any };
const invitesOf = (j: Joined) => (serverRoom(j) as any).homeInvites as { size: number; get(id: string): any; accept(i: any): unknown };
const received = (viewer: Joined, from = 0) => Buffer.concat((rawOf.get(viewer.room) ?? []).slice(from));
const receivedCount = (viewer: Joined) => (rawOf.get(viewer.room) ?? []).length;
const sees = (viewer: Joined, target: Joined) => viewer.room.state.players.get(target.room.sessionId) !== undefined;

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

function latestHome(j: Joined): MyHome {
  const ok = j.homes.filter((h): h is Extract<MyHomeEvent, { ok: true }> => h.ok);
  return ok.at(-1)!.home;
}

async function inHome(name: string): Promise<{ j: Joined; home: MyHome }> {
  const j = await join(await newMember(name));
  await goHome(j);
  return { j, home: latestHome(j) };
}

async function request(j: Joined, type: string, payload: unknown): Promise<HomeInviteResultEvent> {
  const n = j.replies.length;
  j.room.send(type, payload);
  await until(() => j.replies.length > n);
  return j.replies[j.replies.length - 1];
}
const codeOf = (r: { ok: boolean; code?: string }) => (r.ok ? 'ok' : r.code);
const invite = (owner: Joined, target: Joined) => request(owner, MESSAGE.INVITE_TO_HOME, { targetSessionId: target.room.sessionId });
const accept = (j: Joined, inviteId: string, extra: Record<string, unknown> = {}) => request(j, MESSAGE.ACCEPT_HOME_INVITE, { inviteId, ...extra });

async function invited(owner: Joined, target: Joined): Promise<string> {
  const n = target.invites.length;
  const r = await invite(owner, target);
  expect(codeOf(r)).toBe('ok');
  await until(() => target.invites.length > n);
  return target.invites.at(-1)!.inviteId;
}

/** 초대 → 수락 → 실제로 집 안까지 */
async function visit(owner: Joined, guest: Joined): Promise<string> {
  const id = await invited(owner, guest);
  const n = guest.visits.length;
  const r = await accept(guest, id);
  expect(r).toMatchObject({ ok: true, action: 'accept', status: 'accepted' });
  await until(() => guest.visits.length > n && serverPlayer(guest).space === serverPlayer(owner).space);
  return id;
}

async function kick(owner: Joined, visitorId: unknown): Promise<HomeVisitResultEvent> {
  const n = owner.kicks.length;
  owner.room.send(MESSAGE.KICK_HOME_VISITOR, { visitorId });
  await until(() => owner.kicks.length > n);
  return owner.kicks.at(-1)!;
}

function toInteriorDoor(j: Joined) {
  const p = serverPlayer(j);
  const interior = getHouseInterior(p.space)!;
  p.x = interior.door.x;
  p.z = interior.door.z - 0.6;
}

async function exitHouse(j: Joined): Promise<SpaceResultEvent> {
  const n = j.results.length;
  j.room.send(MESSAGE.EXIT_HOUSE, {});
  await until(() => j.results.length > n);
  return j.results.at(-1)!;
}

const latestVisitors = (owner: Joined) => owner.visitors.at(-1)?.visitors ?? [];

/** 손님을 마을로 돌려보낼 때 그 집 실내가 아직 등록돼 있었는지 기록 (실내를 먼저 풀면 손님이 갈 곳 없는 공간에 남는다) */
function trackReturns(owner: Joined) {
  const room = serverRoom(owner) as any;
  const calls: { space: string; registered: boolean }[] = [];
  const original = room.houses.forceReturn.bind(room.houses);
  room.houses.forceReturn = (body: any, now: number, occupied: unknown) => {
    calls.push({ space: body.space, registered: getHouseInterior(body.space) !== null });
    return original(body, now, occupied);
  };
  return calls;
}

async function leaveAll(...list: Joined[]) {
  for (const j of list) if (j.room.connection.isOpen) await j.room.leave();
}

async function setStored(userId: string, kind: HomeFurnitureKind, q: number) {
  await pg.query(
    `insert into public.owned_furniture (user_id, kind, quantity) values ($1, $2, $3)
     on conflict (user_id, kind) do update set quantity = excluded.quantity`,
    [userId, kind, q],
  );
}

beforeAll(async () => {
  const local = await openLocalDatabase();
  pg = local.pg;
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  const services = withDb(createTokenVerifier({ issuer: auth.issuer, keys: auth.keys }), local.db, 'local', auth);
  colyseus = await boot(createGameServer(loadEnv({ NODE_ENV: 'test', LOCAL_SUPABASE: 'true', INVITE_RATE_LIMIT_PER_MINUTE: '1000' }), services));
  const o = await auth.createUser('homeguestowner@test.local', 'password-1234', '손님촌장');
  villageId = (await api('POST', '/villages', o.accessToken, { name: '손님 마을' })).body.villageId;
});
beforeEach(() => {
  VillageRoom.homeInvitePolicy = { ...HOME_INVITE_POLICY, sendCooldownMs: 0, repeatCooldownMs: 0 };
  VillageRoom.homeEditCooldownMs = 0;
});
afterEach(async () => {
  const list = opened.splice(0);
  for (const j of list) if (j.room.connection.isOpen) await j.room.leave().catch(() => undefined);
  await sleep(50);
});
afterAll(async () => {
  VillageRoom.homeInvitePolicy = { ...HOME_INVITE_POLICY };
  VillageRoom.homeEditCooldownMs = 200;
  await colyseus.shutdown();
});

describe('손님 입장', () => {
  it('수락하면 그 집에 들어간다: 같은 공간·겹치지 않는 자리, 손님에게만 배치, 주인에게만 손님 목록, 마을 사람에게는 아무것도', async () => {
    const { j: a, home } = await inHome('주인가');
    const b = await join(await newMember('손님나'));
    const c = await join(await newMember('마을다'));
    const cFrom = receivedCount(c);
    const bFrom = receivedCount(b);
    await visit(a, b);
    const space = serverPlayer(a).space;
    expect(serverPlayer(b).space).toBe(space);
    expect(Math.hypot(serverPlayer(a).x - serverPlayer(b).x, serverPlayer(a).z - serverPlayer(b).z)).toBeGreaterThanOrEqual(CHARACTER_CLEARANCE);
    expect(b.results.at(-1)).toEqual({ ok: true, space });
    // 손님에게: 공간·주인 이름·집 모양·가구만
    const v = b.visits.at(-1)!;
    expect(Object.keys(v).sort()).toEqual(['balconyBuilt', 'furniture', 'ownerName', 'space', 'template']);
    expect(v).toMatchObject({ space, ownerName: '주인가', template: home.template });
    expect(v.furniture.map((f) => f.id).sort()).toEqual(home.furniture.map((f) => f.id).sort());
    // 주인에게: 방문 식별자 + 이름 (사용자 id 아님)
    await until(() => latestVisitors(a).length === 1);
    const listed = latestVisitors(a)[0];
    expect(Object.keys(listed).sort()).toEqual(['name', 'visitorId']);
    expect(listed.name).toBe('손님나');
    expect(listed.visitorId).toMatch(/^[A-Za-z0-9_-]{24}$/);
    expect(listed.visitorId).not.toBe(b.member.userId);
    // 서로 보이고, 마을의 C 에게는 둘 다 보이지 않는다
    await until(() => sees(a, b) && sees(b, a) && !sees(c, a) && !sees(c, b));
    await sleep(150);
    // 손님 B 가 받은 것: 방문 메시지에 주인 userId 없음, 보관함·revision·MY_HOME 없음
    // (주인의 PlayerState.userId 는 마을에서 서로 보이는 사람끼리 원래 받는 값 — 방문 메시지·목록이 따로 더하지 않는다)
    expect(JSON.stringify(b.visits)).not.toContain(a.member.userId);
    const bRaw = received(b, bFrom);
    expect(bRaw.includes(Buffer.from('storage'))).toBe(false);
    expect(bRaw.includes(Buffer.from('revision'))).toBe(false);
    expect(bRaw.includes(Buffer.from(EVENT.MY_HOME))).toBe(false);
    expect(bRaw.includes(Buffer.from(listed.visitorId))).toBe(false);
    expect(b.homes).toEqual([]);
    // 마을의 C 가 받은 것: 집 id·가구 id·방문 관련 메시지·방문 식별자 없음
    const cRaw = received(c, cFrom);
    expect(cRaw.includes(Buffer.from(home.homeId))).toBe(false);
    for (const f of home.furniture) expect(cRaw.includes(Buffer.from(f.id))).toBe(false);
    for (const t of [EVENT.VISIT_HOME, EVENT.HOME_VISITORS, EVENT.HOME_INVITE]) expect(cRaw.includes(Buffer.from(t))).toBe(false);
    expect(cRaw.includes(Buffer.from(listed.visitorId))).toBe(false);
    // 방 상태(schema)에도 방문 정보가 없다
    expect(JSON.stringify(c.room.state.toJSON())).not.toContain(listed.visitorId);
    // 실내는 하나만 (주인이 등록한 것을 같이 쓴다), 집 등록도 주인 것 하나
    expect([...(serverRoom(a) as any).homeSpaces.keys()]).toEqual([a.member.userId]);
    expect(visitsOf(a).get(b.member.userId)).toMatchObject({ ownerUserId: a.member.userId, guestSessionId: b.room.sessionId, space });
    await leaveAll(a, b, c);
  });

  it('초대받지 않은 사람·다른 사람의 inviteId·homeId 를 알아도 들어갈 수 없다', async () => {
    const { j: a, home } = await inHome('막는주인');
    const b = await join(await newMember('진짜손님'));
    const c = await join(await newMember('남의초대'));
    const id = await invited(a, b);
    expect(codeOf(await accept(c, id))).toBe('not_invitee');
    expect(codeOf(await accept(c, 'x'.repeat(24), { homeId: home.homeId, ownerId: a.member.userId }))).toBe('invite_not_found');
    expect(serverPlayer(c).space).toBe('');
    // 초대는 그대로 남아 B 가 쓸 수 있다
    expect(invitesOf(a).get(id).status).toBe('pending');
    await leaveAll(a, b, c);
  });

  it('메시지의 homeId·ownerId 는 읽지 않는다 — 언제나 초대한 주인의 집으로', async () => {
    const { j: a } = await inHome('진짜집');
    const { j: d, home: dHome } = await inHome('다른집');
    const b = await join(await newMember('위조손님'));
    const id = await invited(a, b);
    const r = await accept(b, id, { homeId: dHome.homeId, ownerId: d.member.userId, userId: d.member.userId });
    expect(r.ok).toBe(true);
    await until(() => serverPlayer(b).space !== '');
    expect(serverPlayer(b).space).toBe(serverPlayer(a).space);
    expect(visitsOf(a).count(d.member.userId)).toBe(0);
    await leaveAll(a, d, b);
  });

  it('만료·취소·이미 쓴 초대로는 들어갈 수 없다', async () => {
    VillageRoom.homeInvitePolicy = { ...HOME_INVITE_POLICY, ttlMs: 400, sendCooldownMs: 0, repeatCooldownMs: 0 };
    const { j: a } = await inHome('초대검사');
    const b = await join(await newMember('만료손님'));
    const c = await join(await newMember('취소손님'));
    const expired = await invited(a, b);
    await until(() => b.updates.some((u) => u.inviteId === expired && u.status === 'expired'));
    expect(codeOf(await accept(b, expired))).toBe('invite_expired');
    const cancelled = await invited(a, c);
    expect(codeOf(await request(a, MESSAGE.CANCEL_HOME_INVITE, { inviteId: cancelled }))).toBe('ok');
    expect(codeOf(await accept(c, cancelled))).toBe('already_handled');
    expect(serverPlayer(b).space).toBe('');
    expect(serverPlayer(c).space).toBe('');
    // 이미 쓴 초대: 들어갔다가 나와서 다시
    VillageRoom.homeInvitePolicy = { ...HOME_INVITE_POLICY, sendCooldownMs: 0, repeatCooldownMs: 0 };
    const used = await visit(a, b);
    await sleep(SWITCH_WAIT);
    toInteriorDoor(b);
    expect((await exitHouse(b)).ok).toBe(true);
    await sleep(SWITCH_WAIT);
    expect(codeOf(await accept(b, used))).toBe('already_handled');
    expect(serverPlayer(b).space).toBe('');
    await leaveAll(a, b, c);
  });

  it('주인이 집에서 나갔거나 잠깐 끊긴 동안에는 들어갈 수 없다', async () => {
    const { j: a } = await inHome('자리비움');
    const b = await join(await newMember('기다린손님'));
    const id = await invited(a, b);
    const room = serverRoom(a);
    const { sessionId, reconnectionToken } = a.room;
    a.room.reconnection.enabled = false;
    a.room.connection.close();
    await until(() => room.state.players.get(sessionId)?.connected === false);
    expect(codeOf(await accept(b, id))).toBe('owner_reconnecting');
    expect(serverPlayer(b).space).toBe('');
    const back = (await colyseus.sdk.reconnect(reconnectionToken)) as ClientRoom<any, any>;
    const a2 = listen(back, a.member);
    await until(() => back.state?.players?.get(sessionId)?.connected === true);
    // 다시 붙은 뒤에는 같은 초대로 들어간다
    expect(codeOf(await accept(b, id))).toBe('ok');
    await until(() => serverPlayer(b).space !== '');
    await leaveAll(a2, b);

    const { j: e } = await inHome('나간주인');
    const f = await join(await newMember('늦은손님'));
    const id2 = await invited(e, f);
    await sleep(SWITCH_WAIT);
    toInteriorDoor(e);
    expect((await exitHouse(e)).ok).toBe(true);
    expect(codeOf(await accept(f, id2))).toBe('already_handled');
    expect(serverPlayer(f).space).toBe('');
    await leaveAll(e, f);
  });

  it('다른 집을 방문 중이거나, 점프·다른 일을 하는 중이면 들어갈 수 없다 (초대는 그대로)', async () => {
    const { j: a } = await inHome('첫째집');
    const { j: d } = await inHome('둘째집');
    const b = await join(await newMember('바쁜손님'));
    await visit(a, b);
    // 방문 중인 사람에게는 다른 주인이 초대할 수 없다
    expect(codeOf(await invite(d, b))).toBe('target_not_in_village');
    const c = await join(await newMember('낚시중'));
    const id = await invited(d, c);
    serverPlayer(c).action = 'fishing';
    expect(codeOf(await accept(c, id))).toBe('target_busy');
    serverPlayer(c).action = '';
    c.room.send(MESSAGE.JUMP, {});
    await until(() => serverPlayer(c).jumpSeq > 0);
    expect(codeOf(await accept(c, id))).toBe('target_busy');
    expect(serverPlayer(c).space).toBe('');
    expect(invitesOf(d).get(id).status).toBe('pending');
    await sleep(900); // 착지
    expect(codeOf(await accept(c, id))).toBe('ok');
    await leaveAll(a, d, b, c);
  });

  it('들어설 빈자리가 없으면 거절하고, 초대·공간·위치는 그대로 (초대를 잘못 쓰지 않는다)', async () => {
    VillageRoom.homeInvitePolicy = { ...HOME_INVITE_POLICY, sendCooldownMs: 0, repeatCooldownMs: 0, maxGuests: 5 };
    const { j: a } = await inHome('꽉찬자리');
    const guests: Joined[] = [];
    for (let i = 0; i < 4; i++) {
      const g = await join(await newMember(`자리${i}`));
      await visit(a, g);
      guests.push(g);
    }
    // 주인과 손님 넷이 입장 자리 후보 다섯 곳을 모두 차지한 상태
    const interior = getHouseInterior(serverPlayer(a).space)!;
    const offsets = [0, -1.1, 1.1, -2.2, 2.2];
    [a, ...guests].forEach((j, i) => {
      serverPlayer(j).x = interior.spawn.x + offsets[i];
      serverPlayer(j).z = interior.spawn.z;
    });
    const late = await join(await newMember('늦게온'));
    const before = { x: serverPlayer(late).x, z: serverPlayer(late).z };
    const id = await invited(a, late);
    expect(codeOf(await accept(late, id))).toBe('spawn_blocked');
    expect(serverPlayer(late).space).toBe('');
    expect(serverPlayer(late)).toMatchObject(before);
    expect(invitesOf(a).get(id).status).toBe('pending');
    expect(visitsOf(a).count(a.member.userId)).toBe(4);
    // 한 명이 비켜서면 같은 초대로 들어간다
    serverPlayer(guests[0]).x += 0.5;
    serverPlayer(guests[0]).z -= 1.5;
    expect(codeOf(await accept(late, id))).toBe('ok');
    await leaveAll(a, ...guests, late);
  });
});

describe('손님 슬롯 (방문 중 + 활성 초대 ≤ 4)', () => {
  it('손님 4명까지 들어오고, 4명이 있는 동안 새 초대는 안 된다. 한 명이 나가면 슬롯이 돌아온다', async () => {
    const { j: a } = await inHome('넷까지');
    const guests: Joined[] = [];
    for (let i = 0; i < 4; i++) {
      const g = await join(await newMember(`넷${i}`));
      await visit(a, g);
      guests.push(g);
    }
    expect(visitsOf(a).count(a.member.userId)).toBe(4);
    const fifth = await join(await newMember('다섯째'));
    expect(codeOf(await invite(a, fifth))).toBe('invite_limit');
    await until(() => latestVisitors(a).length === 4);
    expect(codeOf(await kick(a, latestVisitors(a)[0].visitorId))).toBe('ok');
    expect(visitsOf(a).count(a.member.userId)).toBe(3);
    expect(codeOf(await invite(a, fifth))).toBe('ok');
    await leaveAll(a, ...guests, fifth);
  });

  it('손님 3명 + 대기 초대 1개면 추가 초대 불가. 대기·수락(accepted) 초대 모두 슬롯을 차지한다', async () => {
    const { j: a } = await inHome('셋하나');
    const guests: Joined[] = [];
    for (let i = 0; i < 3; i++) {
      const g = await join(await newMember(`셋${i}`));
      await visit(a, g);
      guests.push(g);
    }
    const p = await join(await newMember('대기초대'));
    const q = await join(await newMember('추가초대'));
    const id = await invited(a, p);
    expect(codeOf(await invite(a, q))).toBe('invite_limit');
    // accepted 상태로 바뀌어도 그대로 슬롯을 차지하고, 그 초대로 들어갈 수 있다 (손님 수 3 → 4, 합계는 그대로)
    expect(invitesOf(a).accept(invitesOf(a).get(id))).toEqual({ ok: true });
    expect(codeOf(await invite(a, q))).toBe('invite_limit');
    expect(codeOf(await accept(p, id))).toBe('ok');
    await until(() => serverPlayer(p).space !== '');
    expect(visitsOf(a).count(a.member.userId)).toBe(4);
    expect(invitesOf(a).size).toBe(0);
    expect(codeOf(await invite(a, q))).toBe('invite_limit');
    await leaveAll(a, ...guests, p, q);
  });

  it('입장할 때 슬롯이 이미 차 있으면 house_full (정책이 줄어든 경우) — 초대는 쓰이지 않는다', async () => {
    const { j: a } = await inHome('줄어든정원');
    const b = await join(await newMember('먼저손님'));
    await visit(a, b);
    const c = await join(await newMember('나중손님'));
    const id = await invited(a, c);
    VillageRoom.homeInvitePolicy = { ...HOME_INVITE_POLICY, sendCooldownMs: 0, repeatCooldownMs: 0, maxGuests: 1 };
    expect(codeOf(await accept(c, id))).toBe('house_full');
    expect(serverPlayer(c).space).toBe('');
    expect(invitesOf(a).get(id).status).toBe('pending');
    await leaveAll(a, b, c);
  });

  it('같은 초대로 두 번 동시에 수락해도 한 번만 들어가고 손님 수는 1', async () => {
    const { j: a } = await inHome('중복수락');
    const b = await join(await newMember('두번수락'));
    const id = await invited(a, b);
    const n = b.replies.length;
    b.room.send(MESSAGE.ACCEPT_HOME_INVITE, { inviteId: id });
    b.room.send(MESSAGE.ACCEPT_HOME_INVITE, { inviteId: id });
    await until(() => b.replies.length >= n + 2);
    expect(b.replies.slice(n).map(codeOf).sort()).toEqual(['already_handled', 'ok']);
    expect(visitsOf(a).count(a.member.userId)).toBe(1);
    expect(b.visits).toHaveLength(1);
    await leaveAll(a, b);
  });
});

describe('StateView', () => {
  it('같은 집의 손님 둘과 주인이 서로 보이고, 마을 사람은 아무도 못 본다. 나간 손님은 집 안 사람을 더 이상 못 본다', async () => {
    const { j: a } = await inHome('보기주인');
    const b = await join(await newMember('보기손님1'));
    const d = await join(await newMember('보기손님2'));
    const c = await join(await newMember('보기마을'));
    await visit(a, b);
    await visit(a, d);
    await until(() => sees(a, b) && sees(a, d) && sees(b, d) && sees(d, b) && sees(b, a));
    expect(sees(c, a) || sees(c, b) || sees(c, d)).toBe(false);
    // B 가 나간다 → B 는 집 안의 A·D 를 더 이상 못 본다. B 는 마을 사람이 되어 (원래 규칙대로) 모두에게 마을 좌표로 보인다
    await sleep(SWITCH_WAIT);
    toInteriorDoor(b);
    expect((await exitHouse(b)).ok).toBe(true);
    await until(() => !sees(b, a) && !sees(b, d) && sees(c, b));
    expect(c.room.state.players.get(b.room.sessionId).space).toBe('');
    expect(a.room.state.players.get(b.room.sessionId).space).toBe('');
    // D 를 내보낸 뒤에도 C 는 집 안 사람(A)을 볼 수 없다
    await until(() => latestVisitors(a).length === 1);
    expect(codeOf(await kick(a, latestVisitors(a)[0].visitorId))).toBe('ok');
    await until(() => sees(c, d) && !sees(d, a));
    expect(sees(c, a)).toBe(false);
    await leaveAll(a, b, d, c);
  });
});

describe('인사 이벤트 범위 (4-11단계)', () => {
  /** 서버가 가진 위치를 옮긴다 (인사 거리 맞추기용) */
  function standBeside(j: Joined, other: Joined, dx: number) {
    const p = serverPlayer(j);
    const o = serverPlayer(other);
    p.x = o.x + dx;
    p.z = o.z;
  }
  const greets = (j: Joined) => j.social.filter((e) => e.kind === 'greet');

  it('개인 집 안 인사는 같은 집 사람(주인·손님)에게만, 마을·다른 집 사람과 최근 기록에는 없다. 마을 인사는 지금처럼 모두에게', async () => {
    const { j: a } = await inHome('인사주인');
    const { j: e } = await inHome('인사옆집');
    const b = await join(await newMember('인사손님1'));
    const d = await join(await newMember('인사손님2'));
    const c = await join(await newMember('인사마을1'));
    const f = await join(await newMember('인사마을2'));
    await visit(a, b);
    await visit(a, d);
    const homeSpace = serverPlayer(a).space;
    expect(serverPlayer(e).space).not.toBe(homeSpace);
    const cMark = receivedCount(c);
    const fMark = receivedCount(f);
    const eMark = receivedCount(e);

    // 1) 주인 → 손님1: 주인·손님1·손님2 가 받는다
    standBeside(a, b, 0.6);
    a.room.send(MESSAGE.GREET, { targetSessionId: b.room.sessionId });
    await until(() => [a, b, d].every((j) => greets(j).some((g) => g.sessionId === a.room.sessionId)));
    const g1 = greets(b).find((g) => g.sessionId === a.room.sessionId)!;
    // 받는 형식은 마을 인사와 같다
    expect(g1).toMatchObject({ kind: 'greet', name: '인사주인', targetName: '인사손님1', targetSessionId: b.room.sessionId, targetUserId: b.member.userId });
    expect(typeof g1.id).toBe('number');
    expect(typeof g1.at).toBe('number');

    // 2) 손님1 → 주인 (메시지에 공간·집·사용자 id 를 위조해 넣어도 범위는 서버가 가진 공간으로 정해진다)
    standBeside(b, a, 0.6);
    b.room.send(MESSAGE.GREET, { targetSessionId: a.room.sessionId, space: '', homeId: 'x', userId: c.member.userId, ownerId: c.member.userId });
    await until(() => [a, d].every((j) => greets(j).some((g) => g.sessionId === b.room.sessionId)));
    expect(greets(b).some((g) => g.sessionId === b.room.sessionId)).toBe(true);

    // 3) 마을 사람이 집 안 사람에게 인사하려 해도 (공간을 위조해도) 거절된다
    c.room.send(MESSAGE.GREET, { targetSessionId: a.room.sessionId, space: homeSpace });
    await until(() => c.rejected.some((r) => r.action === 'greet'));

    // 4) 마을 인사: 마을 사람·집 안 사람 모두에게 (기존 동작 그대로) + 최근 기록에 남는다
    standBeside(c, f, 0.6);
    c.room.send(MESSAGE.GREET, { targetSessionId: f.room.sessionId });
    await until(() => [a, b, d, e, f, c].every((j) => greets(j).some((g) => g.sessionId === c.room.sessionId)));

    // 마을(C·F)·다른 집(E) 사람은 집 안 인사를 받지 않았다 — 메시지에도, 날것의 바이트에도 집 안 사람 이름이 없다
    for (const j of [c, f, e]) {
      expect(greets(j).filter((g) => g.sessionId === a.room.sessionId || g.sessionId === b.room.sessionId)).toEqual([]);
    }
    for (const [j, mark] of [[c, cMark], [f, fMark], [e, eMark]] as const) {
      const raw = received(j, mark);
      expect(raw.includes(Buffer.from('인사주인'))).toBe(false);
      expect(raw.includes(Buffer.from('인사손님1'))).toBe(false);
    }

    // 나중에 들어온 사람이 받는 최근 기록에도 집 안 인사는 없고 마을 인사는 있다
    const late = await join(await newMember('인사늦게'));
    await until(() => late.history.length > 0);
    const hist = late.history.at(-1)!.filter((h) => h.kind === 'greet');
    expect(hist.some((h) => h.sessionId === c.room.sessionId)).toBe(true);
    expect(hist.some((h) => h.sessionId === a.room.sessionId || h.sessionId === b.room.sessionId)).toBe(false);
    await leaveAll(a, e, b, d, c, f, late);
  });
});

describe('손님 권한', () => {
  it('손님은 가구를 보고 앉고 눕고 점프할 수 있다 (다른 집 가구 id 로는 안 된다)', async () => {
    const { j: a, home } = await inHome('쉼터주인');
    const { home: other, j: o } = await inHome('남의가구');
    const b = await join(await newMember('쉬는손님'));
    await visit(a, b);
    const space = serverPlayer(b).space;
    for (const kind of ['bed', 'sofa'] as const) {
      const piece = home.furniture.find((f) => f.kind === kind)!;
      const spot = findFurnitureSpot(space, piece.id, 0)!;
      serverPlayer(b).x = spot.stand.x;
      serverPlayer(b).z = spot.stand.z;
      await sleep(FURNITURE_TOGGLE_COOLDOWN_MS + 60);
      b.room.send(MESSAGE.USE_FURNITURE, { furnitureId: piece.id, spot: 0 });
      await until(() => serverPlayer(b).furnitureAction !== '');
      expect(serverPlayer(b).furnitureAction).toBe(kind === 'bed' ? 'lie' : 'sit');
      // 주인 화면에도 손님이 그 가구를 쓰는 것이 보인다
      await until(() => a.room.state.players.get(b.room.sessionId)?.furnitureId === piece.id);
      await sleep(FURNITURE_TOGGLE_COOLDOWN_MS + 60);
      b.room.send(MESSAGE.LEAVE_FURNITURE, {});
      await until(() => serverPlayer(b).furnitureAction === '');
    }
    const n = b.rejected.length;
    b.room.send(MESSAGE.USE_FURNITURE, { furnitureId: other.furniture.find((f) => f.kind === 'sofa')!.id, spot: 0 });
    await until(() => b.rejected.length > n);
    expect(b.rejected.at(-1)!.action).toBe('furniture');
    await sleep(100);
    b.room.send(MESSAGE.JUMP, {});
    await until(() => serverPlayer(b).jumpSeq > 0);
    await leaveAll(a, o, b);
  });

  it('손님은 꾸미기·주인 보관함·초대·내보내기를 할 수 없다', async () => {
    const { j: a, home } = await inHome('권한주인');
    const b = await join(await newMember('권한손님'));
    const c = await join(await newMember('권한마을'));
    await visit(a, b);
    await until(() => latestVisitors(a).length === 1);
    const chair = home.furniture.find((f) => f.kind === 'chair')!;
    const editsOf = async (type: string, payload: unknown) => {
      const n = b.edits.length;
      b.room.send(type, payload);
      await until(() => b.edits.length > n);
      return b.edits.at(-1)!;
    };
    expect(await editsOf(MESSAGE.PLACE_HOME_FURNITURE, { kind: 'chair', x: 0, z: -1, rotStep: 0, revision: home.revision, homeId: home.homeId })).toMatchObject({ ok: false, code: 'not_owner', revision: null });
    expect(await editsOf(MESSAGE.MOVE_HOME_FURNITURE, { furnitureId: chair.id, x: chair.x, z: chair.z, rotStep: 1, revision: home.revision })).toMatchObject({ ok: false, code: 'not_owner' });
    expect(await editsOf(MESSAGE.REMOVE_HOME_FURNITURE, { furnitureId: chair.id, revision: home.revision })).toMatchObject({ ok: false, code: 'not_owner' });
    // 보관함 요청은 언제나 "내" 집 정보 — 주인의 집·보관함이 아니다
    b.room.send(MESSAGE.GET_MY_HOME, {});
    await until(() => b.homes.length > 0);
    const mine = b.homes.at(-1)!;
    expect(mine.ok && mine.home.homeId).not.toBe(home.homeId);
    // 초대·내보내기는 주인만
    expect(codeOf(await invite(b, c))).toBe('not_in_own_home');
    expect(codeOf(await kick(b, latestVisitors(a)[0].visitorId))).toBe('not_in_own_home');
    expect(serverPlayer(b).space).toBe(serverPlayer(a).space);
    await leaveAll(a, b, c);
  });
});

describe('나가기·내보내기', () => {
  it('손님이 현관으로 나가면 들어가기 전 마을 위치로, 방문 끝 알림·주인 목록 갱신. 두 번 나가도 안전', async () => {
    const { j: a } = await inHome('배웅주인');
    const b = await join(await newMember('나가는손님'));
    const before = { x: serverPlayer(b).x, z: serverPlayer(b).z, rotY: serverPlayer(b).rotY };
    await visit(a, b);
    await sleep(SWITCH_WAIT);
    toInteriorDoor(b);
    expect((await exitHouse(b)).ok).toBe(true);
    expect(serverPlayer(b).space).toBe('');
    expect(serverPlayer(b).x).toBeCloseTo(before.x, 3);
    expect(serverPlayer(b).z).toBeCloseTo(before.z, 3);
    await until(() => b.ended.length > 0 && latestVisitors(a).length === 0);
    expect(b.ended.at(-1)).toMatchObject({ reason: 'left' });
    expect(visitsOf(a).size).toBe(0);
    expect((await exitHouse(b)).ok).toBe(false);
    await leaveAll(a, b);
  });

  it('들어가기 전 자리를 다른 사람이 차지했으면 입구 근처 빈자리로', async () => {
    const { j: a } = await inHome('막힌자리주인');
    const b = await join(await newMember('돌아온손님'));
    const c = await join(await newMember('자리차지'));
    const before = { x: serverPlayer(b).x, z: serverPlayer(b).z };
    await visit(a, b);
    serverPlayer(c).x = before.x;
    serverPlayer(c).z = before.z;
    await sleep(SWITCH_WAIT);
    toInteriorDoor(b);
    expect((await exitHouse(b)).ok).toBe(true);
    const p = serverPlayer(b);
    expect(p.space).toBe('');
    expect(Math.hypot(p.x - before.x, p.z - before.z)).toBeGreaterThanOrEqual(CHARACTER_CLEARANCE);
    const step = doorstep(HOME_GATE);
    expect(Math.hypot(p.x - step.x, p.z - step.z)).toBeLessThan(3);
    await leaveAll(a, b, c);
  });

  it('주인은 언제든 내보낼 수 있다 (현관 거리·쿨다운 상관없이). 다시 내보내기·없는 id·다른 집 주인은 visitor_not_found', async () => {
    const { j: a } = await inHome('내보내는주인');
    const { j: d } = await inHome('옆집주인');
    const b = await join(await newMember('내보내질손님'));
    const before = { x: serverPlayer(b).x, z: serverPlayer(b).z };
    await visit(a, b);
    await until(() => latestVisitors(a).length === 1);
    const visitorId = latestVisitors(a)[0].visitorId;
    expect(codeOf(await kick(d, visitorId))).toBe('visitor_not_found');
    expect(codeOf(await kick(a, 42))).toBe('invalid_message');
    expect(await kick(a, visitorId)).toEqual({ ok: true, action: 'kick', visitorId });
    expect(serverPlayer(b).space).toBe('');
    expect(serverPlayer(b).x).toBeCloseTo(before.x, 3);
    expect(serverPlayer(b).z).toBeCloseTo(before.z, 3);
    await until(() => b.ended.length > 0 && latestVisitors(a).length === 0);
    expect(b.ended.at(-1)).toMatchObject({ reason: 'kicked' });
    expect(codeOf(await kick(a, visitorId))).toBe('visitor_not_found');
    await leaveAll(a, d, b);
  });

  it('앉거나 누운 손님을 내보내거나 주인이 떠나면 가구 자리 예약이 풀린다', async () => {
    const { j: a, home } = await inHome('예약주인');
    const b = await join(await newMember('앉은손님'));
    const d = await join(await newMember('누운손님'));
    await visit(a, b);
    await visit(a, d);
    const space = serverPlayer(a).space;
    const room = serverRoom(a) as any;
    const sofa = home.furniture.find((f) => f.kind === 'sofa')!;
    const bed = home.furniture.find((f) => f.kind === 'bed')!;
    for (const [j, piece] of [[b, sofa], [d, bed]] as const) {
      const spot = findFurnitureSpot(space, piece.id, 0)!;
      serverPlayer(j).x = spot.stand.x;
      serverPlayer(j).z = spot.stand.z;
      await sleep(FURNITURE_TOGGLE_COOLDOWN_MS + 60);
      j.room.send(MESSAGE.USE_FURNITURE, { furnitureId: piece.id, spot: 0 });
      await until(() => serverPlayer(j).furnitureAction !== '');
    }
    expect(room.furniture.isFurnitureInUse(space, sofa.id)).toBe(true);
    await until(() => latestVisitors(a).length === 2);
    const bVisit = latestVisitors(a).find((v) => v.name === '앉은손님')!;
    expect(codeOf(await kick(a, bVisit.visitorId))).toBe('ok');
    expect(room.furniture.isFurnitureInUse(space, sofa.id)).toBe(false);
    expect(serverPlayer(b).furnitureAction).toBe('');
    // 주인이 떠나면 누운 손님도 일어나 마을로
    const returns = trackReturns(a);
    await a.room.leave();
    await until(() => serverPlayer(d).space === '');
    expect(serverPlayer(d).furnitureAction).toBe('');
    expect(room.furniture.isFurnitureInUse(space, bed.id)).toBe(false);
    expect(returns).toEqual([{ space, registered: true }]);
    await leaveAll(b, d);
  });
});

describe('주인이 집을 떠날 때', () => {
  it('현관으로 나가면 손님을 먼저 마을로 돌려보낸 뒤 실내 등록을 푼다', async () => {
    const { j: a } = await inHome('먼저배웅');
    const b = await join(await newMember('배웅받는손님'));
    const d = await join(await newMember('배웅받는손님2'));
    await visit(a, b);
    await visit(a, d);
    const space = serverPlayer(a).space;
    const returns = trackReturns(a);
    await sleep(SWITCH_WAIT);
    toInteriorDoor(a);
    expect((await exitHouse(a)).ok).toBe(true);
    expect(returns).toEqual([
      { space, registered: true },
      { space, registered: true },
    ]);
    expect(serverPlayer(b).space).toBe('');
    expect(serverPlayer(d).space).toBe('');
    expect(getHouseInterior(space)).toBeNull();
    expect(visitsOf(a).size).toBe(0);
    await until(() => b.ended.length > 0 && d.ended.length > 0);
    expect(b.ended.at(-1)).toMatchObject({ reason: 'owner_left', space });
    await leaveAll(a, b, d);
  });

  it('주인이 잠깐 끊긴 동안 손님은 그대로, 재접속 대기가 끝나 완전히 떠나면 손님을 먼저 돌려보낸다', async () => {
    const { j: a } = await inHome('끊긴주인');
    const b = await join(await newMember('남은손님'));
    await visit(a, b);
    const space = serverPlayer(a).space;
    const room = serverRoom(a) as any;
    const { sessionId } = a.room;
    a.room.reconnection.enabled = false;
    a.room.connection.close();
    await until(() => room.state.players.get(sessionId)?.connected === false);
    await sleep(200);
    expect(serverPlayer(b).space).toBe(space);
    expect(getHouseInterior(space)).not.toBeNull();
    const returns = trackReturns(b);
    // 재접속 대기 시간이 끝난 것과 같게: 대기를 끝내면 onLeave 로 완전히 떠난다
    room.reconnections.get(sessionId)?.reject(new Error('timeout'));
    await until(() => serverPlayer(b).space === '');
    expect(returns).toEqual([{ space, registered: true }]);
    expect(getHouseInterior(space)).toBeNull();
    await until(() => b.ended.some((e) => e.reason === 'owner_left'));
    await leaveAll(b);
  });

  it('주인이 다른 창으로 넘어가도 집·손님은 그대로이고, 예전 연결이 정리될 때 손님을 내보내지 않는다', async () => {
    const am = await newMember('창바꾼주인');
    const a = await join(am);
    await goHome(a);
    const b = await join(await newMember('계속손님'));
    await visit(a, b);
    const space = serverPlayer(a).space;
    const a2 = await join(am);
    await until(() => a2.visitors.length > 0);
    expect(latestVisitors(a2).map((v) => v.name)).toEqual(['계속손님']);
    await sleep(300);
    expect(serverPlayer(a2).space).toBe(space);
    expect(serverPlayer(b).space).toBe(space);
    expect(getHouseInterior(space)).not.toBeNull();
    expect(b.ended).toEqual([]);
    await until(() => sees(a2, b) && sees(b, a2));
    // 새 창의 주인이 나가면 그때 손님이 돌아간다
    await sleep(SWITCH_WAIT);
    toInteriorDoor(a2);
    expect((await exitHouse(a2)).ok).toBe(true);
    expect(serverPlayer(b).space).toBe('');
    await leaveAll(a2, b);
  });

  it('모두 떠나 방이 닫히면 방문 기록이 남지 않는다', async () => {
    const { j: a } = await inHome('닫힌집');
    const b = await join(await newMember('마지막손님'));
    await visit(a, b);
    const room = serverRoom(a) as any;
    let disposed = false;
    const original = room.onDispose.bind(room);
    room.onDispose = async () => {
      await original();
      disposed = true;
    };
    await leaveAll(b, a);
    await until(() => disposed);
    expect(room.homeVisits.size).toBe(0);
  });
});

describe('손님의 재접속·다른 창', () => {
  it('손님이 잠깐 끊겼다 다시 붙으면 집 안 그대로이고 배치를 다시 받는다', async () => {
    const { j: a } = await inHome('재접속주인');
    const b = await join(await newMember('재접속손님'));
    await visit(a, b);
    const space = serverPlayer(a).space;
    const { sessionId, reconnectionToken } = b.room;
    b.room.reconnection.enabled = false;
    b.room.connection.close();
    await sleep(300);
    const back = (await colyseus.sdk.reconnect(reconnectionToken)) as ClientRoom<any, any>;
    const b2 = listen(back, b.member);
    await until(() => back.state?.players?.get(sessionId)?.connected === true && b2.visits.length > 0);
    expect(b2.visits.at(-1)!.space).toBe(space);
    expect(serverRoom(a).state.players.get(sessionId)!.space).toBe(space);
    await leaveAll(a, b2);
  });

  it('손님이 다른 창으로 넘어가면 방문이 새 연결로 옮겨지고, 내보내기도 새 연결에 적용된다', async () => {
    const { j: a } = await inHome('창손님주인');
    const bm = await newMember('창바꾼손님');
    const b = await join(bm);
    await visit(a, b);
    const space = serverPlayer(a).space;
    const b2 = await join(bm);
    await until(() => b2.visits.length > 0);
    expect(serverPlayer(b2).space).toBe(space);
    expect(visitsOf(a).get(bm.userId).guestSessionId).toBe(b2.room.sessionId);
    await until(() => sees(a, b2));
    await until(() => latestVisitors(a).length === 1);
    expect(codeOf(await kick(a, latestVisitors(a)[0].visitorId))).toBe('ok');
    expect(serverPlayer(b2).space).toBe('');
    await until(() => b2.ended.length > 0);
    await leaveAll(a, b2);
  });

  it('손님이 완전히 떠나면 기록이 지워지고 주인 목록이 바뀐다', async () => {
    const { j: a } = await inHome('떠난손님주인');
    const b = await join(await newMember('떠난손님'));
    await visit(a, b);
    await until(() => latestVisitors(a).length === 1);
    await b.room.leave();
    await until(() => latestVisitors(a).length === 0);
    expect(visitsOf(a).size).toBe(0);
    expect((serverRoom(a) as any).houses.villagePose({ userId: b.member.userId, space: '', x: 1, z: 2, rotY: 0 })).toEqual({ x: 1, z: 2, rotY: 0 });
    await leaveAll(a);
  });
});

describe('방문 중 가구 배치 바꾸기', () => {
  it('주인이 놓기·옮기기·넣기를 하면 손님에게 배치만 간다 (보관함·revision 없음, 마을 사람에게는 없음)', async () => {
    const { j: a } = await inHome('꾸미는주인');
    const b = await join(await newMember('구경손님'));
    const c = await join(await newMember('모르는마을'));
    await setStored(a.member.userId, 'chair', 1);
    await visit(a, b);
    const space = serverPlayer(a).space;
    const bFrom = receivedCount(b);
    const cFrom = receivedCount(c);
    const editA = async (type: string, payload: Record<string, unknown>) => {
      const n = a.edits.length;
      const m = b.layouts.length;
      a.room.send(type, { ...payload, revision: latestHome(a).revision });
      await until(() => a.edits.length > n);
      expect(a.edits.at(-1)!.ok).toBe(true);
      await until(() => b.layouts.length > m);
      return b.layouts.at(-1)!;
    };
    const placed = await editA(MESSAGE.PLACE_HOME_FURNITURE, { kind: 'chair', x: 0, z: -1, rotStep: 0 });
    expect(Object.keys(placed).sort()).toEqual(['balconyBuilt', 'furniture', 'space', 'template']);
    const newId = (a.edits.at(-1) as Extract<HomeEditResultEvent, { ok: true }>).furnitureId;
    expect(placed.furniture.some((f) => f.id === newId)).toBe(true);
    expect(getHouseInterior(space)!.furniture.some((f) => f.id === newId)).toBe(true);
    const moved = await editA(MESSAGE.MOVE_HOME_FURNITURE, { furnitureId: newId, x: 0, z: -1, rotStep: 1 });
    expect(moved.furniture.find((f) => f.id === newId)!.rotY).not.toBe(placed.furniture.find((f) => f.id === newId)!.rotY);
    const removed = await editA(MESSAGE.REMOVE_HOME_FURNITURE, { furnitureId: newId });
    expect(removed.furniture.some((f) => f.id === newId)).toBe(false);
    expect(removed.furniture).toEqual(latestHome(a).furniture);
    await sleep(100);
    const bRaw = received(b, bFrom);
    expect(bRaw.includes(Buffer.from('storage'))).toBe(false);
    expect(bRaw.includes(Buffer.from('revision'))).toBe(false);
    expect(bRaw.includes(Buffer.from(EVENT.MY_HOME))).toBe(false);
    expect(received(c, cFrom).includes(Buffer.from(EVENT.HOME_LAYOUT_UPDATE))).toBe(false);
    expect(c.layouts).toEqual([]);
    await leaveAll(a, b, c);
  });

  it('손님이 쓰고 있는 가구는 주인도 옮기거나 넣을 수 없다 (in_use)', async () => {
    const { j: a, home } = await inHome('사용중주인');
    const b = await join(await newMember('사용중손님'));
    await visit(a, b);
    const space = serverPlayer(a).space;
    const sofa = home.furniture.find((f) => f.kind === 'sofa')!;
    const spot = findFurnitureSpot(space, sofa.id, 0)!;
    serverPlayer(b).x = spot.stand.x;
    serverPlayer(b).z = spot.stand.z;
    await sleep(FURNITURE_TOGGLE_COOLDOWN_MS + 60);
    b.room.send(MESSAGE.USE_FURNITURE, { furnitureId: sofa.id, spot: 0 });
    await until(() => serverPlayer(b).furnitureAction === 'sit');
    const n = a.edits.length;
    a.room.send(MESSAGE.REMOVE_HOME_FURNITURE, { furnitureId: sofa.id, revision: home.revision });
    await until(() => a.edits.length > n);
    expect(a.edits.at(-1)).toMatchObject({ ok: false, code: 'in_use' });
    expect(b.layouts).toEqual([]);
    await leaveAll(a, b);
  });
});
