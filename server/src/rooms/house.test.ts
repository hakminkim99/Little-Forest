/**
 * 집 입장·퇴장 통합 테스트.
 * 실제 서버 + 실제 WebSocket 클라이언트로 공간 전환·멀티플레이·저장·재접속을 확인한다.
 * (테스트에서 서버 쪽 위치를 직접 옮기는 것은 "문 앞까지 걸어간 상태"를 빨리 만들기 위해서다)
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { boot, type ColyseusTestServer } from '@colyseus/testing';
import type { Room as ClientRoom } from '@colyseus/sdk';
import type { PGlite } from '@electric-sql/pglite';
import {
  EVENT,
  HOUSE_TRANSITION_COOLDOWN_MS,
  MESSAGE,
  PLAYER_RADIUS,
  ROOM_NAME,
  doorstep,
  findFurnitureSpot,
  FURNITURE_TOGGLE_COOLDOWN_MS,
  getBuilding,
  getHouseInterior,
  INPUT_DT,
  movementOptionsFor,
  stepMovement,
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
import type { VillageRoom } from './VillageRoom';

const BASE = 'http://localhost:2568';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let colyseus: ColyseusTestServer;
let pg: PGlite;
let auth: LocalAuth;
let villageId = '';
let userCount = 0;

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
  const u = await auth.createUser(`house${++userCount}@test.local`, 'password-1234', name);
  await pg.query('insert into public.village_members (village_id, user_id) values ($1, $2)', [villageId, u.userId]);
  expect((await api('PUT', '/me/character', u.accessToken, { name, species: 'rabbit', colorId: 'snow' })).status).toBe(200);
  return { userId: u.userId, token: u.accessToken };
}

interface Joined {
  room: ClientRoom<any, any>;
  rejected: RejectedEvent[];
  results: SpaceResultEvent[];
}

async function join(m: Member): Promise<Joined> {
  colyseus.sdk.auth.token = m.token;
  const room = (await colyseus.sdk.joinOrCreate(ROOM_NAME, { villageId })) as ClientRoom<any, any>;
  const j: Joined = { room, rejected: [], results: [] };
  let gotData = false;
  room.onMessage(EVENT.PLAYER_DATA, (_: PlayerDataEvent) => (gotData = true));
  room.onMessage(EVENT.REJECTED, (e: RejectedEvent) => j.rejected.push(e));
  room.onMessage(EVENT.SPACE_RESULT, (e: SpaceResultEvent) => j.results.push(e));
  for (const t of [EVENT.VILLAGE_INFO, EVENT.SOCIAL_HISTORY, EVENT.SOCIAL, EVENT.GATHER_STATE, EVENT.SAVE_STATUS]) room.onMessage(t, () => undefined);
  await until(() => room.state?.players !== undefined && gotData);
  return j;
}

const serverRoom = (j: Joined) => colyseus.getRoomById(j.room.roomId) as unknown as VillageRoom;
const serverPlayer = (j: Joined) => serverRoom(j).state.players.get(j.room.sessionId)!;
/** viewer 화면(받은 방 상태)에 보이는 who 의 상태 */
const seen = (viewer: Joined, who: Joined) => viewer.room.state.players.get(who.room.sessionId);

/** 서버 쪽 위치를 옮긴다 (걸어서 간 것과 같은 상태) */
function placeAt(j: Joined, x: number, z: number, rotY = 0) {
  const p = serverPlayer(j);
  p.x = x;
  p.z = z;
  p.rotY = rotY;
}

function placeAtDoor(j: Joined, buildingId: string, offsetX = 0) {
  const s = doorstep(getBuilding(buildingId));
  placeAt(j, s.x + offsetX, s.z, 0.7);
  return { x: s.x + offsetX, z: s.z, rotY: 0.7 };
}

async function enter(j: Joined, buildingId: string): Promise<SpaceResultEvent> {
  const n = j.results.length;
  j.room.send(MESSAGE.ENTER_HOUSE, { buildingId });
  await until(() => j.results.length > n);
  return j.results[j.results.length - 1];
}

