/**
 * 업데이트 8-3A: 모험의 숲 들어가기·나가기 + 몬스터 동기화 통합 테스트 (실제 서버 + 실제 WebSocket 클라이언트).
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
  ADVENTURE,
  ADVENTURE_GATE,
  ADVENTURE_SPACE,
  MINE_SPACE,
  MONSTER_MAX,
  CAVE_MONSTER_SPAWNS,
  ROOM_NAME,
  adventureDoorstep,
  isInsideAdventure,
  mineDoorstep,
  MINE_ENTRANCE,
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
  const u = await auth.createUser(`adv${++userCount}@test.local`, 'password-1234', name);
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

beforeAll(async () => {
  const local = await openLocalDatabase();
  pg = local.pg;
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  const services = withDb(createTokenVerifier({ issuer: auth.issuer, keys: auth.keys }), local.db, 'local', auth);
  colyseus = await boot(createGameServer(loadEnv({ NODE_ENV: 'test', LOCAL_SUPABASE: 'true', INVITE_RATE_LIMIT_PER_MINUTE: '1000' }), services));
  const o = await auth.createUser('advowner@test.local', 'password-1234', '숲촌장');
  villageId = (await api('POST', '/villages', o.accessToken, { name: '모험 마을' })).body.villageId;
});
afterAll(async () => {
  await colyseus.shutdown();
});


function placeAtGate(j: Joined, offsetX = 0) {
  const s = adventureDoorstep(0.6);
  placeAt(j, s.x + offsetX, s.z, ADVENTURE_GATE.rotY + Math.PI);
  return { x: s.x + offsetX, z: s.z };
}

async function send(j: Joined, type: string, body: object = {}): Promise<SpaceResultEvent> {
  const n = j.results.length;
  j.room.send(type, body);
  await until(() => j.results.length > n);
  return j.results[j.results.length - 1];
}
const enterForest = (j: Joined) => send(j, MESSAGE.ENTER_ADVENTURE);
const exitForest = (j: Joined) => send(j, MESSAGE.EXIT_ADVENTURE);
const toForestExit = (j: Joined) => placeAt(j, ADVENTURE.exit.x, ADVENTURE.exit.z - 0.6, 0);
const afterCooldown = () => sleep(HOUSE_TRANSITION_COOLDOWN_MS + 50);

describe('모험의 숲 들어가기·나가기 (실제 서버, 업데이트 8-3A)', () => {
  it('아치 앞에서 들어가면 숲 안으로, 출구 앞에서 나오면 원래 마을 자리로. 마을 친구 화면에서는 숲 공간이다', async () => {
    const a = await join(await newMember('모험가'));
    const b = await join(await newMember('구경꾼'));
    const before = placeAtGate(a);
    await sleep(80);
    expect(await enterForest(a)).toEqual({ ok: true, space: ADVENTURE_SPACE });
    const p = serverPlayer(a);
    expect(p.space).toBe(ADVENTURE_SPACE);
    expect(isInsideAdventure(p.x, p.z)).toBe(true);
    await until(() => seen(b, a)?.space === ADVENTURE_SPACE);

    // 출구에서 멀면 나갈 수 없다
    await afterCooldown();
    placeAt(a, ADVENTURE.origin.x, ADVENTURE.origin.z + 20);
    const far = await exitForest(a);
    expect(far.ok).toBe(false);
    expect(far.reason).toContain('출구');

    toForestExit(a);
    await sleep(80);
    expect(await exitForest(a)).toEqual({ ok: true, space: '' });
    expect(serverPlayer(a).x).toBeCloseTo(before.x, 3);
    expect(serverPlayer(a).z).toBeCloseTo(before.z, 3);
    await until(() => seen(b, a)?.space === '');
    await a.room.leave();
    await b.room.leave();
  });

  it('서버가 거절하는 요청: 먼 곳·아치 뒤·마을에서 나가기·중복 입장·광산 안에서 들어가기', async () => {
    const a = await join(await newMember('거절숲'));
    placeAt(a, 0, 0);
    await sleep(80);
    const far = await enterForest(a);
    expect(far.ok).toBe(false);
    expect(far.reason).toContain('입구');
    expect((await exitForest(a)).ok).toBe(false);

    const back = adventureDoorstep(-1.2);
    placeAt(a, back.x, back.z);
    await sleep(80);
    expect((await enterForest(a)).ok).toBe(false);

    placeAtGate(a);
    await sleep(80);
    expect((await enterForest(a)).ok).toBe(true);
    expect((await enterForest(a)).ok).toBe(false); // 이미 숲 안
    // 숲 안에서는 광산 출구로 나갈 수 없다
    expect((await send(a, MESSAGE.EXIT_MINE)).ok).toBe(false);
    await afterCooldown();
    toForestExit(a);
    await sleep(80);
    expect((await exitForest(a)).ok).toBe(true);

    // 광산 안에서는 모험의 숲에 들어갈 수 없다
    await afterCooldown();
    const m = mineDoorstep(0.5);
    placeAt(a, m.x, m.z, MINE_ENTRANCE.rotY + Math.PI);
    await sleep(80);
    expect((await send(a, MESSAGE.ENTER_MINE)).ok).toBe(true);
    expect(serverPlayer(a).space).toBe(MINE_SPACE);
    expect((await enterForest(a)).ok).toBe(false);
    await a.room.leave();
  });

  it('숲 안에서는 낚시·채집·장식물·분수가 거절되고 "모험의 숲 안에서는" 안내가 온다', async () => {
    const a = await join(await newMember('숲마을일'));
    placeAtGate(a);
    await sleep(80);
    expect((await enterForest(a)).ok).toBe(true);
    a.room.send(MESSAGE.FISH_CAST, {});
    a.room.send(MESSAGE.GATHER, { spotId: 'flower-0' });
    a.room.send(MESSAGE.PLACE_DECORATION, { itemId: 'flower_pot', x: serverPlayer(a).x, z: serverPlayer(a).z - 1, rotY: 0 });
    a.room.send(MESSAGE.THROW_COIN, {});
    await until(() => a.rejected.length >= 4);
    await sleep(200);
    const actions = a.rejected.map((r) => r.action);
    for (const act of ['fish', 'gather', 'decoration', 'wish']) expect(actions).toContain(act);
    for (const r of a.rejected.filter((r) => r.action === 'fish' || r.action === 'decoration')) expect(r.reason).toContain('모험의 숲 안에서는');
    await a.room.leave();
  });
});

describe('몬스터 동기화 (업데이트 8-3A)', () => {
  it('숲에 함께 있는 두 사람에게 같은 몬스터가 같은 자리로 보이고, 몬스터가 쫓아오면 둘 다 그 움직임을 받는다', async () => {
    const a = await join(await newMember('같이1'));
    const b = await join(await newMember('같이2'));
    placeAtGate(a);
    placeAtGate(b, 0.4);
    await sleep(80);
    expect((await enterForest(a)).ok).toBe(true);
    expect((await enterForest(b)).ok).toBe(true);
    // 업데이트 17: 자리 몬스터 + 보스 하나 · 업데이트 23-C: + 수정 동굴 몬스터 14 + 골렘왕 (모두에게 같은 목록)
    const total = MONSTER_MAX + 1 + CAVE_MONSTER_SPAWNS.length + 1;
    await until(() => a.room.state.monsters?.size === total && b.room.state.monsters?.size === total);

    // a 를 말랑이 바로 옆으로 (서버 위치) → 쫓아오기·공격 몸짓
    const room = serverRoom(a);
    const target = room.state.monsters.get('monster-0')!;
    placeAt(a, target.x + 2.5, target.z);
    await until(() => room.state.monsters.get('monster-0')!.seq > 0, 6000);
    await sleep(300);
    const sa = a.room.state.monsters.get('monster-0');
    const sb = b.room.state.monsters.get('monster-0');
    const sv = room.state.monsters.get('monster-0')!;
    for (const s of [sa, sb]) {
      expect(s.kind).toBe('jelly');
      expect(s.seq).toBeGreaterThan(0);
      expect(Math.hypot(s.x - sv.x, s.z - sv.z)).toBeLessThan(0.5);
    }
    expect(Math.abs(sa.x - sb.x) + Math.abs(sa.z - sb.z)).toBeLessThan(0.3);
    await a.room.leave();
    await b.room.leave();
  });
});
