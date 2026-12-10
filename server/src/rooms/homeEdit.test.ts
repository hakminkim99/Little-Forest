/**
 * 내 집 꾸미기 서버 연결 (개인 집 시스템 4-3단계) — 실제 서버 + 실제 WebSocket 클라이언트, DB 는 로컬 PGlite.
 *
 * 확인하는 것
 *  - 소유자만, 내 집 안에서만. 메시지의 homeId·ownerId·userId 는 쓰지 않는다
 *  - DB 를 부르기 전에 공통 배치 검사(applyHomeLayoutEdit → checkHomeLayout)와 캐릭터·자리 검사를 한다 (실패면 DB 호출 0번)
 *  - 보관함 수량, revision 충돌·다시 맞추기, 동시 요청
 *  - 다른 사람(B)이 받은 날 바이트에 A 의 가구 id·집 id·좌표·보관함이 없다
 * (테스트에서 서버 쪽 캐릭터 위치를 직접 옮기는 것은 "그 자리까지 걸어간 상태"를 빨리 만들기 위해서다)
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { boot, type ColyseusTestServer } from '@colyseus/testing';
import { Room as SdkRoom, type Room as ClientRoom } from '@colyseus/sdk';
import type { PGlite } from '@electric-sql/pglite';
import {
  EVENT,
  HOME_GATE,
  HOME_ORIGIN,
  MESSAGE,
  ROOM_NAME,
  FURNITURE_TOGGLE_COOLDOWN_MS,
  checkHomeLayout,
  doorstep,
  findFurnitureSpot,
  getHouseInterior,
  isStandableIndoors,
  type HomeEditResultEvent,
  type HomeFurniture,
  type HomeFurnitureKind,
  type MyHome,
  type MyHomeEvent,
  type PlayerDataEvent,
  type RejectedEvent,
  type SpaceResultEvent,
} from '@little-forest/shared';
import { createGameServer } from '../app';
import { createTokenVerifier } from '../auth/tokenVerifier';
import { loadEnv } from '../config/env';
import { openLocalDatabase } from '../db/pgliteDb';
import { createLocalAuth, type LocalAuth } from '../dev/localAuth';
import type { HomeRepo } from '../db/homeRepo';
import { withDb } from '../services';
import { VillageRoom } from './VillageRoom';

const BASE = 'http://localhost:2568';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let colyseus: ColyseusTestServer;
let pg: PGlite;
let auth: LocalAuth;
let villageId = '';
let userCount = 0;
/** DB 편집 함수를 몇 번 불렀는지 (검사에서 걸리면 0 이어야 한다) */
const dbCalls = { place: 0, move: 0, remove: 0 };
const totalDbCalls = () => dbCalls.place + dbCalls.move + dbCalls.remove;

// ── 받은 날 바이트 모으기 (B 가 A 의 꾸미기 정보를 받지 않았는지) ──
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
  const u = await auth.createUser(`homeedit${++userCount}@test.local`, 'password-1234', name);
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
}

async function join(m: Member): Promise<Joined> {
  colyseus.sdk.auth.token = m.token;
  const room = (await colyseus.sdk.joinOrCreate(ROOM_NAME, { villageId })) as ClientRoom<any, any>;
  const j: Joined = { member: m, room, rejected: [], results: [], homes: [], edits: [] };
  let gotData = false;
  room.onMessage(EVENT.PLAYER_DATA, (_: PlayerDataEvent) => (gotData = true));
  room.onMessage(EVENT.REJECTED, (e: RejectedEvent) => j.rejected.push(e));
  room.onMessage(EVENT.SPACE_RESULT, (e: SpaceResultEvent) => j.results.push(e));
  room.onMessage(EVENT.MY_HOME, (e: MyHomeEvent) => j.homes.push(e));
  room.onMessage(EVENT.HOME_EDIT_RESULT, (e: HomeEditResultEvent) => j.edits.push(e));
  for (const t of [EVENT.VILLAGE_INFO, EVENT.SOCIAL_HISTORY, EVENT.SOCIAL, EVENT.GATHER_STATE, EVENT.SAVE_STATUS]) room.onMessage(t, () => undefined);
  await until(() => room.state?.players !== undefined && gotData);
  return j;
}

const serverRoom = (j: Joined) => colyseus.getRoomById(j.room.roomId) as unknown as VillageRoom;
const serverPlayer = (j: Joined) => serverRoom(j).state.players.get(j.room.sessionId)!;
const received = (viewer: Joined, from = 0) => Buffer.concat((rawOf.get(viewer.room) ?? []).slice(from));
const receivedCount = (viewer: Joined) => (rawOf.get(viewer.room) ?? []).length;
const f32 = (v: number) => Buffer.from(new Float32Array([v]).buffer);
const f64be = (v: number) => {
  const b = Buffer.alloc(8);
  b.writeDoubleBE(v);
  return b;
};

