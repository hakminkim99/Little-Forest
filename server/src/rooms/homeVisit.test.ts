/**
 * 개인 집 출입 (개인 집 시스템 3단계) — 실제 서버 + 실제 WebSocket 클라이언트 두 개 이상, DB 는 로컬 PGlite.
 *
 * 특히 확인하는 것: 다른 사람(B)의 브라우저가 "받은 데이터"에 A 의 개인 집 id·실내 좌표가 없는지.
 * 화면에 그리지 않는 것만으로는 부족하므로, B 의 클라이언트가 서버에서 받은 날 바이트(raw bytes)를 모두 모아
 * 그 안에 A 의 집 id 문자열·실내 좌표(float32)가 들어 있지 않은지를 직접 검사한다.
 * (테스트에서 서버 쪽 위치를 직접 옮기는 것은 "문 앞까지 걸어간 상태"를 빨리 만들기 위해서다)
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { boot, type ColyseusTestServer } from '@colyseus/testing';
import { Room as SdkRoom, type Room as ClientRoom } from '@colyseus/sdk';
import type { PGlite } from '@electric-sql/pglite';
import {
  EVENT,
  HOME_GATE,
  HOUSE_TRANSITION_COOLDOWN_MS,
  FURNITURE_TOGGLE_COOLDOWN_MS,
  MESSAGE,
  ROOM_NAME,
  DEFAULT_HOME_TEMPLATE_ID,
  doorstep,
  findFurnitureSpot,
  getHomeTemplate,
  getHouseInterior,
  isHomeSpace,
  localToWorld,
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
import { withDb } from '../services';
import { VillageRoom } from './VillageRoom';

const BASE = 'http://localhost:2568';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const COOLDOWN = HOUSE_TRANSITION_COOLDOWN_MS + 100;
const template = getHomeTemplate(DEFAULT_HOME_TEMPLATE_ID)!;
let colyseus: ColyseusTestServer;
let pg: PGlite;
let auth: LocalAuth;
let villageId = '';
let userCount = 0;

// ── B 가 서버에서 받은 날 바이트를 모두 모은다 (첫 전체 상태 포함) ──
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
    await sleep(20);
  }
}

interface Member {
  userId: string;
  token: string;
}

async function newMember(name: string): Promise<Member> {
  const u = await auth.createUser(`homevisit${++userCount}@test.local`, 'password-1234', name);
  await pg.query('insert into public.village_members (village_id, user_id) values ($1, $2)', [villageId, u.userId]);
  expect((await api('PUT', '/me/character', u.accessToken, { name, species: 'rabbit', colorId: 'snow' })).status).toBe(200);
  return { userId: u.userId, token: u.accessToken };
}

interface Joined {
  room: ClientRoom<any, any>;
  rejected: RejectedEvent[];
  results: SpaceResultEvent[];
  homes: MyHomeEvent[];
}

async function join(m: Member): Promise<Joined> {
  colyseus.sdk.auth.token = m.token;
  const room = (await colyseus.sdk.joinOrCreate(ROOM_NAME, { villageId })) as ClientRoom<any, any>;
  const j: Joined = { room, rejected: [], results: [], homes: [] };
  let gotData = false;
  room.onMessage(EVENT.PLAYER_DATA, (_: PlayerDataEvent) => (gotData = true));
  room.onMessage(EVENT.REJECTED, (e: RejectedEvent) => j.rejected.push(e));
  room.onMessage(EVENT.SPACE_RESULT, (e: SpaceResultEvent) => j.results.push(e));
  room.onMessage(EVENT.MY_HOME, (e: MyHomeEvent) => j.homes.push(e));
  for (const t of [EVENT.VILLAGE_INFO, EVENT.SOCIAL_HISTORY, EVENT.SOCIAL, EVENT.GATHER_STATE, EVENT.SAVE_STATUS]) room.onMessage(t, () => undefined);
  await until(() => room.state?.players !== undefined && gotData);
  return j;
}

const serverRoom = (j: Joined) => colyseus.getRoomById(j.room.roomId) as unknown as VillageRoom;
const serverPlayer = (j: Joined) => serverRoom(j).state.players.get(j.room.sessionId)!;
/** viewer 의 클라이언트가 받은 방 상태에 있는 who */
const seen = (viewer: Joined, who: Joined) => viewer.room.state.players.get(who.room.sessionId);
/** viewer 가 지금까지 받은 날 바이트 (from 번째 메시지부터) */
const received = (viewer: Joined, from = 0) => Buffer.concat((rawOf.get(viewer.room) ?? []).slice(from));
const receivedCount = (viewer: Joined) => (rawOf.get(viewer.room) ?? []).length;
const f32 = (v: number) => Buffer.from(new Float32Array([v]).buffer);

