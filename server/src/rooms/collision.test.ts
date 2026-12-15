/**
 * 업데이트 9 작업 2: 주민·장식물에 부딪히기 통합 테스트.
 * 실제 서버 + 실제 WebSocket 클라이언트 + 실제 마이그레이션(PGlite).
 * (서버 쪽 위치를 직접 옮기고 주민을 세워 두는 것은 "그 자리까지 걸어간 상태"를 빨리 만들기 위해서다)
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { boot, type ColyseusTestServer } from '@colyseus/testing';
import type { Room as ClientRoom } from '@colyseus/sdk';
import type { PGlite } from '@electric-sql/pglite';
import {
  DECORATION_PATH_REASON,
  EVENT,
  MESSAGE,
  PLAYER_RADIUS,
  ROOM_NAME,
  VILLAGER_COLLIDER_RADIUS,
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
  const u = await auth.createUser(`bump${++userCount}@test.local`, 'password-1234', name);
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

function placeAt(j: Joined, x: number, z: number, rotY = 0) {
  const p = serverPlayer(j);
  p.x = x;
  p.z = z;
  p.rotY = rotY;
}

interface BrainLike {
  mode: string;
  until: number;
  target: unknown;
  talkUntil: number;
}
/** 주민을 모두 그 자리에 세워 둔다 (산책하지 않음). 주민 하나는 원하는 자리로 옮긴다 */
function freezeVillagers(j: Joined, move?: { id: string; x: number; z: number }) {
  const sys = (serverRoom(j) as unknown as { villagers: { brains: Map<string, BrainLike> } }).villagers;
  for (const b of sys.brains.values()) {
    b.mode = 'idle';
    b.until = Number.POSITIVE_INFINITY;
    b.target = null;
    b.talkUntil = 0;
  }
  if (move) {
    const v = serverRoom(j).state.villagers.get(move.id)!;
    v.x = move.x;
    v.z = move.z;
    v.moving = false;
  }
}

let seq = 1000;
async function walk(j: Joined, dx: number, dz: number, count: number) {
  for (let i = 0; i < count; i++) {
    j.room.send(MESSAGE.INPUT, { seq: ++seq, dx, dz });
    await sleep(34);
  }
  await sleep(250);
}

/** 길·건물에서 떨어진 빈 풀밭 */
const MEADOW = { x: 3, z: 9 };

beforeAll(async () => {
  const local = await openLocalDatabase();
  pg = local.pg;
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  const services = withDb(createTokenVerifier({ issuer: auth.issuer, keys: auth.keys }), local.db, 'local', auth);
  colyseus = await boot(createGameServer(loadEnv({ NODE_ENV: 'test', LOCAL_SUPABASE: 'true', INVITE_RATE_LIMIT_PER_MINUTE: '1000' }), services));
  const o = await auth.createUser('bumpowner@test.local', 'password-1234', '촌장');
  villageId = (await api('POST', '/villages', o.accessToken, { name: '부딪히는 마을' })).body.villageId;
});
afterAll(async () => {
  await colyseus.shutdown();
});

describe('주민에게 부딪히기 (업데이트 9)', () => {
  it('플레이어는 주민을 통과하지 못하고 앞에서 멈춘다', async () => {
    const a = await join(await newMember('가람'));
    freezeVillagers(a, { id: 'momo', x: MEADOW.x, z: MEADOW.z + 2 });
    placeAt(a, MEADOW.x, MEADOW.z);
    await walk(a, 0, 1, 40);
    const p = serverPlayer(a);
    expect(p.z).toBeLessThan(MEADOW.z + 2);
    expect(Math.hypot(p.x - MEADOW.x, p.z - (MEADOW.z + 2))).toBeGreaterThanOrEqual(PLAYER_RADIUS + VILLAGER_COLLIDER_RADIUS - 0.01);
    await a.room.leave();
  });

  it('주민은 사람을 밀지 않는다: 걷는 길에 사람이 서 있으면 멈춘다', async () => {
    const a = await join(await newMember('나래'));
    freezeVillagers(a, { id: 'momo', x: MEADOW.x, z: MEADOW.z - 1.5 });
    placeAt(a, MEADOW.x, MEADOW.z);
    // 모모를 사람 쪽(사람 너머)으로 걷게 한다
    const sys = (serverRoom(a) as unknown as { villagers: { brains: Map<string, BrainLike> } }).villagers;
    const brain = sys.brains.get('momo')!;
    brain.mode = 'walk';
    brain.target = { x: MEADOW.x, z: MEADOW.z + 2 };
    await sleep(1500);
    const v = serverRoom(a).state.villagers.get('momo')!;
    const p = serverPlayer(a);
    // 사람은 제자리, 주민은 사람 앞에서 멈춤
    expect(Math.hypot(p.x - MEADOW.x, p.z - MEADOW.z)).toBeLessThan(0.05);
    expect(v.z).toBeLessThan(MEADOW.z);
    expect(Math.hypot(v.x - p.x, v.z - p.z)).toBeGreaterThan(PLAYER_RADIUS + VILLAGER_COLLIDER_RADIUS);
    await a.room.leave();
  });

  it('다른 플레이어는 지금처럼 통과한다', async () => {
    const a = await join(await newMember('다온'));
    const b = await join(await newMember('라온'));
    freezeVillagers(a);
    placeAt(a, MEADOW.x, MEADOW.z);
    placeAt(b, MEADOW.x, MEADOW.z + 1.5);
    await walk(a, 0, 1, 30);
    expect(serverPlayer(a).z).toBeGreaterThan(MEADOW.z + 2.5);
    await a.room.leave();
    await b.room.leave();
  });
});