async function exit(j: Joined): Promise<SpaceResultEvent> {
  const n = j.results.length;
  j.room.send(MESSAGE.EXIT_HOUSE, {});
  await until(() => j.results.length > n);
  return j.results[j.results.length - 1];
}

function toInteriorDoor(j: Joined) {
  const h = getHouseInterior(serverPlayer(j).space)!;
  placeAt(j, h.door.x, h.door.z - 0.6, 0);
}

async function savedPosition(userId: string) {
  const r = await pg.query<{ x: number; z: number; rot_y: number }>(
    'select x, z, rot_y from public.player_positions where user_id = $1 and village_id = $2',
    [userId, villageId],
  );
  return r.rows[0] ?? null;
}

let seq = 1000;
/** 입력을 1/30초 간격으로 보내 서버에서 걷게 한다 (한꺼번에 보내면 서버가 대기열 상한만큼만 받는다) */
async function walk(j: Joined, dx: number, dz: number, count: number) {
  for (let i = 0; i < count; i++) {
    j.room.send(MESSAGE.INPUT, { seq: ++seq, dx, dz });
    await sleep(34);
  }
  await sleep(250);
}

beforeAll(async () => {
  const local = await openLocalDatabase();
  pg = local.pg;
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  const services = withDb(createTokenVerifier({ issuer: auth.issuer, keys: auth.keys }), local.db, 'local', auth);
  colyseus = await boot(createGameServer(loadEnv({ NODE_ENV: 'test', LOCAL_SUPABASE: 'true', INVITE_RATE_LIMIT_PER_MINUTE: '1000' }), services));
  const o = await auth.createUser('houseowner@test.local', 'password-1234', '집촌장');
  villageId = (await api('POST', '/villages', o.accessToken, { name: '집 마을' })).body.villageId;
});
afterAll(async () => {
  await colyseus.shutdown();
});