/** 방 로컬 좌표로 캐릭터를 옮긴다 (내 집 안) */
function standAt(j: Joined, x: number, z: number) {
  const p = serverPlayer(j);
  p.x = HOME_ORIGIN.x + x;
  p.z = HOME_ORIGIN.z + z;
}

/** 새 사용자로 들어와 내 집 안까지. 마지막으로 받은 배치를 돌려준다 */
async function inHome(name: string): Promise<{ j: Joined; home: MyHome }> {
  const j = await join(await newMember(name));
  const s = doorstep(HOME_GATE);
  const p = serverPlayer(j);
  p.x = s.x;
  p.z = s.z;
  await sleep(60);
  const n = j.results.length;
  j.room.send(MESSAGE.ENTER_HOME, {});
  await until(() => j.results.length > n && j.homes.some((h) => h.ok));
  expect(j.results.at(-1)!.ok).toBe(true);
  return { j, home: latestHome(j) };
}

function latestHome(j: Joined): MyHome {
  const ok = j.homes.filter((h): h is Extract<MyHomeEvent, { ok: true }> => h.ok);
  return ok.at(-1)!.home;
}
function latestStorage(j: Joined) {
  const ok = j.homes.filter((h): h is Extract<MyHomeEvent, { ok: true }> => h.ok);
  return ok.at(-1)!.storage;
}

async function edit(j: Joined, type: string, payload: unknown): Promise<HomeEditResultEvent> {
  const n = j.edits.length;
  j.room.send(type, payload);
  await until(() => j.edits.length > n);
  return j.edits[j.edits.length - 1];
}
const place = (j: Joined, payload: Record<string, unknown>) => edit(j, MESSAGE.PLACE_HOME_FURNITURE, payload);
const move = (j: Joined, payload: Record<string, unknown>) => edit(j, MESSAGE.MOVE_HOME_FURNITURE, payload);
const remove = (j: Joined, payload: Record<string, unknown>) => edit(j, MESSAGE.REMOVE_HOME_FURNITURE, payload);
const codeOf = (r: HomeEditResultEvent) => (r.ok ? 'ok' : r.code);

async function setStored(userId: string, kind: HomeFurnitureKind, q: number) {
  await pg.query(
    `insert into public.owned_furniture (user_id, kind, quantity) values ($1, $2, $3)
     on conflict (user_id, kind) do update set quantity = excluded.quantity`,
    [userId, kind, q],
  );
}
async function stored(userId: string, kind: HomeFurnitureKind) {
  const r = await pg.query<{ q: number }>('select quantity as q from public.owned_furniture where user_id = $1 and kind = $2', [userId, kind]);
  return r.rows.length ? Number(r.rows[0].q) : 0;
}
async function dbRows(homeId: string) {
  return (await pg.query<{ id: string; kind: string; x: number; z: number; rot_y: number }>('select id, kind, x, z, rot_y from public.home_furniture where home_id = $1 order by sort_order', [homeId])).rows;
}
async function dbRevision(homeId: string) {
  return Number((await pg.query<{ r: number }>('select revision as r from public.personal_homes where id = $1', [homeId])).rows[0].r);
}
const pieceOf = (home: MyHome, kind: HomeFurnitureKind) => home.furniture.find((f) => f.kind === kind)!;

beforeAll(async () => {
  const local = await openLocalDatabase();
  pg = local.pg;
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  const services = withDb(createTokenVerifier({ issuer: auth.issuer, keys: auth.keys }), local.db, 'local', auth);
  colyseus = await boot(createGameServer(loadEnv({ NODE_ENV: 'test', LOCAL_SUPABASE: 'true', INVITE_RATE_LIMIT_PER_MINUTE: '1000' }), services));
  const o = await auth.createUser('homeeditowner@test.local', 'password-1234', '꾸미기촌장');
  villageId = (await api('POST', '/villages', o.accessToken, { name: '꾸미기 마을' })).body.villageId;
  // DB 편집 함수 호출 수 세기 (실제 함수를 그대로 부른다)
  const real = VillageRoom.homeRepo!;
  VillageRoom.homeRepo = {
    ...real,
    placeFurniture: (...a: Parameters<HomeRepo['placeFurniture']>) => (dbCalls.place++, real.placeFurniture(...a)),
    moveFurniture: (...a: Parameters<HomeRepo['moveFurniture']>) => (dbCalls.move++, real.moveFurniture(...a)),
    removeFurniture: (...a: Parameters<HomeRepo['removeFurniture']>) => (dbCalls.remove++, real.removeFurniture(...a)),
  };
});
beforeEach(() => {
  VillageRoom.homeEditCooldownMs = 0;
});
afterAll(async () => {
  VillageRoom.homeEditCooldownMs = 200;
  await colyseus.shutdown();
});

