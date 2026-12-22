/**
 * 업데이트 20-A 집 발코니 개인 밭 서버 연결 — 실제 서버 + 실제 WebSocket 클라이언트, DB 는 로컬 PGlite.
 *
 * 확인하는 것
 *  - 공사(도토리 차감·한 번만) → 심기 → 물 주기 → 거두기 (자랐는지는 DB 시각)
 *  - 클라가 작물·보상을 넣어 보내도 무시 (작물·보상은 서버가 정한다)
 *  - 친구(손님)는 구경만: 밭 상태는 받지만 심기·물·거두기·공사는 거절, 아무것도 바뀌지 않는다
 *  - 마을·다른 공간 사람에게는 밭 상태가 가지 않는다 / 내 집 밖에서는 거절
 *  - 가구가 유리문 앞을 막고 있으면 공사 거절 (도토리 그대로)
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
  type ActivityResultEvent,
  type HomeFarmEvent,
  BALCONY_BUILD_COST,
  BALCONY_DOOR_FRONT,
  HOME_GROW_MS,
  HOME_ORIGIN,
  HOME_PLOTS,
  homePlotPoint,
  toolsToMask,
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
  results2: ActivityResultEvent[];
  farms: HomeFarmEvent[];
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
    results2: [],
    farms: [],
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
  room.onMessage(EVENT.ACTIVITY_RESULT, (e: ActivityResultEvent) => j.results2.push(e));
  room.onMessage(EVENT.HOME_FARM, (e: HomeFarmEvent) => j.farms.push(e));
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



let owned = 0;
const acornsOf = async (u: string) => Number((await pg.query<{ c: number }>('select currency as c from public.player_progress where user_id = $1', [u])).rows[0].c);
const seedsOf = async (u: string, item = 'flower_seed') => Number((await pg.query<{ q: number }>('select quantity as q from public.inventory_items where user_id = $1 and item_id = $2', [u, item])).rows[0]?.q ?? 0);
async function setAcorns(u: string, c: number) {
  await pg.query('insert into public.player_progress (user_id, currency) values ($1, $2) on conflict (user_id) do update set currency = $2', [u, c]);
}
async function giveSeeds(u: string, q: number, item = 'flower_seed') {
  await pg.query('insert into public.inventory_items (user_id, item_id, quantity) values ($1, $2, $3) on conflict (user_id, item_id) do update set quantity = $3', [u, item, q]);
}
const dbPlots = async (u: string) =>
  (await pg.query<{ plot_id: string; crop_id: string; seed_id: string; water_count: number }>(
    'select p.plot_id, p.crop_id, p.seed_id, p.water_count from public.home_plots p join public.personal_homes h on h.id = p.home_id where h.owner_id = $1 order by p.plot_id',
    [u],
  )).rows;
const ageDb = (u: string, ms: number) =>
  pg.query(`update public.home_plots set watered_at = now() - make_interval(secs => $2 / 1000.0) where home_id = (select id from public.personal_homes where owner_id = $1) and watered_at is not null`, [u, ms]);

/** 집 안 뒤쪽 유리문 앞 / 발코니 칸 위에 서기 (방 로컬 좌표, 서버 쪽 캐릭터 위치를 직접 옮긴다) */
function standAt(j: Joined, x: number, z: number) {
  const p = serverPlayer(j);
  p.x = HOME_ORIGIN.x + x;
  p.z = HOME_ORIGIN.z + z;
  p.action = '';
}
const atDoor = (j: Joined) => standAt(j, BALCONY_DOOR_FRONT.x, BALCONY_DOOR_FRONT.z);
const atPlot = (j: Joined, i: number) => {
  const w = homePlotPoint(HOME_PLOTS[i]);
  standAt(j, w.x - HOME_ORIGIN.x + 0.3, w.z - HOME_ORIGIN.z + 0.3);
};