describe('집 입장·퇴장 (실제 서버)', () => {
  it('하늘색 집: 두 친구가 같은 집에 들어가 서로 보이고, 한 명이 나가도 남은 친구는 계속 논다', async () => {
    const a = await join(await newMember('다람'));
    const b = await join(await newMember('토토'));
    await until(() => seen(b, a) !== undefined && seen(a, b) !== undefined);
    const beforeA = placeAtDoor(a, 'house-sky');
    placeAtDoor(b, 'house-sky', 0.5);
    await sleep(120);

    expect(await enter(a, 'house-sky')).toEqual({ ok: true, space: 'house-sky' });
    const sky = getHouseInterior('house-sky')!;
    await until(() => seen(b, a)?.space === 'house-sky');
    expect(seen(b, a).x).toBeCloseTo(sky.spawn.x, 3);
    expect(seen(b, a).z).toBeCloseTo(sky.spawn.z, 3);
    expect(seen(b, b).space).toBe('');

    expect(await enter(b, 'house-sky')).toEqual({ ok: true, space: 'house-sky' });
    await until(() => seen(a, b)?.space === 'house-sky');
    // 먼저 들어온 A 와 겹치지 않는 자리
    expect(Math.hypot(seen(a, b).x - seen(a, a).x, seen(a, b).z - seen(a, a).z)).toBeGreaterThanOrEqual(0.9);

    // 같은 집 안에서 점프·감정 표현이 서로에게 보인다
    const jumpBefore = seen(b, a).jumpSeq;
    a.room.send(MESSAGE.JUMP, {});
    await until(() => seen(b, a).jumpSeq === jumpBefore + 1);
    a.room.send(MESSAGE.EMOTE, { emote: 'heart' });
    await until(() => seen(b, a).emote === 'heart');
    // 같은 집이면 인사도 된다
    const greetedBefore = a.rejected.length;
    placeAt(b, sky.spawn.x + 1, sky.spawn.z);
    await sleep(80);
    a.room.send(MESSAGE.GREET, { targetSessionId: b.room.sessionId });
    await until(() => seen(b, a).emote === 'wave');
    expect(a.rejected.length).toBe(greetedBefore);

    // A 가 현관으로 가서 나간다 → 들어가기 전 위치·방향 그대로
    await sleep(HOUSE_TRANSITION_COOLDOWN_MS);
    toInteriorDoor(a);
    expect(await exit(a)).toEqual({ ok: true, space: '' });
    await until(() => seen(b, a)?.space === '');
    expect(seen(b, a).x).toBeCloseTo(beforeA.x, 3);
    expect(seen(b, a).z).toBeCloseTo(beforeA.z, 3);
    expect(seen(b, a).rotY).toBeCloseTo(beforeA.rotY, 3);

    // B 는 집 안에서 계속 걷고, 벽을 넘지 못한다
    const bx = serverPlayer(b).x;
    await walk(b, 1, 0, 10);
    expect(serverPlayer(b).space).toBe('house-sky');
    expect(serverPlayer(b).x).toBeGreaterThan(bx + 1);
    await walk(b, 1, 0, 60);
    expect(serverPlayer(b).x).toBeCloseTo(sky.bounds.maxX - PLAYER_RADIUS, 3);
    // (가구가 생겨서 오른쪽 벽을 따라서는 주방 선반에 막힌다 → 침대와 소파 사이 빈 길로 옮겨서 뒤 벽까지)
    await walk(b, -1, 0, 50);
    expect(serverPlayer(b).x - sky.origin.x).toBeGreaterThan(-2.85);
    expect(serverPlayer(b).x - sky.origin.x).toBeLessThan(-1.45);
    await walk(b, 0, -1, 80);
    expect(serverPlayer(b).z).toBeCloseTo(sky.bounds.minZ + PLAYER_RADIUS, 3);

    // A 는 마을에서 평소대로 걷는다 (마을 규칙)
    const ax = serverPlayer(a).x;
    await walk(a, 0, 1, 8);
    expect(serverPlayer(a).space).toBe('');
    expect(Math.hypot(serverPlayer(a).x - ax, serverPlayer(a).z - beforeA.z)).toBeGreaterThan(0.5);
    await a.room.leave();
    await b.room.leave();
  });

  it('복숭아색 집에도 들어가고 나올 수 있고, 다른 집에 있는 사람과는 공간이 섞이지 않는다', async () => {
    const a = await join(await newMember('복숭'));
    const b = await join(await newMember('하늘'));
    placeAtDoor(a, 'house-peach');
    placeAtDoor(b, 'house-sky');
    await sleep(100);
    expect(await enter(a, 'house-peach')).toEqual({ ok: true, space: 'house-peach' });
    expect(await enter(b, 'house-sky')).toEqual({ ok: true, space: 'house-sky' });
    await until(() => seen(a, b)?.space === 'house-sky' && seen(b, a)?.space === 'house-peach');
    // 서로 다른 집의 실내 좌표도 겹치지 않는다
    expect(Math.hypot(seen(a, a).x - seen(a, b).x, seen(a, a).z - seen(a, b).z)).toBeGreaterThan(10);
    // 다른 공간의 사람에게는 인사할 수 없다
    a.room.send(MESSAGE.GREET, { targetSessionId: b.room.sessionId });
    await until(() => a.rejected.some((r) => r.action === 'greet'));

    await sleep(HOUSE_TRANSITION_COOLDOWN_MS);
    toInteriorDoor(a);
    expect(await exit(a)).toEqual({ ok: true, space: '' });
    await a.room.leave();
    await b.room.leave();
  });

  it('서버가 거절하는 요청: 먼 곳·상점·주민의 집·없는 id·중복 입장·마을에서 나가기', async () => {
    const a = await join(await newMember('검사'));
    // 문에서 먼 곳
    placeAt(a, 0, 3);
    await sleep(80);
    expect((await enter(a, 'house-sky')).ok).toBe(false);
    // 주민의 집 문 앞 (업데이트 25-C: 상점은 포근이네 상점으로 들어간다 — shopInterior.test.ts)
    for (const id of ['villager-house']) {
      placeAtDoor(a, id);
      await sleep(80);
      expect(await enter(a, id)).toMatchObject({ ok: false, space: '' });
    }
    // 없는 id
    expect((await enter(a, 'house-zzz')).ok).toBe(false);
    // 마을에서 나가기
    expect((await exit(a)).ok).toBe(false);
    expect(serverPlayer(a).space).toBe('');
    // 들어간 뒤 다시 들어가기·다른 집으로 순간이동 요청
    placeAtDoor(a, 'house-sky');
    await sleep(80);
    expect((await enter(a, 'house-sky')).ok).toBe(true);
    await sleep(HOUSE_TRANSITION_COOLDOWN_MS);
    expect(await enter(a, 'house-peach')).toMatchObject({ ok: false, space: 'house-sky' });
    // 실내 출구에서 멀면 나갈 수 없다
    expect((await exit(a)).ok).toBe(false);
    expect(serverPlayer(a).space).toBe('house-sky');
    await a.room.leave();
  });

  it('집 안에서는 낚시·채집·텃밭·주민 대화·장식물이 서버에서 거절된다', async () => {
    const a = await join(await newMember('실내'));
    placeAtDoor(a, 'house-sky');
    await sleep(80);
    expect((await enter(a, 'house-sky')).ok).toBe(true);
    a.room.send(MESSAGE.FISH_CAST, {});
    a.room.send(MESSAGE.GATHER, { spotId: 'flower-0' });
    a.room.send(MESSAGE.GARDEN, { plotId: 'plot-0', action: 'plant' });
    a.room.send(MESSAGE.TALK, { villagerId: 'momo', hour: 12 });
    a.room.send(MESSAGE.PLACE_DECORATION, { itemId: 'flower_pot', x: serverPlayer(a).x, z: serverPlayer(a).z - 1, rotY: 0 });
    await until(() => a.rejected.length >= 4);
    await sleep(300);
    const actions = a.rejected.map((r) => r.action);
    for (const act of ['fish', 'gather', 'garden', 'decoration']) expect(actions).toContain(act);
    expect(serverPlayer(a).action).toBe('');
    await a.room.leave();
  });
});