describe('장식물에 부딪히기 (업데이트 9)', () => {
  it('놓은 장식물은 통과하지 못하고, 치우면 다시 지나갈 수 있다', async () => {
    const m = await newMember('마루');
    const a = await join(m);
    freezeVillagers(a);
    placeAt(a, MEADOW.x, MEADOW.z);
    const before = serverRoom(a).state.decorations.size;
    a.room.send(MESSAGE.PLACE_DECORATION, { itemId: 'flower_pot', x: MEADOW.x, z: MEADOW.z + 1.5, rotY: 0 });
    await until(() => serverRoom(a).state.decorations.size === before + 1);
    const deco = [...serverRoom(a).state.decorations.values()].find((d) => d.placedBy === m.userId)!;

    await walk(a, 0, 1, 30);
    expect(serverPlayer(a).z).toBeLessThan(deco.z);
    expect(Math.hypot(serverPlayer(a).x - deco.x, serverPlayer(a).z - deco.z)).toBeGreaterThanOrEqual(PLAYER_RADIUS + 0.35 - 0.01);

    a.room.send(MESSAGE.REMOVE_DECORATION, { id: deco.id });
    await until(() => !serverRoom(a).state.decorations.has(deco.id));
    placeAt(a, MEADOW.x, MEADOW.z);
    await walk(a, 0, 1, 30);
    expect(serverPlayer(a).z).toBeGreaterThan(MEADOW.z + 2.5);
    await a.room.leave();
  });

  it('길 한가운데·사람이 서 있는 자리에는 놓을 수 없다', async () => {
    const a = await join(await newMember('바다'));
    const b = await join(await newMember('사랑'));
    freezeVillagers(a);
    placeAt(a, 0, -9);
    a.room.send(MESSAGE.PLACE_DECORATION, { itemId: 'flower_pot', x: 0, z: -10.5, rotY: 0 });
    await until(() => a.rejected.length > 0);
    expect(a.rejected.at(-1)!.reason).toBe(DECORATION_PATH_REASON);

    placeAt(a, MEADOW.x, MEADOW.z);
    placeAt(b, MEADOW.x, MEADOW.z + 1.6);
    const n = a.rejected.length;
    a.room.send(MESSAGE.PLACE_DECORATION, { itemId: 'flower_pot', x: MEADOW.x, z: MEADOW.z + 1.5, rotY: 0 });
    await until(() => a.rejected.length > n);
    expect(a.rejected.at(-1)!.reason).toContain('서 있는');
    await a.room.leave();
    await b.room.leave();
  });

  it('예전에 길 위에 놓인 장식물은 방을 열 때 충돌을 끈다 (통과 가능)', async () => {
    // 장식물이 없는 새 마을에서 (방이 아직 열리지 않은 상태)
    const o2 = await auth.createUser('bumpowner2@test.local', 'password-1234', '촌장둘');
    villageId = (await pg.query<{ id: string }>(`insert into public.villages (name, owner_id) values ('옛 마을', $1) returning id`, [o2.userId])).rows[0].id;
    await pg.query(`insert into public.village_members (village_id, user_id, role) values ($1, $2, 'owner')`, [villageId, o2.userId]);
    const m = await newMember('아라');
    // 업데이트 9 전 규칙으로 길 위에 놓인 것처럼 DB 에 직접 넣는다
    await pg.query(
      `insert into public.placed_decorations (village_id, item_id, x, z, rot_y, placed_by) values ($1, 'wood_crate', 0, -10.5, 0, $2)`,
      [villageId, m.userId],
    );
    const a = await join(m);
    freezeVillagers(a);
    expect([...serverRoom(a).state.decorations.values()].some((d) => d.itemId === 'wood_crate' && d.z === -10.5)).toBe(true);
    placeAt(a, 0, -9);
    await walk(a, 0, -1, 30);
    expect(serverPlayer(a).z).toBeLessThan(-11.5);
    await a.room.leave();
  });
});