async function act(j: Joined, type: string, payload: unknown): Promise<ActivityResultEvent> {
  const n = j.results2.length;
  serverPlayer(j).action = ''; // 앞 동작(심기 등) 애니메이션이 끝났다고 보고
  j.room.send(type, payload);
  await until(() => j.results2.length > n);
  await sleep(520); // 같은 사람의 요청 사이 최소 간격
  return j.results2[j.results2.length - 1];
}
const rid = () => crypto.randomUUID();
const build = (j: Joined) => act(j, MESSAGE.HOME_BALCONY_BUILD, { requestId: rid() });
const plant = (j: Joined, plotId: string, extra: Record<string, unknown> = {}) => act(j, MESSAGE.HOME_PLOT_PLANT, { requestId: rid(), plotId, seedId: 'flower_seed', ...extra });
const water = (j: Joined, plotId: string) => act(j, MESSAGE.HOME_PLOT_WATER, { requestId: rid(), plotId });
const harvest = (j: Joined, plotId: string) => act(j, MESSAGE.HOME_PLOT_HARVEST, { requestId: rid(), plotId });
const fertilize = (j: Joined, plotId: string, extra: Record<string, unknown> = {}) => act(j, MESSAGE.HOME_PLOT_FERTILIZE, { requestId: rid(), plotId, ...extra });

/** 공사까지 끝낸 주인 */
async function farmer(name: string, acorns = 500) {
  const { j, home } = await inHome(name);
  await setAcorns(j.member.userId, acorns);
  await giveSeeds(j.member.userId, 5);
  atDoor(j);
  const r = await build(j);
  expect(r.ok).toBe(true);
  return { j, home };
}