describe('들어갈 때 받는 것', () => {
  it('내 집에 들어가면 배치와 함께 보관함(처음엔 빈 목록)이 나에게만 온다', async () => {
    const { j } = await inHome('보관함');
    expect(latestStorage(j)).toEqual([]);
    await j.room.leave();
  });

  it('GET_MY_HOME 에도 보관함이 온다 (수량 1 이상만, 종류 이름 순)', async () => {
    const m = await newMember('보관함2');
    await setStored(m.userId, 'sofa', 2);
    await setStored(m.userId, 'bed', 0);
    await setStored(m.userId, 'chair', 1);
    const j = await join(m);
    j.room.send(MESSAGE.GET_MY_HOME, {});
    await until(() => j.homes.length > 0);
    expect(latestStorage(j)).toEqual([
      { kind: 'chair', quantity: 1 },
      { kind: 'sofa', quantity: 2 },
    ]);
    await j.room.leave();
  });
});

describe('권한', () => {
  it('로그인하지 않으면 방에 들어올 수 없어 꾸미기 요청 자체를 못 한다', async () => {
    colyseus.sdk.auth.token = '';
    await expect(colyseus.sdk.joinOrCreate(ROOM_NAME, { villageId })).rejects.toThrow();
  });

  it('인증 정보가 없는 연결의 요청은 not_owner (서버 안 검사)', async () => {
    const { j, home } = await inHome('인증없음');
    const sent: HomeEditResultEvent[] = [];
    const fake = { sessionId: j.room.sessionId, auth: undefined, send: (_t: string, e: HomeEditResultEvent) => sent.push(e) };
    await (serverRoom(j) as any).handleHomeEdit(fake, 'remove', { furnitureId: home.furniture[0].id, revision: 0 });
    expect(sent.map(codeOf)).toEqual(['not_owner']);
    expect(await dbRows(home.homeId)).toHaveLength(17);
    await j.room.leave();
  });

  it('마을(내 집 밖)에서는 꾸밀 수 없다 — 집 id·ownerId 를 보내도', async () => {
    const m = await newMember('마을사람');
    const j = await join(m);
    const before = totalDbCalls();
    const r = await place(j, { kind: 'chair', x: 0, z: -1, rotStep: 0, revision: 0, homeId: '00000000-0000-4000-8000-000000000000', ownerId: m.userId });
    expect(r).toMatchObject({ ok: false, code: 'invalid_state', revision: null });
    expect(totalDbCalls()).toBe(before);
    await j.room.leave();
  });

  it('다른 사람의 집 공간 안에 있어도(손님 흉내) 그 집을 꾸밀 수 없다: not_owner, 그 집 revision 도 알려 주지 않음', async () => {
    const a = await inHome('집주인A');
    const b = await join(await newMember('손님B'));
    const bp = serverPlayer(b);
    bp.space = serverPlayer(a.j).space;
    standAt(b, 1, 0);
    const before = totalDbCalls();
    const r = await remove(b, { furnitureId: a.home.furniture[0].id, revision: 0, homeId: a.home.homeId, ownerId: a.j.member.userId });
    expect(r).toMatchObject({ ok: false, code: 'not_owner', revision: null });
    expect(totalDbCalls()).toBe(before);
    expect(await dbRows(a.home.homeId)).toHaveLength(17);
    bp.space = '';
    await Promise.all([a.j.room.leave(), b.room.leave()]);
  });

  it('다른 사람 집의 가구 id 로 옮기기·넣기 → not_found, DB 를 부르지 않고 그 집은 그대로', async () => {
    const a = await inHome('가구도둑');
    const v = await inHome('피해자');
    const victimBed = pieceOf(v.home, 'bed');
    const before = totalDbCalls();
    expect(codeOf(await move(a.j, { furnitureId: victimBed.id, x: 0, z: -1, rotStep: 0, revision: 0 }))).toBe('not_found');
    expect(codeOf(await remove(a.j, { furnitureId: victimBed.id, revision: 0 }))).toBe('not_found');
    expect(totalDbCalls()).toBe(before);
    expect((await dbRows(v.home.homeId)).find((f) => f.id === victimBed.id)).toBeDefined();
    expect(await dbRevision(v.home.homeId)).toBe(0);
    await Promise.all([a.j.room.leave(), v.j.room.leave()]);
  });

  it('메시지의 ownerId·userId·homeId 는 무시: 다른 사람 id 를 넣어도 언제나 내 집에만 놓인다', async () => {
    const a = await inHome('위조자');
    const v = await inHome('위조대상');
    await setStored(a.j.member.userId, 'plant', 1);
    const r = await place(a.j, {
      kind: 'plant', x: 0, z: -1, rotStep: 0, revision: 0,
      ownerId: v.j.member.userId, userId: v.j.member.userId, homeId: v.home.homeId,
    });
    expect(r.ok).toBe(true);
    expect(await dbRows(a.home.homeId)).toHaveLength(18);
    expect(await dbRows(v.home.homeId)).toHaveLength(17);
    expect(await dbRevision(v.home.homeId)).toBe(0);
    await Promise.all([a.j.room.leave(), v.j.room.leave()]);
  });
});

