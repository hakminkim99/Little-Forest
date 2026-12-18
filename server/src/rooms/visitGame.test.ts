/**
 * 업데이트 21-C 방문 놀이(가위바위보·주사위) 서버 연결 — 실제 서버 + 실제 WebSocket 클라이언트, DB 는 로컬 PGlite.
 *
 * 확인하는 것
 *  - 집 안에 주인과 손님이 둘일 때 신청·수락 → 가위바위보·주사위를 끝까지 → 둘 다 소액 도토리 (DB)
 *  - 가위바위보 선택이 공개 전에는 상대가 받은 어떤 바이트에도 없다 (받은 메시지 원본을 검사), 공개 뒤에는 결과가 서로 맞는다
 *  - 클라가 결과·눈·보상을 넣어 보내도 무시 (서버가 정한다)
 *  - 셋 이상·집 밖·판이 이미 있을 때 거절, 한쪽이 나가면 판이 끝나고 보상 없음, 시간 초과
 *  - 같은 상대와 바로 이어서 한 판은 보상 없음 (쿨다운)
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { boot, type ColyseusTestServer } from '@colyseus/testing';
import { Room as SdkRoom, type Room as ClientRoom } from '@colyseus/sdk';
import type { PGlite } from '@electric-sql/pglite';
import {
  EVENT,
  HOME_GATE,
  HOME_INVITE_POLICY,
  HOUSE_TRANSITION_COOLDOWN_MS,
  MESSAGE,
  ROOM_NAME,
  VISIT_GAME_REWARD,
  VISIT_GAME_REWARD_DAILY_MAX,
  doorstep,
  getHouseInterior,
  type HomeInviteEvent,
  type HomeInviteResultEvent,
  type HomeInviteUpdateEvent,
  type MyHome,
  type MyHomeEvent,
  type PlayerDataEvent,
  type RejectedEvent,
  type SpaceResultEvent,
  type VisitGameEvent,
  type VisitGameRewardEvent,
  type VisitGameView,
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
  const u = await auth.createUser(`visitgame${++userCount}@test.local`, 'password-1234', name);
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
  invites: HomeInviteEvent[];
  replies: HomeInviteResultEvent[];
  updates: HomeInviteUpdateEvent[];
  visits: VisitHomeEvent[];
  /** 방문 놀이 화면 (서버가 나에게만 보낸 값) */
  views: VisitGameView[];
  gameRewards: VisitGameRewardEvent[];
}

/** 이 테스트에서 연 연결 (실패해도 다음 테스트가 가득 찬 방을 만나지 않게 끝나면 모두 닫는다) */
const opened: Joined[] = [];