beforeAll(async () => {
  const local = await openLocalDatabase();
  pg = local.pg;
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  const services = withDb(createTokenVerifier({ issuer: auth.issuer, keys: auth.keys }), local.db, 'local', auth);
  colyseus = await boot(createGameServer(loadEnv({ NODE_ENV: 'test', LOCAL_SUPABASE: 'true', INVITE_RATE_LIMIT_PER_MINUTE: '1000' }), services));
  const o = await auth.createUser('homefarmowner@test.local', 'password-1234', '밭촌장');
  villageId = (await api('POST', '/villages', o.accessToken, { name: '발코니 마을' })).body.villageId;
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

describe('발코니 공사', () => {
  it('도토리를 내고 한 번만 만들 수 있다. 집 정보·밭 상태에 balconyBuilt 가 켜진다', async () => {
    const { j, home } = await inHome('공사주인');
    expect(home.balconyBuilt).toBe(false);
    await setAcorns(j.member.userId, 300);
    atDoor(j);
    const r = await build(j);
    expect(r.ok).toBe(true);
    expect(await acornsOf(j.member.userId)).toBe(300 - BALCONY_BUILD_COST);
    await until(() => latestHome(j).balconyBuilt === true && j.farms.at(-1)?.balconyBuilt === true);
    expect(getHouseInterior(serverPlayer(j).space)?.balcony).toBe(true);
    // 두 번째는 거절 — 도토리 그대로
    const again = await build(j);
    expect(again.ok).toBe(false);
    expect(await acornsOf(j.member.userId)).toBe(300 - BALCONY_BUILD_COST);
  });

  it('도토리가 모자라면 아무것도 바뀌지 않는다', async () => {
    const { j } = await inHome('가난한주인');
    await setAcorns(j.member.userId, 50);
    atDoor(j);
    const r = await build(j);
    expect(r.ok).toBe(false);
    expect(await acornsOf(j.member.userId)).toBe(50);
    expect(getHouseInterior(serverPlayer(j).space)?.balcony).toBeUndefined();
  });

  it('가구가 유리문 앞을 막고 있으면 공사를 거절한다 (도토리 그대로)', async () => {
    const { j } = await inHome('막힌주인');
    await setAcorns(j.member.userId, 300);
    const layout = (serverRoom(j) as any).homeLayouts.get(j.member.userId);
    layout.furniture = [...layout.furniture, { id: '99999999-9999-4999-8999-999999999999', kind: 'sofa', x: 0, z: -3.2, rotY: 0, variant: null }];
    atDoor(j);
    const r = await build(j);
    expect(r.ok).toBe(false);
    expect(r.message).toContain('가구');
    expect(await acornsOf(j.member.userId)).toBe(300);
  });

  it('내 집 밖(마을)에서는 거절 — DB 는 건드리지 않는다', async () => {
    const j = await join(await newMember('마을주인'));
    await setAcorns(j.member.userId, 300);
    const n = j.results2.length;
    j.room.send(MESSAGE.HOME_BALCONY_BUILD, { requestId: rid() });
    await until(() => j.results2.length > n);
    expect(j.results2.at(-1)!.ok).toBe(false);
    expect(await acornsOf(j.member.userId)).toBe(300);
  });
});

describe('밭 가꾸기', () => {
  it('심기 → 물 → (시간이 지나) 물 → 거두기. 작물·보상은 서버가 정한다', async () => {
    const { j } = await farmer('농부주인');
    const u = j.member.userId;
    atPlot(j, 0);
    // 클라가 작물·보상·시간을 넣어 보내도 스키마가 버린다
    const planted = await plant(j, 'hp-0', { cropId: 'lemon', crop: 'lemon', reward: { items: [{ itemId: 'diamond', quantity: 9 }], currency: 999 }, wateredAt: 1 });
    expect(planted.ok).toBe(true);
    expect(await seedsOf(u)).toBe(4);
    expect(await dbPlots(u)).toEqual([{ plot_id: 'hp-0', crop_id: 'sunflower', seed_id: 'flower_seed', water_count: 0 }]);
    await until(() => j.farms.at(-1)?.plots.length === 1);
    expect(j.farms.at(-1)!.plots[0]).toMatchObject({ plotId: 'hp-0', cropId: 'sunflower', waterCount: 0 });

    expect((await water(j, 'hp-0')).ok).toBe(true);
    // 첫 물 직후에는 아직 자라는 중이라 두 번째 물이 안 된다
    expect((await water(j, 'hp-0')).ok).toBe(false);
    // 자라기 전 거두기는 거절 (DB 시각) — 칸은 그대로
    expect((await harvest(j, 'hp-0')).ok).toBe(false);
    expect(await dbPlots(u)).toHaveLength(1);

    await ageDb(u, HOME_GROW_MS + 1000);
    expect((await water(j, 'hp-0')).ok).toBe(true);
    expect((await harvest(j, 'hp-0')).ok).toBe(false);
    await ageDb(u, HOME_GROW_MS + 1000);
    const before = await acornsOf(u);
    const done = await harvest(j, 'hp-0');
    expect(done.ok).toBe(true);
    expect(done.reward?.items.map((i) => i.itemId)).toContain('sunflower');
    expect(done.reward?.items.map((i) => i.itemId)).not.toContain('diamond');
    expect(await acornsOf(u)).toBe(before + (done.reward?.currency ?? 0));
    expect(await dbPlots(u)).toEqual([]);
    await until(() => j.farms.at(-1)?.plots.length === 0);
  });

  it('칸에서 멀면·없는 칸·씨앗이 아닌 것은 거절', async () => {
    const { j } = await farmer('거리주인');
    const u = j.member.userId;
    atDoor(j); // 방 안쪽 문 앞: 뒤쪽 칸과는 너무 멀다
    expect((await plant(j, 'hp-5')).ok).toBe(false);
    atPlot(j, 1);
    expect((await plant(j, 'hp-9')).ok).toBe(false);
    expect((await plant(j, 'hp-1', { seedId: 'branch' })).ok).toBe(false);
    expect(await seedsOf(u)).toBe(5);
    expect(await dbPlots(u)).toEqual([]);
  });
});

describe('업데이트 20-B: 비료', () => {
  const fertilizerOf = (u: string) => seedsOf(u, 'fertilizer');

  it('물을 준 칸에 비료를 주면 비료 1개가 줄고, 칸은 비료 준 상태(fertilized)로 모두에게 알려진다. 한 칸에 한 번만', async () => {
    const { j } = await farmer('비료주인');
    const u = j.member.userId;
    await giveSeeds(u, 2, 'fertilizer');
    atPlot(j, 0);
    expect((await plant(j, 'hp-0')).ok).toBe(true);
    // 물을 안 준 칸은 거절 (비료 그대로)
    expect((await fertilize(j, 'hp-0')).ok).toBe(false);
    expect(await fertilizerOf(u)).toBe(2);
    expect((await water(j, 'hp-0')).ok).toBe(true);
    // 클라가 효과·시간·개수를 넣어 보내도 스키마가 버린다
    const r = await fertilize(j, 'hp-0', { remainingMs: 0, count: 99, wateredAt: 1, fertilized: false });
    expect(r.ok).toBe(true);
    expect(await fertilizerOf(u)).toBe(1);
    await until(() => j.farms.at(-1)?.plots[0]?.fertilized === true);
    expect((await fertilize(j, 'hp-0')).ok).toBe(false);
    expect(await fertilizerOf(u)).toBe(1);
  });

  it('빈 칸·가방에 비료가 없을 때·칸에서 먼 곳·남의 집(손님)에서는 거절 — 아무것도 바뀌지 않는다', async () => {
    const { j: owner } = await farmer('비료주인2', 600);
    const ou = owner.member.userId;
    atPlot(owner, 4);
    expect((await fertilize(owner, 'hp-4')).ok).toBe(false); // 빈 칸
    expect((await plant(owner, 'hp-4')).ok).toBe(true);
    expect((await water(owner, 'hp-4')).ok).toBe(true);
    expect((await fertilize(owner, 'hp-4')).ok).toBe(false); // 비료 없음
    await giveSeeds(ou, 1, 'fertilizer');
    standAt(owner, 4, -1); // 방 안쪽 구석: 뒤쪽 칸과는 멀다
    expect((await fertilize(owner, 'hp-4')).ok).toBe(false); // 멀다
    expect(await fertilizerOf(ou)).toBe(1);
    // 손님이 자기 비료로 내 칸에 주려 해도 거절
    const guest = await join(await newMember('비료손님'));
    await giveSeeds(guest.member.userId, 3, 'fertilizer');
    await visit(owner, guest);
    await until(() => guest.farms.length > 0);
    atPlot(guest, 4);
    expect((await fertilize(guest, 'hp-4')).ok).toBe(false);
    expect(await fertilizerOf(guest.member.userId)).toBe(3);
    expect(await fertilizerOf(ou)).toBe(1);
  });

  it('자라는 시간이 절반으로: 주기 전보다 다 자라는 때가 앞당겨진다 (DB 시각)', async () => {
    const { j } = await farmer('비료주인3');
    const u = j.member.userId;
    await giveSeeds(u, 1, 'fertilizer');
    atPlot(j, 2);
    expect((await plant(j, 'hp-2')).ok).toBe(true);
    expect((await water(j, 'hp-2')).ok).toBe(true);
    await ageDb(u, 60_000); // 1분 지남 → 남은 9분
    expect((await fertilize(j, 'hp-2')).ok).toBe(true);
    const row = (
      await pg.query<{ ago: number }>(
        `select floor(extract(epoch from (now() - p.watered_at)) * 1000)::int as ago from public.home_plots p join public.personal_homes h on h.id = p.home_id where h.owner_id = $1 and p.plot_id = 'hp-2'`,
        [u],
      )
    ).rows[0];
    // 남은 시간 ≈ 4분 30초
    const remain = HOME_GROW_MS - row.ago;
    expect(remain).toBeGreaterThan(270_000 - 3000);
    expect(remain).toBeLessThan(270_000 + 3000);
  });
});

describe('친구는 구경만', () => {
  it('손님은 밭 상태를 받지만 심기·물 주기·거두기·공사를 보내도 거절되고 아무것도 바뀌지 않는다. 마을 사람에게는 가지 않는다', async () => {
    const { j: owner } = await farmer('밭주인', 600);
    atPlot(owner, 2);
    expect((await plant(owner, 'hp-2')).ok).toBe(true);
    const village = await join(await newMember('마을사람'));
    const guest = await join(await newMember('구경손님'));
    await giveSeeds(guest.member.userId, 3);
    await setAcorns(guest.member.userId, 900);
    const villageFrom = village.farms.length;
    await visit(owner, guest);
    await until(() => guest.farms.length > 0);
    expect(guest.farms.at(-1)).toMatchObject({ balconyBuilt: true, space: serverPlayer(owner).space });
    expect(guest.farms.at(-1)!.plots.map((p) => p.plotId)).toEqual(['hp-2']);
    // 손님 위치를 발코니 안으로 옮겨 놓고 요청해도 거절
    atPlot(guest, 3);
    expect((await plant(guest, 'hp-3')).ok).toBe(false);
    expect((await water(guest, 'hp-2')).ok).toBe(false);
    expect((await harvest(guest, 'hp-2')).ok).toBe(false);
    expect((await build(guest)).ok).toBe(false);
    expect(await seedsOf(guest.member.userId)).toBe(3);
    expect(await acornsOf(guest.member.userId)).toBe(900);
    const plots = await dbPlots(owner.member.userId);
    expect(plots).toEqual([{ plot_id: 'hp-2', crop_id: 'sunflower', seed_id: 'flower_seed', water_count: 0 }]);
    // 다른 공간(마을)에 있는 사람에게는 밭 상태가 한 번도 오지 않았다
    expect(village.farms.length).toBe(villageFrom);
    // 주인이 칸을 바꾸면 손님에게도 새 상태가 온다
    const gn = guest.farms.length;
    atPlot(owner, 2);
    expect((await water(owner, 'hp-2')).ok).toBe(true);
    await until(() => guest.farms.length > gn);
    expect(guest.farms.at(-1)!.plots[0]).toMatchObject({ plotId: 'hp-2', waterCount: 1 });
    expect(village.farms.length).toBe(villageFrom);
  });
});

// ───────────── 업데이트 21-A: 발코니 꾸미기 · 밭 늘리기 · 친구 대신 물 주기 ─────────────

const fence = (j: Joined, colorId: unknown) => act(j, MESSAGE.HOME_BALCONY_FENCE, { colorId });
const setItem = (j: Joined, slot: number, kind: string | null, extra: Record<string, unknown> = {}) => act(j, MESSAGE.HOME_BALCONY_ITEM, { requestId: rid(), slot, kind, ...extra });
const expand = (j: Joined, extra: Record<string, unknown> = {}) => act(j, MESSAGE.HOME_BALCONY_EXPAND, { requestId: rid(), ...extra });
const setHelp = (j: Joined, enabled: boolean) => act(j, MESSAGE.HOME_HELP_SET, { enabled });
const helpWater = (j: Joined, plotId: string) => act(j, MESSAGE.HOME_PLOT_HELP_WATER, { requestId: rid(), plotId });

describe('발코니 꾸미기', () => {
  it('울타리 색은 무료, 가구는 값을 내고 놓는다. 클라가 값·종류를 속여도 서버 표대로', async () => {
    const { j } = await farmer('꾸밈주인', 500);
    const u = j.member.userId;
    atDoor(j);
    const before = await acornsOf(u);
    expect((await fence(j, 'mint')).ok).toBe(true);
    expect(await acornsOf(u)).toBe(before);
    await until(() => j.farms.at(-1)?.fence === 'mint');
    expect((await fence(j, 'neon-pink')).ok).toBe(false);
    // 가격을 넣어 보내도 스키마가 버리고 서버 표(화분 20)대로
    expect((await setItem(j, 1, 'pot', { cost: 1, price: 0 })).ok).toBe(true);
    expect(await acornsOf(u)).toBe(before - 20);
    await until(() => j.farms.at(-1)?.items.some((i) => i.slot === 1 && i.kind === 'pot') === true);
    // 찬 자리·없는 가구·없는 자리는 거절, 도토리 그대로
    expect((await setItem(j, 1, 'lantern')).ok).toBe(false);
    expect((await setItem(j, 2, 'rocket')).ok).toBe(false);
    expect((await setItem(j, 9, 'pot')).ok).toBe(false);
    expect(await acornsOf(u)).toBe(before - 20);
    expect((await setItem(j, 1, null)).ok).toBe(true);
    await until(() => j.farms.at(-1)?.items.length === 0);
    expect(await acornsOf(u)).toBe(before - 20);
  });

  it('손님과 마을 사람은 꾸미기를 할 수 없다 (손님은 바뀐 모습을 볼 수만 있다)', async () => {
    const { j: owner } = await farmer('집주인꾸밈', 500);
    const guest = await join(await newMember('꾸밈손님'));
    await setAcorns(guest.member.userId, 500);
    await visit(owner, guest);
    atDoor(guest);
    const acorns = await acornsOf(guest.member.userId);
    expect((await fence(guest, 'sky')).ok).toBe(false);
    expect((await setItem(guest, 0, 'pot')).ok).toBe(false);
    expect((await expand(guest)).ok).toBe(false);
    expect((await setHelp(guest, true)).ok).toBe(false);
    expect(await acornsOf(guest.member.userId)).toBe(acorns);
    const gn = guest.farms.length;
    atDoor(owner);
    expect((await fence(owner, 'lilac')).ok).toBe(true);
    await until(() => guest.farms.length > gn && guest.farms.at(-1)!.fence === 'lilac');
  });
});

describe('밭 늘리기', () => {
  it('6 → 8 → 10 한 단계씩 도토리를 내고 늘린다. 늘리기 전 칸은 닫혀 있다', async () => {
    const { j } = await farmer('확장주인', 1000);
    const u = j.member.userId;
    const start = await acornsOf(u);
    atPlot(j, 0);
    expect(j.farms.at(-1)!.plotCount).toBe(6);
    expect((await plant(j, 'hp-6')).ok).toBe(false);
    expect((await expand(j, { cost: 0, plotCount: 10 })).ok).toBe(true); // 값·칸 수를 속여도 서버 표대로 8칸
    await until(() => j.farms.at(-1)?.plotCount === 8);
    expect(await acornsOf(u)).toBe(start - 150);
    atPlot(j, 6);
    expect((await plant(j, 'hp-6')).ok).toBe(true);
    expect((await plant(j, 'hp-8')).ok).toBe(false);
    expect((await expand(j)).ok).toBe(true);
    await until(() => j.farms.at(-1)?.plotCount === 10);
    expect(await acornsOf(u)).toBe(start - 450);
    expect((await expand(j)).ok).toBe(false);
    expect(await acornsOf(u)).toBe(start - 450);
  });

  it('도토리가 모자라면 아무것도 바뀌지 않는다', async () => {
    const { j } = await farmer('가난한확장', 500);
    await setAcorns(j.member.userId, 100);
    atDoor(j);
    expect((await expand(j)).ok).toBe(false);
    expect(await acornsOf(j.member.userId)).toBe(100);
    expect(j.farms.at(-1)!.plotCount).toBe(6);
  });
});

describe('친구 대신 물 주기', () => {
  async function setup(name: string, allow: boolean) {
    const { j: owner } = await farmer(name, 500);
    atPlot(owner, 0);
    expect((await plant(owner, 'hp-0')).ok).toBe(true);
    if (allow) {
      atDoor(owner);
      expect((await setHelp(owner, true)).ok).toBe(true);
    }
    const guest = await join(await newMember(`${name}손님`));
    await setAcorns(guest.member.userId, 10);
    await visit(owner, guest);
    await until(() => guest.farms.length > 0 && guest.farms.at(-1)!.plots.length === 1);
    return { owner, guest };
  }

  it('허용하지 않았으면 거절, 허용하면 손님이 물만 주고 도토리를 받는다 (심기·거두기는 여전히 거절)', async () => {
    const { owner, guest } = await setup('도움집', false);
    const g = guest.member.userId;
    atPlot(guest, 0);
    expect((await helpWater(guest, 'hp-0')).ok).toBe(false);
    expect(await acornsOf(g)).toBe(10);
    atDoor(owner);
    expect((await setHelp(owner, true)).ok).toBe(true);
    await until(() => guest.farms.at(-1)?.help === true);
    atPlot(guest, 0);
    const r = await helpWater(guest, 'hp-0');
    expect(r.ok).toBe(true);
    expect(await acornsOf(g)).toBe(12);
    await until(() => owner.farms.at(-1)?.plots[0]?.waterCount === 1);
    // 나머지 일은 허용해도 주인만
    await giveSeeds(g, 2);
    atPlot(guest, 1);
    expect((await plant(guest, 'hp-1')).ok).toBe(false);
    expect((await water(guest, 'hp-0')).ok).toBe(false);
    expect((await harvest(guest, 'hp-0')).ok).toBe(false);
    expect((await build(guest)).ok).toBe(false);
  });

  it('멀리 있거나 빈 칸이거나 집 밖(마을)이면 거절한다. 주인은 도움 물 주기로 보상을 못 받는다', async () => {
    const { owner, guest } = await setup('도움조건', true);
    const g = guest.member.userId;
    standAt(guest, 0, 2); // 방 안, 밭에서 멀다
    expect((await helpWater(guest, 'hp-0')).ok).toBe(false);
    atPlot(guest, 1);
    expect((await helpWater(guest, 'hp-1')).ok).toBe(false);
    expect(await acornsOf(g)).toBe(10);
    atPlot(owner, 0);
    const o = owner.member.userId;
    const ob = await acornsOf(o);
    expect((await helpWater(owner, 'hp-0')).ok).toBe(false);
    expect(await acornsOf(o)).toBe(ob);
    const villager = await join(await newMember('마을도우미'));
    const n = villager.results2.length;
    villager.room.send(MESSAGE.HOME_PLOT_HELP_WATER, { requestId: rid(), plotId: 'hp-0' });
    await until(() => villager.results2.length > n);
    expect(villager.results2.at(-1)!.ok).toBe(false);
  });
});

describe('업데이트 26-A: 구리 물뿌리개', () => {
  // 도구는 들어올 때 DB 에서 읽는다 (만들기는 smithy.test.ts) → 여기서는 DB 와 방 상태를 같이 준다
  async function giveCan(j: Joined) {
    await pg.query(`insert into public.player_tools (user_id, tool_id) values ($1, 'copper_watering_can')`, [j.member.userId]);
    serverPlayer(j).tools = toolsToMask(['copper_watering_can']);
  }
  const countOf = (j: Joined, plotId: string) => j.farms.at(-1)?.plots.find((p) => p.plotId === plotId)?.waterCount;

  it('주인: 있으면 앞뒤 칸에도, 없으면 고른 칸만', async () => {
    const { j } = await farmer('물통주인');
    for (const [i, id] of (['hp-0', 'hp-1', 'hp-3'] as const).entries()) {
      atPlot(j, [0, 1, 3][i]);
      expect((await plant(j, id)).ok).toBe(true);
    }
    atPlot(j, 1);
    const one = await water(j, 'hp-1');
    expect(one.ok).toBe(true);
    expect(one.message).not.toContain('🪣');
    await until(() => countOf(j, 'hp-1') === 1);
    expect([countOf(j, 'hp-0'), countOf(j, 'hp-3')]).toEqual([0, 0]);
    await giveCan(j);
    atPlot(j, 0);
    const two = await water(j, 'hp-0');
    expect(two.ok).toBe(true);
    expect(two.message).toContain('🪣 옆 칸에도 물을 줬어요!');
    await until(() => countOf(j, 'hp-0') === 1 && countOf(j, 'hp-3') === 1);
  });

  it('손님: 두 칸에 물을 주고 도토리는 한 번만 받는다', async () => {
    const { j: owner } = await farmer('물통집');
    for (const i of [0, 3]) {
      atPlot(owner, i);
      expect((await plant(owner, `hp-${i}`)).ok).toBe(true);
    }
    atDoor(owner);
    expect((await setHelp(owner, true)).ok).toBe(true);
    const guest = await join(await newMember('물통손님'));
    await setAcorns(guest.member.userId, 10);
    await visit(owner, guest);
    await until(() => guest.farms.length > 0 && guest.farms.at(-1)!.plots.length === 2);
    await giveCan(guest);
    atPlot(guest, 0);
    const r = await helpWater(guest, 'hp-0');
    expect(r.ok).toBe(true);
    expect(r.message).toContain('🪣 옆 칸에도 물을 줬어요!');
    expect(await acornsOf(guest.member.userId)).toBe(12);
    await until(() => countOf(owner, 'hp-0') === 1 && countOf(owner, 'hp-3') === 1);
  });
});