describe('DB 를 부르기 전 배치 검사', () => {
  /** 보관함에 종류를 하나 넣고 놓기를 보낸 뒤 결과 코드, DB 호출 수 변화 */
  async function tryPlace(kind: HomeFurnitureKind, x: number, z: number, rotStep = 0) {
    const { j, home } = await inHome(`검사${kind}`);
    await setStored(j.member.userId, kind, 1);
    const before = totalDbCalls();
    const r = await place(j, { kind, x, z, rotStep, revision: home.revision });
    const calls = totalDbCalls() - before;
    const rows = await dbRows(home.homeId);
    await j.room.leave();
    return { code: codeOf(r), calls, rows: rows.length, stored: await stored(j.member.userId, kind) };
  }

  it('정상 배치는 성공 (DB 한 번)', async () => {
    expect(await tryPlace('chair', 0, -1)).toEqual({ code: 'ok', calls: 1, rows: 18, stored: 0 });
  });

  for (const [what, kind, x, z, want] of [
    ['기존 가구(식탁)와 겹침', 'chair', 3.0, 0.9, 'overlap'],
    ['창문 가림 (뒤 벽 오른쪽 창문 앞 옷장)', 'wardrobe', 2.6, -3.7, 'window_blocked'],
    ['현관 앞', 'plant', 0, 3.6, 'door_blocked'],
    ['들어온 자리', 'chair', 2.2, 2.1, 'spawn_blocked'],
    ['방 밖', 'bed', 4.8, 0, 'invalid_position'],
  ] as const) {
    it(`${what} → ${want}, DB 를 부르지 않고 수량도 그대로`, async () => {
      expect(await tryPlace(kind, x, z)).toEqual({ code: want, calls: 0, rows: 17, stored: 1 });
    });
  }

  it('걸을 수 있는 바닥을 끊는 자리 → walkway_blocked (공통 검사와 같은 판정)', async () => {
    const { j, home } = await inHome('통로');
    await setStored(j.member.userId, 'desk', 1);
    // 협탁·옷장 사이 뒤 벽 구석을 책상으로 막는다
    const candidate: HomeFurniture[] = [...home.furniture, { id: 'probe', kind: 'desk', x: -2.4, z: -2.75, rotY: 0, variant: null }];
    const expected = checkHomeLayout(candidate);
    expect(expected.ok ? 'ok' : expected.code).toBe('walkway_blocked');
    const before = totalDbCalls();
    expect(codeOf(await place(j, { kind: 'desk', x: -2.4, z: -2.75, rotStep: 0, revision: 0 }))).toBe('walkway_blocked');
    expect(totalDbCalls()).toBe(before);
    await j.room.leave();
  });

  it('모르는 종류·개인 집에 없는 종류 → invalid_furniture, NaN·Infinity·숫자가 아닌 좌표 → invalid_position, 이상한 회전 → invalid_rotation (연결은 그대로)', async () => {
    const { j } = await inHome('이상한값');
    await setStored(j.member.userId, 'chair', 1);
    const before = totalDbCalls();
    for (const kind of ['throne', 'wallClock', '', 42, null]) expect(codeOf(await place(j, { kind, x: 0, z: -1, rotStep: 0, revision: 0 }))).toBe('invalid_furniture');
    for (const [x, z] of [[Number.NaN, 0], [0, Number.POSITIVE_INFINITY], [Number.NEGATIVE_INFINITY, 0], ['1', 0], [null, 0]]) {
      expect(codeOf(await place(j, { kind: 'chair', x, z, rotStep: 0, revision: 0 })), `${x},${z}`).toBe('invalid_position');
    }
    for (const rotStep of [4, -1, 1.5, '1', Math.PI / 2, null]) expect(codeOf(await place(j, { kind: 'chair', x: 0, z: -1, rotStep, revision: 0 }))).toBe('invalid_rotation');
    for (const furnitureId of ['', 'abc', 12, null]) expect(codeOf(await move(j, { furnitureId, x: 0, z: -1, rotStep: 0, revision: 0 }))).toBe('invalid_furniture');
    for (const revision of [-1, 0.5, '0', null]) expect(codeOf(await place(j, { kind: 'chair', x: 0, z: -1, rotStep: 0, revision }))).toBe('invalid_state');
    expect(totalDbCalls()).toBe(before);
    // 연결은 끊기지 않았다: 정상 요청이 그대로 된다
    expect(codeOf(await place(j, { kind: 'chair', x: 0, z: -1, rotStep: 0, revision: 0 }))).toBe('ok');
    await j.room.leave();
  });

  it('좌표는 0.05 m 격자에 맞춰 저장된다', async () => {
    const { j, home } = await inHome('격자');
    await setStored(j.member.userId, 'plant', 1);
    const r = await place(j, { kind: 'plant', x: 0.512, z: -1.234, rotStep: 0, revision: 0 });
    expect(r.ok).toBe(true);
    const row = (await dbRows(home.homeId)).find((f) => r.ok && f.id === r.furnitureId)!;
    expect([row.x, row.z]).toEqual([Math.fround(0.5), Math.fround(-1.25)]);
    await j.room.leave();
  });
});