describe('집 안 가구 (실제 서버)', () => {
  /** 공용 이동 규칙으로 같은 방향을 막힐 때까지 걸은 자리 (서버가 써야 하는 값) */
  function restingPoint(space: string, from: { x: number; z: number }, dx: number, dz: number) {
    let p = { ...from };
    for (let i = 0; i < 200; i++) p = stepMovement(p, { x: dx, z: dz }, INPUT_DT, movementOptionsFor(space));
    return p;
  }

  it('서버도 같은 가구 충돌을 쓴다: 하늘색 집 커피 테이블, 복숭아색 집 옷장에 막힌다', async () => {
    const a = await join(await newMember('가구'));
    const b = await join(await newMember('옷장'));
    placeAtDoor(a, 'house-sky');
    placeAtDoor(b, 'house-peach');
    await sleep(100);
    expect((await enter(a, 'house-sky')).ok).toBe(true);
    expect((await enter(b, 'house-peach')).ok).toBe(true);
    const sky = getHouseInterior('house-sky')!;
    const peach = getHouseInterior('house-peach')!;

    // 하늘색 집: 들어온 자리에서 안쪽(-z)으로 → 거실 커피 테이블 앞에서 멈춘다
    await walk(a, 0, -1, 80);
    const skyStop = restingPoint('house-sky', sky.spawn, 0, -1);
    expect(serverPlayer(a).x).toBeCloseTo(skyStop.x, 3);
    expect(serverPlayer(a).z).toBeCloseTo(skyStop.z, 3);
    const table = sky.furniture.find((f) => f.kind === 'coffeeTable')!;
    expect(serverPlayer(a).z - sky.origin.z).toBeCloseTo(table.z + table.depth / 2 + PLAYER_RADIUS, 3);

    // 복숭아색 집: 식탁 옆에서 오른쪽(+x)으로 → 오른쪽 벽의 옷장 앞에서 멈춘다
    const from = { x: peach.origin.x + 2, z: peach.origin.z + 0.8 };
    placeAt(b, from.x, from.z);
    await sleep(80);
    await walk(b, 1, 0, 80);
    const peachStop = restingPoint('house-peach', from, 1, 0);
    expect(serverPlayer(b).x).toBeCloseTo(peachStop.x, 3);
    expect(serverPlayer(b).z).toBeCloseTo(peachStop.z, 3);
    const wardrobe = peach.furniture.find((f) => f.kind === 'wardrobe')!;
    // 옷장(오른쪽 벽에 붙음, 90° 회전) 앞면 = x - depth/2
    expect(serverPlayer(b).x - peach.origin.x).toBeCloseTo(wardrobe.x - wardrobe.depth / 2 - PLAYER_RADIUS, 3);

    // 다른 사람이 움직여도 서로 영향이 없다 (b 가 움직이는 동안 a 는 그대로)
    const aBefore = { x: serverPlayer(a).x, z: serverPlayer(a).z };
    await walk(b, -1, 0, 10);
    expect(serverPlayer(a).x).toBeCloseTo(aBefore.x, 6);
    expect(serverPlayer(a).z).toBeCloseTo(aBefore.z, 6);
    await a.room.leave();
    await b.room.leave();
  });
});

