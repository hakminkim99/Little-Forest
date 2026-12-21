/**
 * 업데이트 3-A: 광산 들어가기·나가기 통합 테스트 (실제 서버 + 실제 WebSocket 클라이언트).
 * (테스트에서 서버 쪽 위치를 직접 옮기는 것은 "입구 앞까지 걸어간 상태"를 빨리 만들기 위해서다)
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
  MINE_ENTRANCE,
  MINE_SPACE,
  ROOM_NAME,
  doorstep,
  getBuilding,
  isInsideMine,
  mineDoorstep,
  getGatherSpot,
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
  const u = await auth.createUser(`mine${++userCount}@test.local`, 'password-1234', name);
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
  const o = await auth.createUser('mineowner@test.local', 'password-1234', '광산촌장');
  villageId = (await api('POST', '/villages', o.accessToken, { name: '광산 마을' })).body.villageId;
});
afterAll(async () => {
  await colyseus.shutdown();
});


function placeAtMine(j: Joined, offsetX = 0) {
  const s = mineDoorstep(0.5);
  placeAt(j, s.x + offsetX, s.z, MINE_ENTRANCE.rotY + Math.PI);
  return { x: s.x + offsetX, z: s.z, rotY: MINE_ENTRANCE.rotY + Math.PI };
}

async function send(j: Joined, type: string, body: object = {}): Promise<SpaceResultEvent> {
  const n = j.results.length;
  j.room.send(type, body);
  await until(() => j.results.length > n);
  return j.results[j.results.length - 1];
}
const enterMine = (j: Joined) => send(j, MESSAGE.ENTER_MINE);
const exitMine = (j: Joined) => send(j, MESSAGE.EXIT_MINE);
const toMineExit = (j: Joined) => placeAt(j, MINE.exit.x, MINE.exit.z - 0.6, 0);
const afterCooldown = () => sleep(HOUSE_TRANSITION_COOLDOWN_MS + 50);

describe('광산 들어가기·나가기 (실제 서버, 업데이트 3-A)', () => {
  it('입구 앞에서 들어가면 동굴 안으로, 출구 앞에서 나오면 원래 마을 자리로. 마을 친구에게는 보이지 않는다', async () => {
    const a = await join(await newMember('광부'));
    const b = await join(await newMember('구경'));
    const before = placeAtMine(a);
    await sleep(80);
    expect(await enterMine(a)).toEqual({ ok: true, space: MINE_SPACE });
    const p = serverPlayer(a);
    expect(p.space).toBe(MINE_SPACE);
    expect(isInsideMine(p.x, p.z)).toBe(true);
    // 마을에 있는 b 의 화면에서는 a 가 광산 공간 → 클라가 마을에 그리지 않는다
    await until(() => seen(b, a)?.space === MINE_SPACE);

    // 출구에서 멀면 나갈 수 없다
    await afterCooldown();
    placeAt(a, MINE.origin.x, MINE.origin.z - 8);
    const far = await exitMine(a);
    expect(far.ok).toBe(false);
    expect(far.reason).toContain('출구');

    toMineExit(a);
    await sleep(80);
    expect(await exitMine(a)).toEqual({ ok: true, space: '' });
    expect(serverPlayer(a).x).toBeCloseTo(before.x, 3);
    expect(serverPlayer(a).z).toBeCloseTo(before.z, 3);
    await until(() => seen(b, a)?.space === '');
    await a.room.leave();
    await b.room.leave();
  });

  it('두 사람이 들어가면 겹치지 않는 자리에 서고 서로 같은 공간이다', async () => {
    const a = await join(await newMember('하나'));
    const b = await join(await newMember('둘'));
    placeAtMine(a);
    placeAtMine(b, 0.4);
    await sleep(80);
    expect((await enterMine(a)).ok).toBe(true);
    expect((await enterMine(b)).ok).toBe(true);
    const pa = serverPlayer(a);
    const pb = serverPlayer(b);
    expect(pb.space).toBe(MINE_SPACE);
    expect(Math.hypot(pa.x - pb.x, pa.z - pb.z)).toBeGreaterThan(0.8);
    await until(() => seen(a, b)?.space === MINE_SPACE && seen(b, a)?.space === MINE_SPACE);
    await a.room.leave();
    await b.room.leave();
  });

  it('서버가 거절하는 요청: 먼 곳·마을에서 나가기·중복 입장·집 안에서 들어가기·바로 다시 드나들기', async () => {
    const a = await join(await newMember('거절'));
    placeAt(a, 0, 0);
    await sleep(80);
    const far = await enterMine(a);
    expect(far.ok).toBe(false);
    expect(far.reason).toContain('입구');
    expect((await exitMine(a)).ok).toBe(false);

    // 입구 뒤쪽(언덕 뒤)에서는 들어갈 수 없다
    const back = { x: MINE_ENTRANCE.x - Math.sin(MINE_ENTRANCE.rotY) * 1.8, z: MINE_ENTRANCE.z - Math.cos(MINE_ENTRANCE.rotY) * 1.8 };
    placeAt(a, back.x, back.z);
    await sleep(80);
    expect((await enterMine(a)).ok).toBe(false);

    placeAtMine(a);
    await sleep(80);
    expect((await enterMine(a)).ok).toBe(true);
    expect((await enterMine(a)).ok).toBe(false); // 이미 광산 안
    toMineExit(a);
    await sleep(80);
    const quick = await exitMine(a); // 드나들기 대기 시간
    expect(quick.ok).toBe(false);
    expect(quick.reason).toContain('잠시 후');
    expect(serverPlayer(a).space).toBe(MINE_SPACE);
    // 광산 안에서는 집 문으로 나가기도 안 된다
    expect((await send(a, MESSAGE.EXIT_HOUSE)).ok).toBe(false);
    await afterCooldown();
    expect((await exitMine(a)).ok).toBe(true);

    // 집 안에서는 광산에 들어갈 수 없다
    await afterCooldown();
    const s = doorstep(getBuilding('house-sky'));
    placeAt(a, s.x, s.z);
    await sleep(80);
    expect((await send(a, MESSAGE.ENTER_HOUSE, { buildingId: 'house-sky' })).ok).toBe(true);
    expect((await enterMine(a)).ok).toBe(false);
    await a.room.leave();
  });

  it('광산 안에서는 낚시·채집·텃밭·장식물·분수가 서버에서 거절되고 "광산 안에서는" 안내가 온다', async () => {
    const a = await join(await newMember('마을일'));
    placeAtMine(a);
    await sleep(80);
    expect((await enterMine(a)).ok).toBe(true);
    a.room.send(MESSAGE.FISH_CAST, {});
    a.room.send(MESSAGE.GATHER, { spotId: 'flower-0' });
    a.room.send(MESSAGE.GARDEN, { plotId: 'plot-0', action: 'plant' });
    a.room.send(MESSAGE.PLACE_DECORATION, { itemId: 'flower_pot', x: serverPlayer(a).x, z: serverPlayer(a).z - 1, rotY: 0 });
    a.room.send(MESSAGE.THROW_COIN, {});
    await until(() => a.rejected.length >= 5);
    await sleep(200);
    const actions = a.rejected.map((r) => r.action);
    for (const act of ['fish', 'gather', 'garden', 'decoration', 'wish']) expect(actions).toContain(act);
    for (const r of a.rejected.filter((r) => r.action !== 'wish')) expect(r.reason).toContain('광산 안에서는');
    expect(serverPlayer(a).action).toBe('');
    await a.room.leave();
  });

  it('광산 안에서는 벽과 바위 기둥을 지나갈 수 없다 (서버 이동 규칙)', async () => {
    const a = await join(await newMember('벽'));
    placeAtMine(a);
    await sleep(80);
    expect((await enterMine(a)).ok).toBe(true);
    // 동굴 오른쪽 벽 쪽으로 오래 걸어도 동굴 범위를 넘지 않는다
    await walk(a, 1, 0, 60);
    const p = serverPlayer(a);
    expect(p.space).toBe(MINE_SPACE);
    expect(isInsideMine(p.x, p.z)).toBe(true);
    expect(p.x).toBeLessThan(MINE.bounds.maxX);
    await a.room.leave();
  });
});

describe('광산과 저장·재접속 (업데이트 3-A)', () => {
  it('광산 안에서 저장·완전히 나가기를 해도 DB 에는 마을 위치가 들어가고, 다시 오면 마을에서 시작', async () => {
    const m = await newMember('광산저장');
    const a = await join(m);
    const before = placeAtMine(a);
    await sleep(80);
    expect((await enterMine(a)).ok).toBe(true);
    await walk(a, 0, -1, 10);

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

    const again = await join(m);
    const me = seen(again, again);
    expect(me.space).toBe('');
    expect(me.x).toBeCloseTo(before.x, 2);
    await again.room.leave();
  });

  it('잠깐 끊겼다 다시 붙으면 광산 안 공간·위치가 그대로', async () => {
    const a = await join(await newMember('광산끊김'));
    placeAtMine(a);
    await sleep(80);
    expect((await enterMine(a)).ok).toBe(true);
    await sleep(100);
    const before = { ...seen(a, a) };
    const { sessionId, reconnectionToken } = a.room;
    a.room.reconnection.enabled = false;
    a.room.connection.close();
    await sleep(300);
    const back = (await colyseus.sdk.reconnect(reconnectionToken)) as ClientRoom<any, any>;
    await until(() => back.state?.players?.get(sessionId)?.connected === true);
    const after = back.state.players.get(sessionId);
    expect(after.space).toBe(MINE_SPACE);
    expect(after.x).toBeCloseTo(before.x, 3);
    await back.leave();
  });

  it('다른 창에서 같은 캐릭터로 들어오면 광산 안 상태를 이어받고, 나가면 원래 마을 위치로', async () => {
    const m = await newMember('광산넘김');
    const first = await join(m);
    const before = placeAtMine(first);
    await sleep(80);
    expect((await enterMine(first)).ok).toBe(true);
    const second = await join(m);
    expect(serverPlayer(second).space).toBe(MINE_SPACE);
    await afterCooldown();
    toMineExit(second);
    await sleep(80);
    expect((await exitMine(second)).ok).toBe(true);
    expect(serverPlayer(second).x).toBeCloseTo(before.x, 3);
    expect(serverPlayer(second).z).toBeCloseTo(before.z, 3);
    await second.room.leave();
    await first.room.leave().catch(() => undefined);
  });
});

describe('광석 캐기 (실제 서버, 업데이트 3-B)', () => {
  const MINE_MS = 600;
  let saved: typeof VillageRoom.timing;
  beforeAll(() => {
    saved = VillageRoom.timing;
    VillageRoom.timing = { ...VillageRoom.timing, mineActionMs: MINE_MS, gatherRespawnMs: () => 60_000 };
  });
  afterAll(() => {
    VillageRoom.timing = saved;
  });

  const depleted = (j: Joined) => [...(j.room.state.gatherDepleted?.keys?.() ?? [])] as string[];
  async function itemQty(userId: string, itemId: string): Promise<number> {
    const r = await pg.query<{ quantity: number }>('select quantity from public.inventory_items where user_id = $1 and item_id = $2', [userId, itemId]);
    return r.rows[0]?.quantity ?? 0;
  }
  /** 바위 옆 (동굴 가운데 쪽으로 1.1) 에 세운다 */
  function besideRock(j: Joined, spotId: string, side = 0) {
    const s = getGatherSpot(spotId)!;
    const dir = s.x < MINE.origin.x ? 1 : -1;
    placeAt(j, s.x + dir * 1.1, s.z + side * 0.3, 0);
  }
  async function inMine(name: string) {
    const m = await newMember(name);
    const j = await join(m);
    placeAtMine(j);
    await sleep(80);
    expect((await enterMine(j)).ok).toBe(true);
    return { m, j };
  }
  async function nextActivity(j: Joined, n: number) {
    await until(() => j.activity.length > n);
    return j.activity[n];
  }

  it('곡괭이질이 끝난 뒤(서버 시계)에만 광석이 들어오고, 바위는 모두에게서 사라진다 (마을 사람 화면 포함)', async () => {
    const { m, j: a } = await inMine('광부A');
    const watcher = await join(await newMember('마을사람'));
    besideRock(a, 'ore-25'); // 다이아바위 (가장 깊은 곳)
    await sleep(80);
    a.room.send(MESSAGE.GATHER, { spotId: 'ore-25' });
    await until(() => serverPlayer(a).action === 'mine');
    // 아직 끝나지 않았다: 결과도, 가방도 없다. 그래도 바위는 맡아 둔 상태라 사라짐으로 보인다
    await sleep(MINE_MS / 3);
    expect(a.activity).toHaveLength(0);
    expect(await itemQty(m.userId, 'diamond')).toBe(0);
    const r = await nextActivity(a, 0);
    expect(r).toMatchObject({ kind: 'gather', ok: true });
    expect(r.reward!.items).toContainEqual({ itemId: 'diamond', quantity: 1 });
    expect(await itemQty(m.userId, 'diamond')).toBe(1);
    await until(() => depleted(a).includes('ore-25') && depleted(watcher).includes('ore-25'));
    // 이미 캔 바위는 다시 캘 수 없다
    a.room.send(MESSAGE.GATHER, { spotId: 'ore-25' });
    const again = await nextActivity(a, 1);
    expect(again.ok).toBe(false);
    expect(again.message).toContain('캐고 있거나 이미 캤어요');
    await a.room.leave();
    await watcher.room.leave();
  });

  it('캐는 도중에 걸으면 멈추고, 광석은 들어오지 않으며 바위는 그대로 남는다', async () => {
    const { m, j: a } = await inMine('광부B');
    besideRock(a, 'ore-12'); // 철바위
    await sleep(80);
    a.room.send(MESSAGE.GATHER, { spotId: 'ore-12' });
    await until(() => serverPlayer(a).action === 'mine');
    await walk(a, 0, 1, 4);
    const r = await nextActivity(a, 0);
    expect(r.ok).toBe(false);
    expect(r.message).toContain('움직여서');
    await sleep(MINE_MS);
    expect(await itemQty(m.userId, 'iron_ore')).toBe(0);
    expect(depleted(a)).not.toContain('ore-12');
    expect(serverPlayer(a).action).toBe('');
    await a.room.leave();
  });

  it('두 사람이 같은 바위를 동시에 캐면 한 명만 받는다', async () => {
    const A = await inMine('광부C');
    const B = await inMine('광부D');
    besideRock(A.j, 'ore-13');
    besideRock(B.j, 'ore-13', 1);
    await sleep(80);
    A.j.room.send(MESSAGE.GATHER, { spotId: 'ore-13' });
    B.j.room.send(MESSAGE.GATHER, { spotId: 'ore-13' });
    const ra = await nextActivity(A.j, 0);
    const rb = await nextActivity(B.j, 0);
    expect([ra.ok, rb.ok].sort()).toEqual([false, true]);
    const total = (await itemQty(A.m.userId, 'iron_ore')) + (await itemQty(B.m.userId, 'iron_ore'));
    expect(total).toBeGreaterThanOrEqual(1);
    expect(total).toBeLessThanOrEqual(2);
    await A.j.room.leave();
    await B.j.room.leave();
  });

  it('업데이트 25-B: 철 곡괭이가 있으면 곡괭이질이 0.8배로 짧다 (서버가 가진 도구로 정한다, 나오는 광석은 그대로)', async () => {
    const m = await newMember('곡괭이광부');
    await pg.query(`insert into public.player_tools (user_id, tool_id) values ($1, 'iron_pickaxe')`, [m.userId]);
    const j = await join(m);
    placeAtMine(j);
    await sleep(80);
    expect((await enterMine(j)).ok).toBe(true);
    besideRock(j, 'ore-14');
    await sleep(80);
    const t0 = Date.now();
    j.room.send(MESSAGE.GATHER, { spotId: 'ore-14' });
    const r = await nextActivity(j, 0);
    const elapsed = Date.now() - t0;
    expect(r.ok).toBe(true);
    expect(elapsed).toBeGreaterThanOrEqual(MINE_MS * 0.8 - 20);
    expect(elapsed).toBeLessThan(MINE_MS - 30);
    await j.room.leave();
  });

  it('광산 밖에서 광석 바위 id 로 요청하거나, 광산 안에서도 멀리서 요청하면 거절된다', async () => {
    const m = await newMember('밖광부');
    const a = await join(m);
    const s = getGatherSpot('ore-0')!;
    placeAt(a, 0, 0);
    await sleep(80);
    a.room.send(MESSAGE.GATHER, { spotId: 'ore-0' });
    await until(() => a.rejected.length > 0);
    expect(a.rejected[0]).toMatchObject({ action: 'gather', reason: '광산 안에서만 캘 수 있어요.' });

    placeAtMine(a);
    await sleep(80);
    expect((await enterMine(a)).ok).toBe(true);
    placeAt(a, s.x + 4, s.z - 4);
    await sleep(80);
    a.room.send(MESSAGE.GATHER, { spotId: 'ore-0' });
    await until(() => a.rejected.length > 1);
    expect(a.rejected[1].reason).toContain('가까이');
    expect(await itemQty(m.userId, 'stone')).toBe(0);
    await a.room.leave();
  });
});