describe('보관함 수량', () => {
  it('놓기 −1 · 넣기 +1 · 옮기기/돌리기 그대로, MY_HOME 의 배치·보관함이 함께 바뀐다', async () => {
    const { j, home } = await inHome('수량');
    const uid = j.member.userId;
    await setStored(uid, 'chair', 2);
    const placed = await place(j, { kind: 'chair', x: 0, z: -1, rotStep: 1, revision: 0 });
    expect(placed).toMatchObject({ ok: true, action: 'place', revision: 1 });
    expect(await stored(uid, 'chair')).toBe(1);
    expect(latestHome(j).revision).toBe(1);
    expect(latestHome(j).furniture.at(-1)).toMatchObject({ id: placed.ok && placed.furnitureId, kind: 'chair', x: 0, z: -1 });
    expect(latestStorage(j)).toEqual([{ kind: 'chair', quantity: 1 }]);

    const id = placed.ok ? placed.furnitureId : '';
    expect(await move(j, { furnitureId: id, x: -0.5, z: -0.5, rotStep: 2, revision: 1 })).toMatchObject({ ok: true, revision: 2 });
    expect(await stored(uid, 'chair')).toBe(1);
    expect(latestStorage(j)).toEqual([{ kind: 'chair', quantity: 1 }]);

    expect(await remove(j, { furnitureId: id, revision: 2 })).toMatchObject({ ok: true, revision: 3 });
    expect(await stored(uid, 'chair')).toBe(2);
    expect(latestStorage(j)).toEqual([{ kind: 'chair', quantity: 2 }]);
    expect(latestHome(j).furniture).toHaveLength(home.furniture.length);
    await j.room.leave();
  });

  it('보관함에 없으면 놓기 거부 (insufficient_quantity — DB 가 판정), 배치·revision 그대로', async () => {
    const { j, home } = await inHome('빈보관함');
    expect(codeOf(await place(j, { kind: 'sofa', x: 0, z: -1, rotStep: 0, revision: 0 }))).toBe('insufficient_quantity');
    expect(await dbRows(home.homeId)).toHaveLength(17);
    expect(await dbRevision(home.homeId)).toBe(0);
    await j.room.leave();
  });

  it('보관함이 999 면 넣기 거부 (inventory_limit), 가구는 그대로', async () => {
    const { j, home } = await inHome('가득');
    await setStored(j.member.userId, 'plant', 999);
    const plant = pieceOf(home, 'plant');
    expect(codeOf(await remove(j, { furnitureId: plant.id, revision: 0 }))).toBe('inventory_limit');
    expect((await dbRows(home.homeId)).some((f) => f.id === plant.id)).toBe(true);
    expect(await stored(j.member.userId, 'plant')).toBe(999);
    await j.room.leave();
  });
});