describe('저장과 재접속', () => {
  it('집 안에서 주기 저장·완전히 나가기를 해도 DB 에는 마을 위치가 들어가고, 다시 오면 마을에서 시작', async () => {
    const m = await newMember('저장');
    const a = await join(m);
    const before = placeAtDoor(a, 'house-peach');
    await sleep(80);
    expect((await enter(a, 'house-peach')).ok).toBe(true);
    await walk(a, -1, 0, 10); // 실내에서 움직임

    // 60초 주기 저장을 바로 실행
    const room = serverRoom(a) as unknown as { positions: { flush(rows: unknown): Promise<void> }; activePositions(): unknown };
    await room.positions.flush(room.activePositions());
    let row = await savedPosition(m.userId);
    expect(row!.x).toBeCloseTo(before.x, 3);
    expect(row!.z).toBeCloseTo(before.z, 3);

    // 집 안에서 완전히 나감 → 실내 좌표가 아니라 마을 위치
    await a.room.leave();
    await sleep(400);
    row = await savedPosition(m.userId);
    expect(row!.x).toBeCloseTo(before.x, 3);
    expect(row!.z).toBeCloseTo(before.z, 3);

    // 새로 접속: 마을(공간 '')의 저장 위치에서 시작
    const again = await join(m);
    const me = seen(again, again);
    expect(me.space).toBe('');
    expect(me.x).toBeCloseTo(before.x, 2);
    expect(me.z).toBeCloseTo(before.z, 2);
    await again.room.leave();
  });

  it('잠깐 끊겼다 다시 붙으면 집 안 공간·위치가 그대로', async () => {
    const a = await join(await newMember('끊김'));
    placeAtDoor(a, 'house-sky');
    await sleep(80);
    expect((await enter(a, 'house-sky')).ok).toBe(true);
    await sleep(100);
    const before = { ...seen(a, a) };
    const { sessionId, reconnectionToken } = a.room;
    a.room.reconnection.enabled = false;
    a.room.connection.close();
    await sleep(300);
    const back = (await colyseus.sdk.reconnect(reconnectionToken)) as ClientRoom<any, any>;
    await until(() => back.state?.players?.get(sessionId)?.connected === true);
    const after = back.state.players.get(sessionId);
    expect(after.space).toBe('house-sky');
    expect(after.x).toBeCloseTo(before.x, 3);
    expect(after.z).toBeCloseTo(before.z, 3);
    await back.leave();
  });

  it('다른 창에서 같은 캐릭터로 들어오면(넘겨받기) 집 안 상태를 이어받고, 나갈 때 원래 마을 위치로', async () => {
    const m = await newMember('넘김');
    const a = await join(m);
    const before = placeAtDoor(a, 'house-sky');
    await sleep(80);
    expect((await enter(a, 'house-sky')).ok).toBe(true);
    await sleep(100);
    const second = await join(m);
    const me = seen(second, second);
    expect(me.space).toBe('house-sky');
    expect(me.x).toBeCloseTo(getHouseInterior('house-sky')!.spawn.x, 3);
    await sleep(HOUSE_TRANSITION_COOLDOWN_MS);
    toInteriorDoor(second);
    expect((await exit(second)).ok).toBe(true);
    await until(() => seen(second, second).space === '');
    expect(seen(second, second).x).toBeCloseTo(before.x, 3);
    expect(seen(second, second).z).toBeCloseTo(before.z, 3);
    await second.room.leave();
  });

  it('DB 에 마을 밖 좌표가 있어도 그 좌표로 시작하지 않는다 (입장 지점에서 시작)', async () => {
    const m = await newMember('밖좌표');
    await pg.query(
      `insert into public.player_positions (user_id, village_id, x, z, rot_y, updated_at) values ($1, $2, 35, 35, 0, now())
       on conflict (user_id, village_id) do update set x = 35, z = 35`,
      [m.userId, villageId],
    );
    const a = await join(m);
    const me = seen(a, a);
    expect(me.space).toBe('');
    expect(Math.hypot(me.x, me.z)).toBeLessThan(6); // 광장 입장 지점
    await a.room.leave();
  });
});

