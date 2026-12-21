/**
 * 업데이트 24-B: 깊은 광산 드나들기·광석 캐기 통합 테스트 (실제 서버 + 실제 WebSocket 클라이언트).
 * mine.test.ts 와 같은 방식 — 서버 쪽 위치를 직접 옮기는 것은 "포탈 앞까지 걸어간 상태"를 빨리 만들기 위해서다.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { boot, type ColyseusTestServer } from '@colyseus/testing';
import type { Room as ClientRoom } from '@colyseus/sdk';
import type { PGlite } from '@electric-sql/pglite';
import {
  EVENT,
  HOUSE_TRANSITION_COOLDOWN_MS,
  MESSAGE,
  MINE,
  MINE2,
  MINE2_SPACE,
  MINE_ENTRANCE,
  MINE_SPACE,
  ROOM_NAME,
  getGatherSpot,
  isInsideDeepMine,
  mineDoorstep,
  minePortalPoint,
  minePortalReturnPose,
  type ActivityResultEvent,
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
  const u = await auth.createUser(`deepmine${++userCount}@test.local`, 'password-1234', name);
  await pg.query('insert into public.village_members (village_id, user_id) values ($1, $2)', [villageId, u.userId]);
  expect((await api('PUT', '/me/character', u.accessToken, { name, species: 'rabbit', colorId: 'snow' })).status).toBe(200);
  return { userId: u.userId, token: u.accessToken };
}

interface Joined {
  room: ClientRoom<any, any>;
  rejected: RejectedEvent[];
  results: SpaceResultEvent[];
  activity: ActivityResultEvent[];
}

async function join(m: Member): Promise<Joined> {
  colyseus.sdk.auth.token = m.token;
  const room = (await colyseus.sdk.joinOrCreate(ROOM_NAME, { villageId })) as ClientRoom<any, any>;
  const j: Joined = { room, rejected: [], results: [], activity: [] };
  let gotData = false;
  room.onMessage(EVENT.PLAYER_DATA, (_: PlayerDataEvent) => (gotData = true));
  room.onMessage(EVENT.REJECTED, (e: RejectedEvent) => j.rejected.push(e));
  room.onMessage(EVENT.SPACE_RESULT, (e: SpaceResultEvent) => j.results.push(e));
  room.onMessage(EVENT.ACTIVITY_RESULT, (e: ActivityResultEvent) => j.activity.push(e));
  for (const t of [EVENT.VILLAGE_INFO, EVENT.SOCIAL_HISTORY, EVENT.SOCIAL, EVENT.GATHER_STATE, EVENT.SAVE_STATUS, EVENT.QUEST_STATE]) room.onMessage(t, () => undefined);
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
  const o = await auth.createUser('deepmineowner@test.local', 'password-1234', '깊은광산촌장');
  villageId = (await api('POST', '/villages', o.accessToken, { name: '깊은 광산 마을' })).body.villageId;
});
afterAll(async () => {
  await colyseus.shutdown();
});


async function send(j: Joined, type: string, body: object = {}): Promise<SpaceResultEvent> {
  const n = j.results.length;
  j.room.send(type, body);
  await until(() => j.results.length > n);
  return j.results[j.results.length - 1];
}
const afterCooldown = () => sleep(HOUSE_TRANSITION_COOLDOWN_MS + 50);
const enterDeep = (j: Joined) => send(j, MESSAGE.ENTER_DEEP_MINE);
const exitDeep = (j: Joined) => send(j, MESSAGE.EXIT_DEEP_MINE);

/** 마을 → 광산 1층 (입구 앞에서) */
async function intoMine(j: Joined) {
  const s = mineDoorstep(0.5);
  placeAt(j, s.x, s.z, MINE_ENTRANCE.rotY + Math.PI);
  await sleep(80);
  expect((await send(j, MESSAGE.ENTER_MINE)).ok).toBe(true);
  return s;
}
/** 광산 1층 → 깊은 광산 (포탈 앞에서) */
async function intoDeep(j: Joined) {
  await intoMine(j);
  await afterCooldown();
  const p = minePortalPoint();
  placeAt(j, p.x, p.z);
  await sleep(80);
  expect(await enterDeep(j)).toEqual({ ok: true, space: MINE2_SPACE });
}