describe('캐릭터·앉기 자리', () => {
  it('캐릭터가 서 있는 자리에 놓기·옮기기 → player_blocked', async () => {
    const { j, home } = await inHome('서있음');
    await setStored(j.member.userId, 'chair', 1);
    standAt(j, 0, -1);
    expect(codeOf(await place(j, { kind: 'chair', x: 0, z: -1, rotStep: 0, revision: 0 }))).toBe('player_blocked');
    const chair = pieceOf(home, 'chair');
    expect(codeOf(await move(j, { furnitureId: chair.id, x: 0.3, z: -1, rotStep: 0, revision: 0 }))).toBe('player_blocked');
    expect(await dbRevision(home.homeId)).toBe(0);
    await j.room.leave();
  });

  it('앉아 있거나 누워 있는 동안에는 꾸밀 수 없다 (invalid_state)', async () => {
    const { j, home } = await inHome('누움');
    const space = serverPlayer(j).space;
    const bed = pieceOf(home, 'bed');
    const spot = findFurnitureSpot(space, bed.id, 0)!;
    serverPlayer(j).x = spot.stand.x;
    serverPlayer(j).z = spot.stand.z;
    await sleep(50);
    j.room.send(MESSAGE.USE_FURNITURE, { furnitureId: bed.id, spot: 0 });
    await until(() => serverPlayer(j).furnitureAction === 'lie');
    expect(codeOf(await remove(j, { furnitureId: pieceOf(home, 'plant').id, revision: 0 }))).toBe('invalid_state');
    await j.room.leave();
  });

  it('다른 사람이 앉거나 누워 있는 가구는 옮기기·돌리기·넣기 모두 in_use (자리 예약을 지우지 않는다)', async () => {
    const a = await inHome('주인');
    const b = await join(await newMember('앉은손님'));
    const space = serverPlayer(a.j).space;
    const room = serverRoom(a.j);
    const sofa = pieceOf(a.home, 'sofa');
    const bed = pieceOf(a.home, 'bed');
    // B 를 A 의 집 안 소파에 앉힌 상태로 만든다 (손님 기능을 흉내 — 실제 예약 시스템으로)
    const bp = serverPlayer(b);
    bp.space = space;
    const seat = findFurnitureSpot(space, sofa.id, 0)!;
    bp.x = seat.stand.x;
    bp.z = seat.stand.z;
    expect((room as any).furniture.use(b.room.sessionId, bp, sofa.id, 0, Date.now(), false).ok).toBe(true);
    // 누운 것도: 서버 상태의 furnitureId 로도 막힌다
    const before = totalDbCalls();
    expect(codeOf(await move(a.j, { furnitureId: sofa.id, x: sofa.x, z: sofa.z, rotStep: 0, revision: 0 }))).toBe('in_use');
    expect(codeOf(await move(a.j, { furnitureId: sofa.id, x: sofa.x, z: sofa.z, rotStep: 3, revision: 0 }))).toBe('in_use');
    expect(codeOf(await remove(a.j, { furnitureId: sofa.id, revision: 0 }))).toBe('in_use');
    bp.furnitureAction = 'lie';
    bp.furnitureId = bed.id;
    expect(codeOf(await remove(a.j, { furnitureId: bed.id, revision: 0 }))).toBe('in_use');
    expect(totalDbCalls()).toBe(before);
    expect((room as any).furniture.isFurnitureInUse(space, sofa.id)).toBe(true);
    (room as any).furniture.release(b.room.sessionId, bp);
    bp.space = '';
    await Promise.all([a.j.room.leave(), b.room.leave()]);
  });

  it('앉았다 일어난 의자를 넣으면 예약이 남지 않고, 넣은 가구에는 다시 앉을 수 없다 (서버 실내가 새 배치로 바뀜)', async () => {
    const { j, home } = await inHome('의자넣기');
    const space = serverPlayer(j).space;
    const room = serverRoom(j);
    const chair = pieceOf(home, 'chair');
    const spot = findFurnitureSpot(space, chair.id, 0)!;
    serverPlayer(j).x = spot.stand.x;
    serverPlayer(j).z = spot.stand.z;
    await sleep(50);
    j.room.send(MESSAGE.USE_FURNITURE, { furnitureId: chair.id, spot: 0 });
    await until(() => serverPlayer(j).furnitureAction === 'sit');
    await sleep(FURNITURE_TOGGLE_COOLDOWN_MS + 50);
    j.room.send(MESSAGE.LEAVE_FURNITURE, {});
    await until(() => serverPlayer(j).furnitureAction === '');
    expect(await remove(j, { furnitureId: chair.id, revision: 0 })).toMatchObject({ ok: true });
    expect((room as any).furniture.isFurnitureInUse(space, chair.id)).toBe(false);
    expect(getHouseInterior(space)!.furniture.some((f) => f.id === chair.id)).toBe(false);
    expect(findFurnitureSpot(space, chair.id, 0)).toBeNull();
    await sleep(FURNITURE_TOGGLE_COOLDOWN_MS + 50);
    const n = j.rejected.length;
    j.room.send(MESSAGE.USE_FURNITURE, { furnitureId: chair.id, spot: 0 });
    await until(() => j.rejected.length > n);
    expect(j.rejected.at(-1)!.action).toBe('furniture');
    await j.room.leave();
  });

  it('옮긴 가구는 서버 이동 충돌이 새 자리를 따른다 (옛 자리는 비고, 새 자리는 막힘), 캐릭터 위치는 그대로', async () => {
    const { j, home } = await inHome('옮기기');
    const space = serverPlayer(j).space;
    const table = pieceOf(home, 'coffeeTable');
    standAt(j, 1.5, 1.0);
    const before = { x: serverPlayer(j).x, z: serverPlayer(j).z };
    expect(isStandableIndoors(getHouseInterior(space)!, HOME_ORIGIN.x + 0, HOME_ORIGIN.z - 1)).toBe(true);
    expect(await move(j, { furnitureId: table.id, x: 0, z: -1, rotStep: 0, revision: 0 })).toMatchObject({ ok: true });
    const h = getHouseInterior(space)!;
    expect(h.revision).toBe(1);
    expect(isStandableIndoors(h, HOME_ORIGIN.x + 0, HOME_ORIGIN.z - 1)).toBe(false);
    expect(isStandableIndoors(h, HOME_ORIGIN.x + table.x, HOME_ORIGIN.z + table.z)).toBe(true);
    expect({ x: serverPlayer(j).x, z: serverPlayer(j).z }).toEqual(before);
    await j.room.leave();
  });
});