function listen(room: ClientRoom<any, any>, member: Member): Joined {
  const j: Joined = { member, room, rejected: [], results: [], homes: [], invites: [], replies: [], updates: [], visits: [], views: [], gameRewards: [] };
  opened.push(j);
  room.onMessage(EVENT.REJECTED, (e: RejectedEvent) => j.rejected.push(e));
  room.onMessage(EVENT.SPACE_RESULT, (e: SpaceResultEvent) => j.results.push(e));
  room.onMessage(EVENT.MY_HOME, (e: MyHomeEvent) => j.homes.push(e));
  room.onMessage(EVENT.HOME_INVITE, (e: HomeInviteEvent) => j.invites.push(e));
  room.onMessage(EVENT.HOME_INVITE_RESULT, (e: HomeInviteResultEvent) => j.replies.push(e));
  room.onMessage(EVENT.HOME_INVITE_UPDATE, (e: HomeInviteUpdateEvent) => j.updates.push(e));
  room.onMessage(EVENT.VISIT_HOME, (e: VisitHomeEvent) => j.visits.push(e));
  room.onMessage(EVENT.VISIT_GAME, (e: VisitGameEvent) => j.views.push(e.view));
  room.onMessage(EVENT.VISIT_GAME_REWARD, (e: VisitGameRewardEvent) => j.gameRewards.push(e));
  for (const t of [EVENT.VILLAGE_INFO, EVENT.GATHER_STATE, EVENT.SAVE_STATUS, EVENT.HOME_VISITORS, EVENT.HOME_VISIT_ENDED, EVENT.HOME_LAYOUT_UPDATE, EVENT.HOME_FARM, EVENT.SOCIAL, EVENT.SOCIAL_HISTORY]) room.onMessage(t, () => undefined);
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




const acornsOf = async (u: string) => Number((await pg.query<{ c: number }>('select currency as c from public.player_progress where user_id = $1', [u])).rows[0].c);
const lastView = (j: Joined) => j.views.at(-1);
const gamesOf = (j: Joined) => (serverRoom(j) as any).visitGames as { size: number; tick(): void; games: Map<string, any> };

/** 방 안의 주인(내 집)과 손님 한 명. 손님은 초대를 받아 집 안까지 들어간 상태 */
async function pairInHome(ownerName: string, guestName: string) {
  const { j: owner } = await inHome(ownerName);
  const guest = await join(await newMember(guestName));
  await visit(owner, guest);
  return { owner, guest };
}

/** 서로 다른 두 연결에서 같은 시점에 본 화면이 나올 때까지 기다린다 */
const untilPhase = (j: Joined, phase: VisitGameView['phase'], timeout = 4000) => until(() => lastView(j)?.phase === phase, timeout);

/** 신청 → 수락 → 선택 단계 */
async function startGame(a: Joined, b: Joined, kind: 'rps' | 'dice' = 'rps') {
  a.room.send(MESSAGE.VISIT_GAME_INVITE, { kind });
  await untilPhase(b, 'invited');
  b.room.send(MESSAGE.VISIT_GAME_ACCEPT, {});
  await untilPhase(a, 'play');
  await untilPhase(b, 'play');
}

beforeAll(async () => {
  const local = await openLocalDatabase();
  pg = local.pg;
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  const services = withDb(createTokenVerifier({ issuer: auth.issuer, keys: auth.keys }), local.db, 'local', auth);
  colyseus = await boot(createGameServer(loadEnv({ NODE_ENV: 'test', LOCAL_SUPABASE: 'true', INVITE_RATE_LIMIT_PER_MINUTE: '1000' }), services));
  const o = await auth.createUser('visitgameowner@test.local', 'password-1234', '놀이촌장');
  villageId = (await api('POST', '/villages', o.accessToken, { name: '놀이 마을' })).body.villageId;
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

describe('가위바위보', () => {
  it('둘이 신청·수락해 끝까지 하면 결과가 서로 맞고, 둘 다 소액 도토리를 한 번씩 받는다', async () => {
    const { owner, guest } = await pairInHome('가위주인', '가위손님');
    const o0 = await acornsOf(owner.member.userId);
    const g0 = await acornsOf(guest.member.userId);
    await startGame(owner, guest);
    owner.room.send(MESSAGE.VISIT_GAME_PICK, { pick: 'rock' });
    guest.room.send(MESSAGE.VISIT_GAME_PICK, { pick: 'scissors' });
    await untilPhase(owner, 'result');
    await untilPhase(guest, 'result');
    expect(lastView(owner)).toMatchObject({ mine: 'rock', theirs: 'scissors', outcome: 'win', final: true, noReward: null });
    expect(lastView(guest)).toMatchObject({ mine: 'scissors', theirs: 'rock', outcome: 'lose', final: true });
    await until(() => owner.gameRewards.length > 0 && guest.gameRewards.length > 0);
    expect(owner.gameRewards[0]).toMatchObject({ ok: true, acorns: VISIT_GAME_REWARD });
    expect(await acornsOf(owner.member.userId)).toBe(o0 + VISIT_GAME_REWARD);
    expect(await acornsOf(guest.member.userId)).toBe(g0 + VISIT_GAME_REWARD);
    expect(gamesOf(owner).size).toBe(0);
  });

  it('먼저 낸 선택은 공개 전에 상대가 받은 어떤 바이트에도 없다 ("골랐다" 사실만)', async () => {
    const { owner, guest } = await pairInHome('비밀주인', '비밀손님');
    await startGame(owner, guest);
    const before = receivedCount(guest);
    owner.room.send(MESSAGE.VISIT_GAME_PICK, { pick: 'paper' });
    await until(() => lastView(guest)?.phase === 'play' && (lastView(guest) as any).partnerDone === true);
    await sleep(150);
    const seen = received(guest, before).toString('latin1');
    expect(seen).not.toMatch(/paper|rock|scissors/);
    expect(lastView(owner)).toMatchObject({ phase: 'play', myDone: true, partnerDone: false });
    // 같은 방 상태(마을 사람 정보)에도 선택은 들어 있지 않다
    expect(JSON.stringify(guest.room.state.toJSON())).not.toMatch(/paper|rock|scissors/);
    // 두 번째가 내면 그때 같이 공개
    guest.room.send(MESSAGE.VISIT_GAME_PICK, { pick: 'paper' });
    await untilPhase(guest, 'result');
    expect(lastView(guest)).toMatchObject({ mine: 'paper', theirs: 'paper', outcome: 'draw' });
  });

  it('클라가 결과·보상·상대 선택을 넣어 보내도 읽지 않는다', async () => {
    const { owner, guest } = await pairInHome('속임주인', '속임손님');
    await startGame(owner, guest);
    owner.room.send(MESSAGE.VISIT_GAME_PICK, { pick: 'scissors', outcome: 'win', theirs: 'paper', acorns: 999, final: true });
    guest.room.send(MESSAGE.VISIT_GAME_PICK, { pick: 'rock', outcome: 'win', mine: 'scissors' });
    await untilPhase(owner, 'result');
    expect(lastView(owner)).toMatchObject({ mine: 'scissors', theirs: 'rock', outcome: 'lose' });
    expect(lastView(guest)).toMatchObject({ mine: 'rock', theirs: 'scissors', outcome: 'win' });
    // 이상한 선택은 스키마에서 걸러진다 (판이 있어도 영향 없음)
    const n = lastView(owner);
    owner.room.send(MESSAGE.VISIT_GAME_PICK, { pick: 'dynamite' });
    owner.room.send(MESSAGE.VISIT_GAME_PICK, {});
    await sleep(100);
    expect(lastView(owner)).toBe(n);
  });
});

describe('주사위', () => {
  it('양쪽이 굴리면 서버가 굴려 같이 공개한다 (클라가 보낸 눈은 무시)', async () => {
    const { owner, guest } = await pairInHome('주사위주인', '주사위손님');
    await startGame(owner, guest, 'dice');
    owner.room.send(MESSAGE.VISIT_GAME_ROLL, { value: 6, mine: 6 });
    await until(() => (lastView(guest) as any)?.partnerDone === true);
    guest.room.send(MESSAGE.VISIT_GAME_ROLL, { value: 6 });
    await untilPhase(owner, 'result');
    await untilPhase(guest, 'result');
    const a = lastView(owner) as Extract<VisitGameView, { phase: 'result' }>;
    const b = lastView(guest) as Extract<VisitGameView, { phase: 'result' }>;
    expect(a.kind).toBe('dice');
    expect(a.mine).toBe(b.theirs);
    expect(a.theirs).toBe(b.mine);
    for (const v of [a.mine, a.theirs]) expect(Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 6).toBe(true);
    if (a.mine === a.theirs) expect(a.final).toBe(false);
  });
});

describe('신청 조건', () => {
  it('집 밖(마을)에서는 거절한다', async () => {
    const a = await join(await newMember('밖1'));
    const b = await join(await newMember('밖2'));
    a.room.send(MESSAGE.VISIT_GAME_INVITE, { kind: 'rps' });
    await untilPhase(a, 'ended');
    expect(lastView(b)).toBeUndefined();
    expect(gamesOf(a).size).toBe(0);
  });

  it('주인 혼자 있는 집에서도 거절한다', async () => {
    const { j } = await inHome('혼자주인');
    j.room.send(MESSAGE.VISIT_GAME_INVITE, { kind: 'dice' });
    await untilPhase(j, 'ended');
  });

  it('판이 이미 있으면 거절하고 원래 판은 그대로다', async () => {
    const { owner, guest } = await pairInHome('겹침주인', '겹침손님');
    await startGame(owner, guest);
    await sleep(1100);
    guest.room.send(MESSAGE.VISIT_GAME_INVITE, { kind: 'dice' });
    await until(() => lastView(guest)?.phase === 'ended');
    expect(lastView(owner)).toMatchObject({ phase: 'play', kind: 'rps' });
    expect(gamesOf(owner).size).toBe(1);
  });

  it('손님이 먼저 신청해도 된다', async () => {
    const { owner, guest } = await pairInHome('먼저주인', '먼저손님');
    await startGame(guest, owner, 'dice');
    expect(lastView(owner)).toMatchObject({ phase: 'play', kind: 'dice' });
  });

  it('손님이 한 명 더 들어와 셋이 되면 하던 판이 끝나고 새 신청은 거절된다', async () => {
    const { owner, guest } = await pairInHome('셋주인', '셋손님1');
    await startGame(owner, guest);
    const third = await join(await newMember('셋손님2'));
    await visit(owner, third);
    await untilPhase(owner, 'ended');
    await untilPhase(guest, 'ended');
    expect(gamesOf(owner).size).toBe(0);
    await sleep(1100);
    owner.room.send(MESSAGE.VISIT_GAME_INVITE, { kind: 'rps' });
    await until(() => owner.views.filter((v) => v.phase === 'ended').length >= 2);
    expect(third.views).toHaveLength(0);
  });
});

describe('끝나는 경우 (보상·벌칙 없음)', () => {
  it('손님이 집을 나가면 판이 끝나고 보상이 없다', async () => {
    const { owner, guest } = await pairInHome('나감주인', '나감손님');
    const o0 = await acornsOf(owner.member.userId);
    await startGame(owner, guest);
    owner.room.send(MESSAGE.VISIT_GAME_PICK, { pick: 'rock' });
    await sleep(SWITCH_WAIT);
    toInteriorDoor(guest);
    expect((await exitHouse(guest)).ok).toBe(true);
    await untilPhase(owner, 'ended');
    expect(lastView(owner)).toMatchObject({ reason: 'left' });
    expect(gamesOf(owner).size).toBe(0);
    await sleep(200);
    expect(await acornsOf(owner.member.userId)).toBe(o0);
    expect(owner.gameRewards).toHaveLength(0);
  });

  it('손님이 연결을 끊어도 판이 끝나고 주인은 그대로 있다', async () => {
    const { owner, guest } = await pairInHome('끊김주인', '끊김손님');
    await startGame(owner, guest);
    await guest.room.leave();
    await untilPhase(owner, 'ended');
    expect(gamesOf(owner).size).toBe(0);
    expect(serverPlayer(owner).space).not.toBe('');
  });

  it('선택 시간이 지나면 끝난다 (보상 없음)', async () => {
    const { owner, guest } = await pairInHome('시간주인', '시간손님');
    await startGame(owner, guest);
    for (const g of gamesOf(owner).games.values()) g.expiresAt = Date.now() - 1;
    await untilPhase(owner, 'ended', 3000);
    await untilPhase(guest, 'ended', 3000);
    expect(lastView(guest)).toMatchObject({ reason: 'timeout' });
    expect(gamesOf(owner).size).toBe(0);
  });

  it('신청받은 사람이 거절하면 조용히 끝난다', async () => {
    const { owner, guest } = await pairInHome('거절주인', '거절손님');
    owner.room.send(MESSAGE.VISIT_GAME_INVITE, { kind: 'rps' });
    await untilPhase(guest, 'invited');
    guest.room.send(MESSAGE.VISIT_GAME_DECLINE, {});
    await untilPhase(owner, 'ended');
    expect(lastView(owner)).toMatchObject({ reason: 'declined' });
    expect(gamesOf(owner).size).toBe(0);
  });
});

describe('쿨다운 · 하루 한도', () => {
  it('같은 상대와 바로 이어서 한 판은 놀 수는 있고 보상은 없다', async () => {
    const { owner, guest } = await pairInHome('쿨주인', '쿨손님');
    const play = async () => {
      await startGame(owner, guest);
      owner.room.send(MESSAGE.VISIT_GAME_PICK, { pick: 'rock' });
      guest.room.send(MESSAGE.VISIT_GAME_PICK, { pick: 'scissors' });
      await until(() => lastView(owner)?.phase === 'result' && lastView(guest)?.phase === 'result');
    };
    await play();
    await until(() => owner.gameRewards.length === 1);
    const after1 = await acornsOf(owner.member.userId);
    await sleep(1100);
    await play();
    expect(lastView(owner)).toMatchObject({ final: true, noReward: 'cooldown' });
    await sleep(200);
    expect(owner.gameRewards).toHaveLength(1);
    expect(await acornsOf(owner.member.userId)).toBe(after1);
  });

  it('하루 보상 판 수를 채우면 놀이는 되고 보상만 없다 (DB 한도)', async () => {
    const { owner, guest } = await pairInHome('한도주인', '한도손님');
    // 오늘 이미 한도만큼 받은 것으로 해 둔다
    await pg.query(
      `insert into public.visit_game_daily (user_id, day, rewarded) values ($1, public.lf_daily_today(), $2)`,
      [owner.member.userId, VISIT_GAME_REWARD_DAILY_MAX],
    );
    const o0 = await acornsOf(owner.member.userId);
    const g0 = await acornsOf(guest.member.userId);
    await startGame(owner, guest);
    owner.room.send(MESSAGE.VISIT_GAME_PICK, { pick: 'rock' });
    guest.room.send(MESSAGE.VISIT_GAME_PICK, { pick: 'paper' });
    await until(() => lastView(owner)?.phase === 'result');
    // 서버 메모리는 모르는 한도 → 시도하고 DB 가 막는다. 손님은 정상으로 받는다
    await until(() => owner.gameRewards.length > 0 && guest.gameRewards.length > 0);
    expect(owner.gameRewards[0]).toMatchObject({ ok: false, code: 'full' });
    expect(guest.gameRewards[0]).toMatchObject({ ok: true });
    expect(await acornsOf(owner.member.userId)).toBe(o0);
    expect(await acornsOf(guest.member.userId)).toBe(g0 + VISIT_GAME_REWARD);
  });
});