describe('깊은 광산 드나들기 (실제 서버, 업데이트 24-B)', () => {
  it('1층 포탈 ↔ 깊은 광산 출구 왕복. 거리 밖이면 거절, 마을·1층 사람에게는 깊은 광산 공간으로 보인다', async () => {
    const a = await join(await newMember('깊이광부'));
    const b = await join(await newMember('마을구경'));
    const before = await intoMine(a);
    // 1층 입구 쪽(포탈에서 멀리)에서는 거절
    await afterCooldown();
    const far = await enterDeep(a);
    expect(far.ok).toBe(false);
    expect(far.reason).toContain('포탈');
    expect(serverPlayer(a).space).toBe(MINE_SPACE);

    const p = minePortalPoint();
    placeAt(a, p.x, p.z);
    await sleep(80);
    expect(await enterDeep(a)).toEqual({ ok: true, space: MINE2_SPACE });
    const pa = serverPlayer(a);
    expect(isInsideDeepMine(pa.x, pa.z)).toBe(true);
    await until(() => seen(b, a)?.space === MINE2_SPACE);

    // 출구 포탈에서 멀면 못 나간다
    await afterCooldown();
    placeAt(a, MINE2.origin.x, MINE2.origin.z - 6);
    const farExit = await exitDeep(a);
    expect(farExit.ok).toBe(false);
    expect(farExit.reason).toContain('출구');

    placeAt(a, MINE2.exit.x, MINE2.exit.z - 0.6);
    await sleep(80);
    expect(await exitDeep(a)).toEqual({ ok: true, space: MINE_SPACE });
    const back = minePortalReturnPose();
    expect(serverPlayer(a)).toMatchObject({ space: MINE_SPACE });
    expect(serverPlayer(a).x).toBeCloseTo(back.x, 3);
    expect(serverPlayer(a).z).toBeCloseTo(back.z, 3);

    // 1층 출구로 나가면 처음 마을 자리
    await afterCooldown();
    placeAt(a, MINE.exit.x, MINE.exit.z - 0.6);
    await sleep(80);
    expect(await send(a, MESSAGE.EXIT_MINE)).toEqual({ ok: true, space: '' });
    expect(serverPlayer(a).x).toBeCloseTo(before.x, 3);
    expect(serverPlayer(a).z).toBeCloseTo(before.z, 3);
    await a.room.leave();
    await b.room.leave();
  });

  it('마을에서는 깊은 광산에 들어갈 수 없고, 깊은 광산에서 접속을 끊어도 저장 위치는 마을 좌표다', async () => {
    const m = await newMember('저장광부');
    const a = await join(m);
    const p = minePortalPoint();
    placeAt(a, 0, 0);
    await sleep(80);
    expect((await enterDeep(a)).ok).toBe(false);
    expect(serverPlayer(a).space).toBe('');
    const before = await intoMine(a);
    await afterCooldown();
    placeAt(a, p.x, p.z);
    await sleep(80);
    expect((await enterDeep(a)).ok).toBe(true);
    const room = serverRoom(a) as unknown as { positions: { flush(rows: unknown): Promise<void> }; activePositions(): unknown };
    await room.positions.flush(room.activePositions());
    let row = await savedPosition(m.userId);
    expect(row!.x).toBeCloseTo(before.x, 3);
    expect(row!.z).toBeCloseTo(before.z, 3);
    await a.room.leave();
    await sleep(400);
    row = await savedPosition(m.userId);
    expect(row!.x).toBeCloseTo(before.x, 3);
    expect(row!.z).toBeCloseTo(before.z, 3);
  });
});

describe('깊은 광산 광석 캐기 (실제 서버, 업데이트 24-B)', () => {
  const MINE_MS = 600;
  let savedTiming: typeof VillageRoom.timing;
  beforeAll(() => {
    savedTiming = VillageRoom.timing;
    VillageRoom.timing = { ...VillageRoom.timing, mineActionMs: MINE_MS, gatherRespawnMs: () => 60_000 };
  });
  afterAll(() => {
    VillageRoom.timing = savedTiming;
  });

  const depleted = (j: Joined) => [...(j.room.state.gatherDepleted?.keys?.() ?? [])] as string[];
  async function itemQty(userId: string, itemId: string): Promise<number> {
    const r = await pg.query<{ quantity: number }>('select quantity from public.inventory_items where user_id = $1 and item_id = $2', [userId, itemId]);
    return r.rows[0]?.quantity ?? 0;
  }
  /** 바위 옆 (동굴 가운데 쪽으로 1.1) 에 세운다 */
  function besideRock(j: Joined, spotId: string) {
    const s = getGatherSpot(spotId)!;
    const dir = s.x < MINE2.origin.x ? 1 : -1;
    placeAt(j, s.x + dir * 1.1, s.z, 0);
  }

  it('다이아 바위를 캐면 다이아 1개, 다시 생기기 전에는 못 캔다', async () => {
    const m = await newMember('다이아광부');
    const a = await join(m);
    await intoDeep(a);
    const id = 'ore2-9'; // 다이아바위
    expect(getGatherSpot(id)!.kind).toBe('diamondRock');
    besideRock(a, id);
    await sleep(80);
    a.room.send(MESSAGE.GATHER, { spotId: id });
    await until(() => a.activity.length > 0);
    expect(a.activity[0]).toMatchObject({ kind: 'gather', ok: true });
    expect(a.activity[0].reward!.items).toContainEqual({ itemId: 'diamond', quantity: 1 });
    expect(await itemQty(m.userId, 'diamond')).toBe(1);
    await until(() => depleted(a).includes(id));
    a.room.send(MESSAGE.GATHER, { spotId: id });
    await until(() => a.activity.length > 1);
    expect(a.activity[1].ok).toBe(false);
    expect(await itemQty(m.userId, 'diamond')).toBe(1);
    await a.room.leave();
  });

  it('1층이나 마을에서 깊은 광산 바위 id 로 요청하면 거절된다', async () => {
    const m = await newMember('밖깊이광부');
    const a = await join(m);
    const s = getGatherSpot('ore2-7')!;
    placeAt(a, s.x, s.z);
    await sleep(80);
    a.room.send(MESSAGE.GATHER, { spotId: 'ore2-7' });
    await until(() => a.rejected.length > 0);
    expect(a.rejected[0]).toMatchObject({ action: 'gather', reason: '깊은 광산 안에서만 캘 수 있어요.' });
    await intoMine(a);
    placeAt(a, s.x, s.z);
    await sleep(80);
    a.room.send(MESSAGE.GATHER, { spotId: 'ore2-7' });
    await until(() => a.rejected.length > 1);
    expect(a.rejected[1].reason).toBe('깊은 광산 안에서만 캘 수 있어요.');
    expect(await itemQty(m.userId, 'diamond')).toBe(0);
    await a.room.leave();
  });
});