function placeAt(j: Joined, x: number, z: number, rotY = 0) {
  const p = serverPlayer(j);
  p.x = x;
  p.z = z;
  p.rotY = rotY;
}

/** 개인 집 입구 앞 (길 쪽) */
function placeAtGate(j: Joined, rotY = 0.9) {
  const s = doorstep(HOME_GATE);
  placeAt(j, s.x, s.z, rotY);
  return { x: s.x, z: s.z, rotY };
}

async function result(j: Joined, send: () => void): Promise<SpaceResultEvent> {
  const n = j.results.length;
  send();
  await until(() => j.results.length > n);
  return j.results[j.results.length - 1];
}
const enterHome = (j: Joined, payload: unknown = {}) => result(j, () => j.room.send(MESSAGE.ENTER_HOME, payload));
const exitHouse = (j: Joined) => result(j, () => j.room.send(MESSAGE.EXIT_HOUSE, {}));

function toInteriorDoor(j: Joined) {
  const h = getHouseInterior(serverPlayer(j).space)!;
  placeAt(j, h.door.x, h.door.z - 0.6, 0);
}

const homeIdOf = async (userId: string) =>
  (await pg.query<{ id: string }>('select id from public.personal_homes where owner_id = $1', [userId])).rows[0]?.id ?? null;

async function savedPosition(userId: string) {
  const r = await pg.query<{ x: number; z: number }>('select x, z from public.player_positions where user_id = $1 and village_id = $2', [userId, villageId]);
  return r.rows[0] ?? null;
}

beforeAll(async () => {
  const local = await openLocalDatabase();
  pg = local.pg;
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  const services = withDb(createTokenVerifier({ issuer: auth.issuer, keys: auth.keys }), local.db, 'local', auth);
  colyseus = await boot(createGameServer(loadEnv({ NODE_ENV: 'test', LOCAL_SUPABASE: 'true', INVITE_RATE_LIMIT_PER_MINUTE: '1000' }), services));
  const o = await auth.createUser('homevisitowner@test.local', 'password-1234', '입구촌장');
  villageId = (await api('POST', '/villages', o.accessToken, { name: '내 집 입구 마을' })).body.villageId;
});
afterAll(async () => {
  await colyseus.shutdown();
});