describe('revision', () => {
  it('낡은 revision → conflict, 최신 배치·보관함을 MY_HOME 으로 다시 보내 준다 (DB 를 부르지 않음)', async () => {
    const { j, home } = await inHome('낡은버전');
    const chair = pieceOf(home, 'chair');
    expect(await move(j, { furnitureId: chair.id, x: 0, z: -1, rotStep: 0, revision: 0 })).toMatchObject({ ok: true, revision: 1 });
    const homesBefore = j.homes.length;
    const before = totalDbCalls();
    const r = await move(j, { furnitureId: chair.id, x: 0.5, z: -1, rotStep: 0, revision: 0 });
    expect(r).toMatchObject({ ok: false, code: 'conflict', revision: 1 });
    expect(totalDbCalls()).toBe(before);
    expect(j.homes.length).toBeGreaterThan(homesBefore);
    expect(latestHome(j).revision).toBe(1);
    expect(latestStorage(j)).toEqual([]);
    await j.room.leave();
  });

  it('DB 가 서버보다 앞서 있으면(다른 곳에서 바뀜) DB 의 conflict → 최신 배치를 다시 읽어 보내고, 그 뒤로는 새 revision 으로 된다', async () => {
    const { j, home } = await inHome('밖에서바뀜');
    await pg.query('update public.personal_homes set revision = revision + 5 where id = $1', [home.homeId]);
    const chair = pieceOf(home, 'chair');
    const before = dbCalls.move;
    const r = await move(j, { furnitureId: chair.id, x: 0, z: -1, rotStep: 0, revision: 0 });
    expect(r).toMatchObject({ ok: false, code: 'conflict', revision: 5 });
    expect(dbCalls.move).toBe(before + 1);
    await until(() => latestHome(j).revision === 5);
    expect(await move(j, { furnitureId: chair.id, x: 0, z: -1, rotStep: 0, revision: 5 })).toMatchObject({ ok: true, revision: 6 });
    await j.room.leave();
  });

  it('같은 revision 요청을 몰아 보내면 하나만 성공 (나머지는 busy 또는 conflict), revision 은 +1', async () => {
    const { j, home } = await inHome('동시');
    await setStored(j.member.userId, 'plant', 5);
    const n = j.edits.length;
    for (const x of [-0.5, 0, 0.5, 1.0, 1.5]) j.room.send(MESSAGE.PLACE_HOME_FURNITURE, { kind: 'plant', x, z: -1, rotStep: 0, revision: 0 });
    await until(() => j.edits.length >= n + 5);
    const got = j.edits.slice(n);
    expect(got.filter((e) => e.ok)).toHaveLength(1);
    expect(got.filter((e) => !e.ok).every((e) => !e.ok && (e.code === 'busy' || e.code === 'conflict'))).toBe(true);
    expect(await dbRevision(home.homeId)).toBe(1);
    expect(await dbRows(home.homeId)).toHaveLength(18);
    expect(await stored(j.member.userId, 'plant')).toBe(4);
    await j.room.leave();
  });

  it('너무 잦은 편집은 busy (간격 200 ms)', async () => {
    VillageRoom.homeEditCooldownMs = 200;
    const { j, home } = await inHome('빠름');
    const chair = pieceOf(home, 'chair');
    expect(codeOf(await move(j, { furnitureId: chair.id, x: 0, z: -1, rotStep: 0, revision: 0 }))).toBe('ok');
    expect(codeOf(await move(j, { furnitureId: chair.id, x: 0.5, z: -1, rotStep: 0, revision: 1 }))).toBe('busy');
    await sleep(220);
    expect(codeOf(await move(j, { furnitureId: chair.id, x: 0.5, z: -1, rotStep: 0, revision: 1 }))).toBe('ok');
    await j.room.leave();
  });

  it('편집한 배치는 나갔다 다시 들어와도 그대로 (DB 가 정답)', async () => {
    const { j, home } = await inHome('다시들어옴');
    const chair = pieceOf(home, 'chair');
    expect(codeOf(await move(j, { furnitureId: chair.id, x: 0, z: -1, rotStep: 1, revision: 0 }))).toBe('ok');
    const edited = latestHome(j);
    const h = getHouseInterior(serverPlayer(j).space)!;
    serverPlayer(j).x = h.door.x;
    serverPlayer(j).z = h.door.z - 0.6;
    await sleep(1300);
    const n = j.results.length;
    j.room.send(MESSAGE.EXIT_HOUSE, {});
    await until(() => j.results.length > n);
    expect(serverPlayer(j).space).toBe('');
    await sleep(1300);
    const s = doorstep(HOME_GATE);
    serverPlayer(j).x = s.x;
    serverPlayer(j).z = s.z;
    await sleep(60);
    const k = j.results.length;
    j.room.send(MESSAGE.ENTER_HOME, {});
    await until(() => j.results.length > k);
    await until(() => latestHome(j) !== edited || j.homes.length > 0);
    expect(latestHome(j)).toEqual(edited);
    expect(getHouseInterior(serverPlayer(j).space)!.revision).toBe(1);
    await j.room.leave();
  });
});