describe('가구에 앉기·눕기 (실제 서버, 업데이트 4단계)', () => {
  /** 집에 들여보내고, 그 가구 자리에서 일어났을 때 서는 곳(가구 바로 옆)에 세운다 */
  async function intoHouseNear(j: Joined, houseId: string, furnitureId: string, index = 0) {
    placeAtDoor(j, houseId);
    await sleep(60);
    expect((await enter(j, houseId)).ok).toBe(true);
    const s = findFurnitureSpot(houseId, furnitureId, index)!;
    placeAt(j, s.stand.x, s.stand.z, 0);
    await sleep(60);
  }
  const use = (j: Joined, furnitureId: string, spot = 0) => j.room.send(MESSAGE.USE_FURNITURE, { furnitureId, spot });
  const leave = (j: Joined) => j.room.send(MESSAGE.LEAVE_FURNITURE, {});
  const lastFurnitureReject = (j: Joined) => [...j.rejected].reverse().find((r) => r.action === 'furniture')?.reason;

  it('침대에 누우면 같은 집 친구에게 보이고, 다른 공간(마을)에는 보이지 않는다. 앉은 동안 이동·점프·나가기가 막힌다', async () => {
    const a = await join(await newMember('누움'));
    const b = await join(await newMember('구경'));
    const c = await join(await newMember('마을'));
    await until(() => seen(b, a) !== undefined && seen(c, a) !== undefined);
    await intoHouseNear(a, 'house-sky', 'house-sky:bed');
    await intoHouseNear(b, 'house-sky', 'house-sky:sofa', 0);

    use(a, 'house-sky:bed');
    const spot = findFurnitureSpot('house-sky', 'house-sky:bed', 0)!;
    await until(() => seen(b, a)?.furnitureAction === 'lie');
    expect(seen(b, a)).toMatchObject({ furnitureId: 'house-sky:bed', furnitureSpot: 0, action: '' });
    expect(seen(b, a).x).toBeCloseTo(spot.x, 3);
    expect(seen(b, a).z).toBeCloseTo(spot.z, 3);
    // 마을에 있는 친구에게는 다른 공간이라 그려지지 않는다 (상태는 받아도 space 가 다름)
    expect(seen(c, a).space).toBe('house-sky');
    expect(seen(c, c).space).toBe('');

    // 이동 입력은 무시된다
    await walk(a, 1, 0, 15);
    expect(serverPlayer(a).x).toBeCloseTo(spot.x, 3);
    expect(serverPlayer(a).z).toBeCloseTo(spot.z, 3);
    // 점프·나가기·다른 가구도 거절
    const jumpBefore = serverPlayer(a).jumpSeq;
    a.room.send(MESSAGE.JUMP, {});
    await sleep(150);
    expect(serverPlayer(a).jumpSeq).toBe(jumpBefore);
    await sleep(HOUSE_TRANSITION_COOLDOWN_MS);
    const exitResult = await exit(a);
    expect(exitResult).toMatchObject({ ok: false, reason: '먼저 일어나 주세요.' });
    use(a, 'house-sky:sofa', 1);
    await until(() => lastFurnitureReject(a) === '이미 앉아 있어요. 먼저 일어나 주세요.');

    // 일어나기 → 가구 바깥 자리, 다시 걸을 수 있다
    leave(a);
    await until(() => seen(b, a)?.furnitureAction === '');
    expect(serverPlayer(a).x).toBeCloseTo(spot.stand.x, 3);
    expect(serverPlayer(a).z).toBeCloseTo(spot.stand.z, 3);
    const x0 = serverPlayer(a).x;
    await walk(a, 1, 0, 10);
    expect(serverPlayer(a).x).toBeGreaterThan(x0 + 0.3);
    const jb = serverPlayer(a).jumpSeq;
    a.room.send(MESSAGE.JUMP, {});
    await until(() => serverPlayer(a).jumpSeq === jb + 1);
    await Promise.all([a.room.leave(), b.room.leave(), c.room.leave()]);
  });

  it('소파 두 자리에 둘이 앉고, 한 명이 일어나도 다른 한 명은 그대로 앉아 있다', async () => {
    const a = await join(await newMember('소파일'));
    const b = await join(await newMember('소파이'));
    await intoHouseNear(a, 'house-peach', 'house-peach:sofa', 0);
    await intoHouseNear(b, 'house-peach', 'house-peach:sofa', 1);
    use(a, 'house-peach:sofa', 0);
    use(b, 'house-peach:sofa', 1);
    await until(() => seen(a, b)?.furnitureAction === 'sit' && seen(b, a)?.furnitureAction === 'sit');
    await sleep(FURNITURE_TOGGLE_COOLDOWN_MS);
    leave(a);
    await until(() => seen(b, a)?.furnitureAction === '');
    await sleep(200);
    expect(seen(a, b)).toMatchObject({ furnitureAction: 'sit', furnitureId: 'house-peach:sofa', furnitureSpot: 1 });
    await Promise.all([a.room.leave(), b.room.leave()]);
  });

  it('같은 자리를 동시에 요청하면 한 명만 앉고, 다른 한 명은 "이미 사용 중이에요"', async () => {
    const a = await join(await newMember('경쟁일'));
    const b = await join(await newMember('경쟁이'));
    await intoHouseNear(a, 'house-sky', 'house-sky:chair');
    await intoHouseNear(b, 'house-sky', 'house-sky:chair');
    use(a, 'house-sky:chair');
    use(b, 'house-sky:chair');
    await until(() => [seen(a, a), seen(a, b)].some((p) => p?.furnitureAction === 'sit'));
    await until(() => lastFurnitureReject(a) !== undefined || lastFurnitureReject(b) !== undefined);
    await sleep(150);
    const sitting = [seen(a, a), seen(a, b)].filter((p) => p.furnitureAction === 'sit');
    expect(sitting.length).toBe(1);
    expect([lastFurnitureReject(a), lastFurnitureReject(b)].filter(Boolean)).toEqual(['이미 사용 중이에요.']);
    await Promise.all([a.room.leave(), b.room.leave()]);
  });

  it('클라가 좌표를 꾸며도 소용없다: 먼 곳·마을·다른 집 가구·책상은 거절', async () => {
    const a = await join(await newMember('꾀돌이'));
    // 마을에서
    use(a, 'house-sky:bed');
    await until(() => lastFurnitureReject(a) === '여기에는 앉을 수 없어요.');
    await intoHouseNear(a, 'house-sky', 'house-sky:bed');
    use(a, 'house-peach:bed');
    await until(() => lastFurnitureReject(a) === '이 집에 없는 가구예요.');
    use(a, 'house-sky:desk');
    await until(() => lastFurnitureReject(a) === '여기에는 앉거나 누울 수 없어요.');
    const sky = getHouseInterior('house-sky')!;
    placeAt(a, sky.spawn.x, sky.spawn.z);
    await sleep(60);
    use(a, 'house-sky:bed');
    await until(() => lastFurnitureReject(a) === '조금 더 가까이 가 주세요.');
    // 잘못된 형식은 서버가 무시 (자리 번호 범위 밖)
    a.room.send(MESSAGE.USE_FURNITURE, { furnitureId: 'house-sky:bed', spot: 99 });
    await sleep(150);
    expect(serverPlayer(a).furnitureAction).toBe('');
    await a.room.leave();
  });

  it('마을 광장 벤치: 앞에서 앉으면 서버가 정한 자리에 앉고, 다른 사람에게도 보이고, 앉은 채로는 채집·집 들어가기가 안 된다', async () => {
    const a = await join(await newMember('벤치손님'));
    const b = await join(await newMember('구경친구'));
    const spot = findFurnitureSpot('', 'plaza-bench-1', 0)!;
    placeAt(a, spot.stand.x, spot.stand.z);
    use(a, 'plaza-bench-1', 0);
    await until(() => serverPlayer(a).furnitureAction === 'sit');
    expect(serverPlayer(a)).toMatchObject({ x: spot.x, z: spot.z, furnitureId: 'plaza-bench-1', furnitureSpot: 0, space: '' });
    await until(() => seen(b, a)?.furnitureAction === 'sit');
    // 같은 자리에 b 는 못 앉는다
    placeAt(b, spot.stand.x, spot.stand.z);
    use(b, 'plaza-bench-1', 0);
    await until(() => lastFurnitureReject(b) === '이미 사용 중이에요.');
    // 앉은 채로 채집은 거절
    const before = a.rejected.length;
    a.room.send(MESSAGE.GATHER, { spotId: 'wildflower-0' });
    await until(() => a.rejected.length > before);
    expect(a.rejected[a.rejected.length - 1].reason).toContain('먼저 일어나');
    await new Promise((r) => setTimeout(r, FURNITURE_TOGGLE_COOLDOWN_MS + 50));
    leave(a);
    await until(() => serverPlayer(a).furnitureAction === '');
    expect(serverPlayer(a).x).toBeCloseTo(spot.stand.x, 5);
    expect(serverPlayer(a).z).toBeCloseTo(spot.stand.z, 5);
    await a.room.leave();
    await b.room.leave();
  });

  it('앉은 채 완전히 나가면 자리가 비어 다른 사람이 앉을 수 있다', async () => {
    const a = await join(await newMember('떠남'));
    const b = await join(await newMember('남음'));
    await intoHouseNear(a, 'house-sky', 'house-sky:bed');
    await intoHouseNear(b, 'house-sky', 'house-sky:bed');
    use(a, 'house-sky:bed');
    await until(() => seen(b, a)?.furnitureAction === 'lie');
    await a.room.leave();
    await until(() => seen(b, a) === undefined, 6000);
    use(b, 'house-sky:bed');
    await until(() => seen(b, b).furnitureAction === 'lie');
    await b.room.leave();
  });

  it('앉아 있다가 다른 창에서 넘겨받으면 일어난 자리에 서서 시작하고 자리는 비워진다', async () => {
    const m = await newMember('넘겨앉기');
    const a = await join(m);
    await intoHouseNear(a, 'house-sky', 'house-sky:sofa', 1);
    use(a, 'house-sky:sofa', 1);
    await until(() => seen(a, a).furnitureAction === 'sit');
    const second = await join(m);
    const me = seen(second, second);
    const spot = findFurnitureSpot('house-sky', 'house-sky:sofa', 1)!;
    expect(me.furnitureAction).toBe('');
    expect(me.x).toBeCloseTo(spot.stand.x, 3);
    expect(me.z).toBeCloseTo(spot.stand.z, 3);
    await sleep(FURNITURE_TOGGLE_COOLDOWN_MS);
    use(second, 'house-sky:sofa', 1);
    await until(() => seen(second, second).furnitureAction === 'sit');
    await second.room.leave();
  });
});