describe('개인 집 입장', () => {
  it('입구 앞에서 들어가면 DB 에 있는 "내 집" 공간으로, 배치(17개, 템플릿 순서)는 나에게만 온다', async () => {
    const m = await newMember('집주인');
    const a = await join(m);
    placeAtGate(a);
    await sleep(80);
    const r = await enterHome(a);
    expect(r.ok).toBe(true);
    const homeId = await homeIdOf(m.userId);
    expect(homeId).not.toBeNull();
    expect(r.space).toBe(`home:${homeId}`);
    await until(() => seen(a, a)?.space === r.space);
    const interior = getHouseInterior(r.space)!;
    expect(seen(a, a).x).toBeCloseTo(interior.spawn.x, 3);
    expect(seen(a, a).z).toBeCloseTo(interior.spawn.z, 3);
    const home = a.homes.at(-1)!;
    expect(home.ok).toBe(true);
    if (!home.ok) return;
    expect(home.home.homeId).toBe(homeId);
    expect(home.home.revision).toBe(0);
    expect(home.home.furniture.map((f) => f.kind)).toEqual(template.furniture.map((f) => f.kind));
    // 서버가 그 집에 쓰는 실내 = 보낸 배치와 같은 자리·회전
    home.home.furniture.forEach((f, i) => {
      expect(interior.furniture[i]).toMatchObject({ id: f.id, kind: f.kind });
      expect(interior.furniture[i].x).toBeCloseTo(f.x, 5);
      expect(interior.furniture[i].rotY).toBeCloseTo(f.rotY, 5);
    });
    await a.room.leave();
  });

  it('입구에서 멀면 들어갈 수 없다 (서버가 가진 위치로 판단)', async () => {
    const a = await join(await newMember('먼곳'));
    const far = localToWorld(HOME_GATE.x, HOME_GATE.z, HOME_GATE.rotY, 0, 4);
    placeAt(a, far.x, far.z);
    await sleep(80);
    const r = await enterHome(a);
    expect(r).toMatchObject({ ok: false, space: '' });
    expect(serverPlayer(a).space).toBe('');
    // 입구 뒤쪽(벽 너머)도 안 된다
    const back = localToWorld(HOME_GATE.x, HOME_GATE.z, HOME_GATE.rotY, 0, -1);
    placeAt(a, back.x, back.z);
    await sleep(80);
    expect((await enterHome(a)).ok).toBe(false);
    await a.room.leave();
  });

  it('메시지에 다른 사람의 homeId·userId·ownerId 를 넣어도 무시하고 내 집으로만 간다', async () => {
    const victim = await newMember('피해자');
    const v = await join(victim);
    placeAtGate(v);
    await sleep(80);
    expect((await enterHome(v)).ok).toBe(true);
    const victimHome = (await homeIdOf(victim.userId))!;
    const m = await newMember('꾀돌이');
    const a = await join(m);
    placeAtGate(a);
    await sleep(80);
    const r = await enterHome(a, { homeId: victimHome, userId: victim.userId, ownerId: victim.userId, space: `home:${victimHome}` });
    expect(r.ok).toBe(true);
    expect(r.space).toBe(`home:${await homeIdOf(m.userId)}`);
    expect(r.space).not.toContain(victimHome);
    // 공용 집 입장 메시지로 남의 개인 집 공간을 보내도 안 된다
    await sleep(COOLDOWN);
    toInteriorDoor(a);
    expect((await exitHouse(a)).ok).toBe(true);
    await sleep(COOLDOWN);
    placeAtGate(a);
    const viaGateId = await result(a, () => a.room.send(MESSAGE.ENTER_HOUSE, { buildingId: HOME_GATE.id }));
    expect(viaGateId.ok).toBe(false);
    expect(serverPlayer(a).space).toBe('');
    // 남의 개인 집 공간 id 를 공용 집 입장으로: id 가 길어 입력 검사에서 걸린다 →
    // Colyseus 가 그 연결을 끊는다(잘못된 메시지에 대한 기존 동작). 어느 경우든 남의 집에는 들어가지 못한다
    const sid = a.room.sessionId;
    const room = serverRoom(a);
    const n = a.results.length;
    a.room.reconnection.enabled = false;
    a.room.send(MESSAGE.ENTER_HOUSE, { buildingId: `home:${victimHome}` });
    await sleep(400);
    expect(a.results.slice(n).some((x) => x.ok)).toBe(false);
    const after = room.state.players.get(sid);
    expect(after === undefined || after.space === '').toBe(true);
    await a.room.leave().catch(() => undefined);
    await v.room.leave();
  });

  it('로그인하지 않은 사람·마을 구성원이 아닌 사람은 방에 들어올 수 없어 입장 요청을 못 한다', async () => {
    colyseus.sdk.auth.token = '';
    await expect(colyseus.sdk.joinOrCreate(ROOM_NAME, { villageId })).rejects.toThrow();
    const stranger = await auth.createUser('homevisit-stranger@test.local', 'password-1234', '나그네');
    colyseus.sdk.auth.token = stranger.accessToken;
    await expect(colyseus.sdk.joinOrCreate(ROOM_NAME, { villageId })).rejects.toThrow();
    expect(await homeIdOf(stranger.userId)).toBeNull();
  });

  it('집 정보를 못 읽거나 배치가 잘못되면 들어가지 않고 마을에 그대로 (안전하게 거절)', async () => {
    const a = await join(await newMember('고장'));
    const original = VillageRoom.homeRepo!;
    const good = await original.getOrCreateHome(serverPlayer(a).userId);
    if (!good.ok) throw new Error('생성 실패');
    const cases: Array<() => Promise<any>> = [
      async () => ({ ok: false, code: 'no_profile' }),
      async () => {
        throw new Error('DB 끊김');
      },
      // 같은 가구 id 두 번
      async () => ({ ...good, home: { ...good.home, furniture: [good.home.furniture[0], good.home.furniture[0]] } }),
      // 들어온 자리를 막는 가구
      async () => ({ ...good, home: { ...good.home, furniture: [{ ...good.home.furniture[0], kind: 'sofa', x: 0, z: 2.1, rotY: 0 }] } }),
      // 41개
      async () => ({ ...good, home: { ...good.home, furniture: Array.from({ length: 41 }, (_, i) => ({ ...good.home.furniture[0], id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}` })) } }),
    ];
    try {
      for (const fake of cases) {
        VillageRoom.homeRepo = { ...original, getOrCreateHome: fake } as typeof original;
        placeAtGate(a);
        await sleep(60);
        const r = await enterHome(a);
        expect(r.ok).toBe(false);
        expect(serverPlayer(a).space).toBe('');
      }
    } finally {
      VillageRoom.homeRepo = original;
    }
    await a.room.leave();
  });

  it('입장 요청을 몰아 보내도 한 번만 들어가고 실내 등록도 하나', async () => {
    const m = await newMember('연타');
    const a = await join(m);
    placeAtGate(a);
    await sleep(80);
    for (let i = 0; i < 5; i++) a.room.send(MESSAGE.ENTER_HOME, {});
    await until(() => a.results.some((r) => r.ok));
    await sleep(400);
    expect(a.results.filter((r) => r.ok)).toHaveLength(1);
    const space = serverPlayer(a).space;
    expect(isHomeSpace(space)).toBe(true);
    expect(getHouseInterior(space)).not.toBeNull();
    // 이미 집 안에서 또 보내면 거절 (공간 그대로)
    const again = await enterHome(a);
    expect(again.ok).toBe(false);
    expect(serverPlayer(a).space).toBe(space);
    expect((serverRoom(a) as any).homeSpaces.get(m.userId)).toBe(space);
    await a.room.leave();
  });

  it('점프 중·가구 사용 중·낚시 같은 활동 중에는 들어갈 수 없다', async () => {
    const a = await join(await newMember('바쁨'));
    placeAtGate(a);
    await sleep(80);
    serverPlayer(a).action = 'fishing';
    expect((await enterHome(a)).ok).toBe(false);
    serverPlayer(a).action = '';
    a.room.send(MESSAGE.JUMP, {});
    await until(() => serverPlayer(a).jumpSeq > 0);
    const r = await enterHome(a);
    expect(r).toMatchObject({ ok: false });
    expect(serverPlayer(a).space).toBe('');
    await a.room.leave();
  });
});

describe('개인 집 퇴장', () => {
  it('출구로 나오면 들어가기 전 마을 위치·방향으로, 중복 퇴장 요청은 거절', async () => {
    const m = await newMember('나들이');
    const a = await join(m);
    const before = placeAtGate(a, 1.1);
    await sleep(80);
    expect((await enterHome(a)).ok).toBe(true);
    // 출구에서 멀면 못 나간다
    await sleep(COOLDOWN);
    expect((await exitHouse(a)).ok).toBe(false);
    toInteriorDoor(a);
    await sleep(60);
    const out = await exitHouse(a);
    expect(out).toMatchObject({ ok: true, space: '' });
    await until(() => seen(a, a).space === '');
    expect(seen(a, a).x).toBeCloseTo(before.x, 3);
    expect(seen(a, a).z).toBeCloseTo(before.z, 3);
    expect(seen(a, a).rotY).toBeCloseTo(before.rotY, 3);
    // 이미 나왔는데 또 나가기 → 거절, 위치 그대로
    const twice = await exitHouse(a);
    expect(twice.ok).toBe(false);
    expect(serverPlayer(a).x).toBeCloseTo(before.x, 3);
    expect((serverRoom(a) as any).homeSpaces.has(m.userId)).toBe(false);
    await a.room.leave();
  });

  it('보관한 마을 위치가 안전하지 않으면 입구 앞 길 쪽으로 나온다', async () => {
    const m = await newMember('엉뚱');
    const a = await join(m);
    placeAtGate(a);
    await sleep(80);
    expect((await enterHome(a)).ok).toBe(true);
    // 보관된 위치를 마을 밖·충돌체 위로 망가뜨린다 (서버 메모리)
    const visits = (serverRoom(a) as any).houses.visits as Map<string, { space: string; pose: { x: number; z: number; rotY: number } }>;
    visits.get(m.userId)!.pose = { x: 999, z: 999, rotY: 0 };
    await sleep(COOLDOWN);
    toInteriorDoor(a);
    expect((await exitHouse(a)).ok).toBe(true);
    const safe = doorstep(HOME_GATE);
    expect(serverPlayer(a).x).toBeCloseTo(safe.x, 3);
    expect(serverPlayer(a).z).toBeCloseTo(safe.z, 3);
    await a.room.leave();
  });

  it('집 안에서 연결을 끊고 나가면: 방·실내 등록이 정리되고, 저장 위치는 실내가 아니라 마을 위치', async () => {
    const m = await newMember('퇴근');
    const a = await join(m);
    const before = placeAtGate(a);
    await sleep(80);
    const r = await enterHome(a);
    expect(r.ok).toBe(true);
    const room = serverRoom(a);
    await a.room.leave();
    await until(() => !room.state.players.has(a.room.sessionId));
    expect(getHouseInterior(r.space)).toBeNull();
    expect((room as any).homeSpaces.has(m.userId)).toBe(false);
    expect((room as any).houses.visits.has(m.userId)).toBe(false);
    let saved = await savedPosition(m.userId);
    for (let i = 0; !saved && i < 100; i++) {
      await sleep(40);
      saved = await savedPosition(m.userId);
    }
    expect(saved!.x).toBeCloseTo(before.x, 2);
    expect(saved!.z).toBeCloseTo(before.z, 2);
  });
});

describe('개인 집 안', () => {
  it('침대에 눕고 소파·의자에 앉고 일어날 수 있다 (DB 가구 id 로 자리 예약은 서버가)', async () => {
    const a = await join(await newMember('쉬는중'));
    placeAtGate(a);
    await sleep(80);
    const r = await enterHome(a);
    expect(r.ok).toBe(true);
    const home = a.homes.at(-1)!;
    if (!home.ok) throw new Error('배치 없음');
    for (const kind of ['bed', 'sofa', 'chair'] as const) {
      const piece = home.home.furniture.find((f) => f.kind === kind)!;
      const spot = findFurnitureSpot(r.space, piece.id, 0)!;
      expect(spot, kind).not.toBeNull();
      placeAt(a, spot.stand.x, spot.stand.z);
      await sleep(FURNITURE_TOGGLE_COOLDOWN_MS + 60);
      a.room.send(MESSAGE.USE_FURNITURE, { furnitureId: piece.id, spot: 0 });
      await until(() => seen(a, a).furnitureAction !== '');
      expect(seen(a, a).furnitureAction).toBe(kind === 'bed' ? 'lie' : 'sit');
      expect(seen(a, a).furnitureId).toBe(piece.id);
      await sleep(FURNITURE_TOGGLE_COOLDOWN_MS + 60);
      a.room.send(MESSAGE.LEAVE_FURNITURE, {});
      await until(() => seen(a, a).furnitureAction === '');
    }
    // 공용 집 가구 id 로는 앉을 수 없다
    a.room.send(MESSAGE.USE_FURNITURE, { furnitureId: 'house-sky:sofa', spot: 0 });
    await until(() => a.rejected.some((e) => e.action === 'furniture'));
    await a.room.leave();
  });

  it('실내 벽 밖으로 못 나가고, 마을 전용 활동(낚시·장식물)은 거절된다', async () => {
    const a = await join(await newMember('실내'));
    placeAtGate(a);
    await sleep(80);
    const r = await enterHome(a);
    const h = getHouseInterior(r.space)!;
    for (let i = 0; i < 40; i++) {
      a.room.send(MESSAGE.INPUT, { seq: 100 + i, dx: 0, dz: 1 });
      await sleep(34);
    }
    await sleep(200);
    expect(serverPlayer(a).z).toBeLessThanOrEqual(h.bounds.maxZ);
    expect(serverPlayer(a).space).toBe(r.space);
    a.room.send(MESSAGE.FISH_CAST, {});
    await until(() => a.rejected.some((e) => e.action === 'fish'));
    expect(a.rejected.find((e) => e.action === 'fish')!.reason).toContain('집 안에서는');
    await a.room.leave();
  });

  it('다른 창에서 넘겨받아도(연결 인계) 집 안 상태를 이어 가고, 나가면 원래 마을 위치로', async () => {
    const m = await newMember('인계');
    const a = await join(m);
    const before = placeAtGate(a);
    await sleep(80);
    const r = await enterHome(a);
    const second = await join(m);
    expect(seen(second, second).space).toBe(r.space);
    expect(getHouseInterior(r.space)).not.toBeNull();
    await sleep(COOLDOWN);
    toInteriorDoor(second);
    expect((await exitHouse(second)).ok).toBe(true);
    await until(() => seen(second, second).space === '');
    expect(seen(second, second).x).toBeCloseTo(before.x, 3);
    expect(getHouseInterior(r.space)).toBeNull();
    await second.room.leave();
  });

  it('잠깐 끊겼다 다시 붙어도 집 안 그대로', async () => {
    const a = await join(await newMember('재접속'));
    placeAtGate(a);
    await sleep(80);
    const r = await enterHome(a);
    const { sessionId, reconnectionToken } = a.room;
    a.room.reconnection.enabled = false;
    a.room.connection.close();
    await sleep(300);
    const back = (await colyseus.sdk.reconnect(reconnectionToken)) as ClientRoom<any, any>;
    await until(() => back.state?.players?.get(sessionId)?.connected === true);
    expect(back.state.players.get(sessionId).space).toBe(r.space);
    await back.leave();
  });
});

describe('네트워크 보안: 다른 사람(B)이 받은 데이터에 A 의 개인 집 정보가 없다', () => {
  it('A 가 집에 있는 동안 B 의 방 상태·날 바이트에 A 의 집 id·실내 좌표·가구 id 가 없다, 나오면 다시 보인다', async () => {
    const ma = await newMember('비밀집');
    const a = await join(ma);
    const b = await join(await newMember('구경꾼'));
    await until(() => seen(b, a) !== undefined);
    const start = placeAtGate(a);
    await sleep(150);
    const mark = receivedCount(b);
    const r = await enterHome(a);
    expect(r.ok).toBe(true);
    const homeId = (await homeIdOf(ma.userId))!;
    // B 의 방 상태에서 A 가 빠진다
    await until(() => seen(b, a) === undefined);

    // A 가 집 안을 걷고, 소파에 앉고, 점프한다 (B 에게는 아무것도 가지 않아야 한다)
    const positions: number[] = [];
    for (let i = 0; i < 25; i++) {
      a.room.send(MESSAGE.INPUT, { seq: 500 + i, dx: -0.6, dz: -1 });
      await sleep(34);
      positions.push(seen(a, a).x, seen(a, a).z);
    }
    await sleep(200);
    const home = a.homes.at(-1)!;
    if (!home.ok) throw new Error('배치 없음');
    const sofa = home.home.furniture.find((f) => f.kind === 'sofa')!;
    const spot = findFurnitureSpot(r.space, sofa.id, 0)!;
    placeAt(a, spot.stand.x, spot.stand.z);
    await sleep(FURNITURE_TOGGLE_COOLDOWN_MS + 60);
    a.room.send(MESSAGE.USE_FURNITURE, { furnitureId: sofa.id, spot: 0 });
    await until(() => seen(a, a).furnitureAction === 'sit');
    positions.push(seen(a, a).x, seen(a, a).z);
    await sleep(300);
    a.room.send(MESSAGE.CHAT, { text: '집이 좋아요' });
    await sleep(300);

    // ① B 의 방 상태(디코딩된 값)
    expect(seen(b, a)).toBeUndefined();
    const bState = JSON.stringify(b.room.state.toJSON());
    expect(bState).not.toContain(homeId);
    expect(bState).not.toContain('home:');
    expect(bState).not.toContain(sofa.id);
    // ② B 가 실제로 받은 날 바이트 (A 가 들어간 뒤 전부) — 화면 필터가 아니라 전송 자체를 검사
    const bytes = received(b, mark);
    expect(bytes.length).toBeGreaterThan(0);
    expect(bytes.includes(Buffer.from(homeId))).toBe(false);
    expect(bytes.includes(Buffer.from('home:'))).toBe(false);
    expect(bytes.includes(Buffer.from(sofa.id))).toBe(false);
    // 실내 좌표 (A 화면에 보인 값 = 서버가 보낸 float32) 가 B 쪽 바이트에 하나도 없다
    const interior = getHouseInterior(r.space)!;
    const indoor = [...new Set(positions)].filter((v) => Math.abs(v - interior.origin.x) < 6 || Math.abs(v - interior.origin.z) < 5);
    expect(indoor.length).toBeGreaterThan(10);
    for (const v of indoor) expect(bytes.includes(f32(v)), `좌표 ${v}`).toBe(false);
    // ③ 채팅은 같은 마을 사람에게 가지만, 위치·공간은 담기지 않는다
    // (채팅 이벤트 모양: kind·userId·sessionId·name·species·colorId·text)

    // A 가 나오면 B 에게 다시 보이고, 마을 위치로 보인다
    await sleep(FURNITURE_TOGGLE_COOLDOWN_MS + 60);
    a.room.send(MESSAGE.LEAVE_FURNITURE, {});
    await until(() => seen(a, a).furnitureAction === '');
    toInteriorDoor(a);
    await sleep(COOLDOWN);
    expect((await exitHouse(a)).ok).toBe(true);
    await until(() => seen(b, a) !== undefined);
    expect(seen(b, a).space).toBe('');
    expect(seen(b, a).x).toBeCloseTo(start.x, 2);
    expect(seen(b, a).z).toBeCloseTo(start.z, 2);
    // 다시 마을에서 움직이면 B 에게 평소처럼 동기화된다
    const x0 = seen(b, a).x;
    for (let i = 0; i < 10; i++) {
      a.room.send(MESSAGE.INPUT, { seq: 700 + i, dx: 1, dz: 0 });
      await sleep(34);
    }
    await until(() => Math.abs(seen(b, a).x - x0) > 0.3);
    await Promise.all([a.room.leave(), b.room.leave()]);
  });

  it('A 가 집 안에 있을 때 들어온 C 는 처음 받는 전체 상태에도 A 의 집 정보가 없다', async () => {
    const ma = await newMember('먼저집');
    const a = await join(ma);
    placeAtGate(a);
    await sleep(80);
    const r = await enterHome(a);
    expect(r.ok).toBe(true);
    const homeId = (await homeIdOf(ma.userId))!;
    const c = await join(await newMember('늦게온'));
    await sleep(300);
    expect(seen(c, a)).toBeUndefined();
    const all = received(c);
    expect(all.includes(Buffer.from(homeId))).toBe(false);
    expect(all.includes(Buffer.from('home:'))).toBe(false);
    // C 와 A 는 서로 다른 공간 → 인사도 안 된다 (A 의 sessionId 를 알아도)
    c.room.send(MESSAGE.GREET, { targetSessionId: a.room.sessionId });
    await until(() => c.rejected.some((e) => e.action === 'greet'));
    // 나 자신(A)은 내 상태를 그대로 받는다
    expect(seen(a, a).space).toBe(r.space);
    await Promise.all([a.room.leave(), c.room.leave()]);
  });

  it('공용 집(하늘색 집) 안에 있는 사람은 지금처럼 모두에게 동기화된다 (공용 집 동작 그대로)', async () => {
    const a = await join(await newMember('공용손님'));
    const b = await join(await newMember('공용구경'));
    const s = doorstep((await import('@little-forest/shared')).getBuilding('house-sky'));
    placeAt(a, s.x, s.z);
    await sleep(80);
    const r = await result(a, () => a.room.send(MESSAGE.ENTER_HOUSE, { buildingId: 'house-sky' }));
    expect(r.ok).toBe(true);
    await until(() => seen(b, a)?.space === 'house-sky');
    await Promise.all([a.room.leave(), b.room.leave()]);
  });
});