describe('개인정보: 다른 사람에게 가지 않는다', () => {
  it('A 가 집에서 놓기·옮기기·넣기를 해도 B 는 MY_HOME·결과를 받지 않고, 날 바이트에 가구 id·집 id·좌표가 없다', async () => {
    const a = await inHome('비밀꾸미기');
    const b = await join(await newMember('구경꾼'));
    await setStored(a.j.member.userId, 'floorLamp', 1);
    const from = receivedCount(b);
    const placed = await place(a.j, { kind: 'floorLamp', x: 1.35, z: -1.15, rotStep: 0, revision: 0 });
    expect(placed.ok).toBe(true);
    const id = placed.ok ? placed.furnitureId : '';
    expect(codeOf(await move(a.j, { furnitureId: id, x: -1.65, z: -0.85, rotStep: 1, revision: 1 }))).toBe('ok');
    expect(codeOf(await remove(a.j, { furnitureId: id, revision: 2 }))).toBe('ok');
    await sleep(300);
    expect(b.homes).toEqual([]);
    expect(b.edits).toEqual([]);
    const raw = received(b, from);
    for (const secret of [id, a.home.homeId, `home:${a.home.homeId}`, 'floorLamp', a.j.member.userId]) {
      expect(raw.includes(Buffer.from(secret)), secret).toBe(false);
    }
    for (const v of [1.35, -1.15, -1.65, -0.85, HOME_ORIGIN.x + 1.35, HOME_ORIGIN.z - 1.15]) {
      expect(raw.includes(f32(v)), `f32 ${v}`).toBe(false);
      expect(raw.includes(f64be(v)), `f64 ${v}`).toBe(false);
    }
    // B 의 방 상태에는 A 가 보이지 않는다 (집 안)
    expect(b.room.state.players.get(a.j.room.sessionId)).toBeUndefined();
    // A 는 자기 결과·배치·보관함을 받았다
    expect(a.j.edits.slice(-3).every((e) => e.ok)).toBe(true);
    await Promise.all([a.j.room.leave(), b.room.leave()]);
  });
});
