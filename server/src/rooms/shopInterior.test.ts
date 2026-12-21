/**
 * 업데이트 25-C: 포근이네 상점 통합 테스트 (실제 서버 + 실제 마이그레이션 SQL(PGlite) + 실제 WebSocket 클라이언트).
 * 마을 "작은 상점" 문 ↔ 상점 안 현관 왕복, 상점 안에서만 포근이와 거래·대화, 마을(예전 자리)에서는 거절.
 * 서버 쪽 위치를 직접 옮기는 것은 "문 앞까지 걸어간 상태"를 빨리 만들기 위해서다 (deepMine.test.ts 와 같은 방식).
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { boot, type ColyseusTestServer } from '@colyseus/testing';
import type { Room as ClientRoom } from '@colyseus/sdk';
import type { PGlite } from '@electric-sql/pglite';
import {
  EVENT,
  HOUSE_TRANSITION_COOLDOWN_MS,
  MESSAGE,
  ROOM_NAME,
  SHOP_INTERIOR,
  SHOP_KEEPER_ID,
  SHOP_SPACE,
  houseDoorPoint,
  type OutfitResultEvent,
  type PlayerDataEvent,
  type RejectedEvent,
  type ShopResultEvent,
  type ShopStateEvent,
  type SpaceResultEvent,
  type VillagerTalkEvent,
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

async function newMember(name: string, currency = 0, items: Record<string, number> = {}): Promise<Member> {
  const u = await auth.createUser(`shopin${++userCount}@test.local`, 'password-1234', name);
  await pg.query('insert into public.village_members (village_id, user_id) values ($1, $2)', [villageId, u.userId]);
  expect((await api('PUT', '/me/character', u.accessToken, { name, species: 'rabbit', colorId: 'snow' })).status).toBe(200);
  await pg.query(
    'insert into public.player_progress (user_id, currency) values ($1, $2) on conflict (user_id) do update set currency = excluded.currency',
    [u.userId, currency],
  );
  for (const [item, q] of Object.entries(items)) {
    await pg.query('insert into public.inventory_items (user_id, item_id, quantity) values ($1, $2, $3)', [u.userId, item, q]);
  }
  return { userId: u.userId, token: u.accessToken };
}

interface Joined {
  room: ClientRoom<any, any>;
  rejected: RejectedEvent[];
  spaces: SpaceResultEvent[];
  states: ShopStateEvent[];
  trades: ShopResultEvent[];
  outfits: OutfitResultEvent[];
  talks: VillagerTalkEvent[];
}

async function join(m: Member): Promise<Joined> {
  colyseus.sdk.auth.token = m.token;
  const room = (await colyseus.sdk.joinOrCreate(ROOM_NAME, { villageId })) as ClientRoom<any, any>;
  const j: Joined = { room, rejected: [], spaces: [], states: [], trades: [], outfits: [], talks: [] };
  let gotData = false;
  room.onMessage(EVENT.PLAYER_DATA, (_: PlayerDataEvent) => (gotData = true));
  room.onMessage(EVENT.REJECTED, (e: RejectedEvent) => j.rejected.push(e));
  room.onMessage(EVENT.SPACE_RESULT, (e: SpaceResultEvent) => j.spaces.push(e));
  room.onMessage(EVENT.SHOP_STATE, (e: ShopStateEvent) => j.states.push(e));
  room.onMessage(EVENT.SHOP_RESULT, (e: ShopResultEvent) => j.trades.push(e));
  room.onMessage(EVENT.OUTFIT_RESULT, (e: OutfitResultEvent) => j.outfits.push(e));
  room.onMessage(EVENT.VILLAGER_TALK, (e: VillagerTalkEvent) => j.talks.push(e));
  room.onMessage('*', () => undefined);
  await until(() => room.state?.players !== undefined && gotData);
  return j;
}

const serverRoom = (j: Joined) => colyseus.getRoomById(j.room.roomId) as unknown as VillageRoom;
const serverPlayer = (j: Joined) => serverRoom(j).state.players.get(j.room.sessionId)!;
const seen = (viewer: Joined, who: Joined) => viewer.room.state.players.get(who.room.sessionId);
const currency = async (u: string) => (await pg.query<{ c: number }>('select currency as c from public.player_progress where user_id = $1', [u])).rows[0].c;

function placeAt(j: Joined, x: number, z: number, rotY = 0) {
  const p = serverPlayer(j);
  p.x = x;
  p.z = z;
  p.rotY = rotY;
}

/** 마을 "작은 상점" 문 바로 앞 (바깥쪽 dist) */
function shopDoorstep(dist = 0.5) {
  const b = SHOP_INTERIOR.building;
  const d = houseDoorPoint(b);
  return { x: d.x + Math.sin(b.rotY) * dist, z: d.z + Math.cos(b.rotY) * dist };
}

async function waitFor<T>(list: T[], send: () => void): Promise<T> {
  const n = list.length;
  send();
  await until(() => list.length > n);
  return list[list.length - 1];
}
const enterShop = (j: Joined) => waitFor(j.spaces, () => j.room.send(MESSAGE.ENTER_HOUSE, { buildingId: SHOP_SPACE }));
const exitShop = (j: Joined) => waitFor(j.spaces, () => j.room.send(MESSAGE.EXIT_HOUSE, {}));
const openShop = (j: Joined) => waitFor(j.states, () => j.room.send(MESSAGE.SHOP_OPEN, {}));
const afterCooldown = () => sleep(HOUSE_TRANSITION_COOLDOWN_MS + 50);

/** 상점 안 계산대 앞 (포근이 대화 거리 안) */
function standAtCounter(j: Joined) {
  const keeper = serverRoom(j).state.villagers.get(SHOP_KEEPER_ID)!;
  placeAt(j, keeper.x, keeper.z + 1.9, Math.PI);
}

beforeAll(async () => {
  const local = await openLocalDatabase();
  pg = local.pg;
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  const services = withDb(createTokenVerifier({ issuer: auth.issuer, keys: auth.keys }), local.db, 'local', auth);
  colyseus = await boot(createGameServer(loadEnv({ NODE_ENV: 'test', LOCAL_SUPABASE: 'true', INVITE_RATE_LIMIT_PER_MINUTE: '1000' }), services));
  const o = await auth.createUser('shopinowner@test.local', 'password-1234', '상점촌장');
  villageId = (await api('POST', '/villages', o.accessToken, { name: '상점 마을' })).body.villageId;
});
afterAll(async () => {
  await colyseus.shutdown();
});

describe('포근이네 상점 드나들기 (실제 서버, 업데이트 25-C)', () => {
  it('작은 상점 문 ↔ 상점 안 현관 왕복. 문에서 멀면 거절, 마을 사람에게는 상점 공간으로 보인다', async () => {
    const a = await join(await newMember('손님하나'));
    const b = await join(await newMember('마을구경'));
    // 문에서 멀면 거절
    placeAt(a, 0, 0);
    await sleep(80);
    const far = await enterShop(a);
    expect(far.ok).toBe(false);
    expect(serverPlayer(a).space).toBe('');

    const before = shopDoorstep(0.5);
    placeAt(a, before.x, before.z, SHOP_INTERIOR.building.rotY + Math.PI);
    await sleep(80);
    expect(await enterShop(a)).toEqual({ ok: true, space: SHOP_SPACE });
    const pa = serverPlayer(a);
    expect(pa.x).toBeCloseTo(SHOP_INTERIOR.spawn.x, 3);
    expect(pa.z).toBeCloseTo(SHOP_INTERIOR.spawn.z, 3);
    await until(() => seen(b, a)?.space === SHOP_SPACE);

    // 상점 안 계산대 앞에서는 현관이 멀어 못 나간다
    await afterCooldown();
    standAtCounter(a);
    expect((await exitShop(a)).ok).toBe(false);
    // 현관 앞에서 나가면 작은 상점 문 앞 (들어가기 전 자리 — 안전하지 않으면 집과 같은 규칙으로 문 앞)
    placeAt(a, SHOP_INTERIOR.door.x, SHOP_INTERIOR.door.z - 0.6);
    await sleep(80);
    expect(await exitShop(a)).toEqual({ ok: true, space: '' });
    expect(Math.hypot(serverPlayer(a).x - before.x, serverPlayer(a).z - before.z)).toBeLessThan(1);
    await a.room.leave();
    await b.room.leave();
  });
});

describe('상점 안에서만 포근이 (업데이트 25-C)', () => {
  it('마을(예전 자리)에서는 대화·상점·옷 모두 거절, 상점 안 계산대 앞에서는 모두 된다', async () => {
    const m = await newMember('단골', 100, { wildflower: 2 });
    const a = await join(m);
    // 마을: 포근이가 서 있던 입구 왼쪽 근처
    placeAt(a, 10, 9.3);
    await sleep(80);
    const talk = await waitFor(a.rejected, () => a.room.send(MESSAGE.TALK, { villagerId: SHOP_KEEPER_ID, hour: 14 }));
    expect(talk).toMatchObject({ action: 'talk', reason: expect.stringContaining('가게 안') });
    expect(await openShop(a)).toEqual({ ok: false, reason: expect.stringContaining('가게 안') });
    const sell = await waitFor(a.trades, () => a.room.send(MESSAGE.SHOP_TRADE, { requestId: randomUUID(), type: 'sell', productId: 'wildflower', quantity: 1 }));
    expect(sell).toMatchObject({ ok: false, code: 'not_allowed' });
    const dress = await waitFor(a.outfits, () => a.room.send(MESSAGE.OUTFIT_BUY, { requestId: randomUUID(), outfitId: 'ribbon' }));
    expect(dress).toMatchObject({ ok: false, code: 'too_far' });
    expect(await currency(m.userId)).toBe(100);

    // 상점 안으로
    const door = shopDoorstep(0.5);
    placeAt(a, door.x, door.z);
    await sleep(80);
    expect((await enterShop(a)).ok).toBe(true);
    standAtCounter(a);
    await sleep(80);
    const hello = await waitFor(a.talks, () => a.room.send(MESSAGE.TALK, { villagerId: SHOP_KEEPER_ID, hour: 14 }));
    expect(hello.villagerId).toBe(SHOP_KEEPER_ID);
    expect(hello.lines.length).toBeGreaterThan(0);
    expect((await openShop(a)).ok).toBe(true);
    const sold = await waitFor(a.trades, () => a.room.send(MESSAGE.SHOP_TRADE, { requestId: randomUUID(), type: 'sell', productId: 'wildflower', quantity: 1 }));
    expect(sold).toMatchObject({ ok: true });
    const bought = await waitFor(a.outfits, () => a.room.send(MESSAGE.OUTFIT_BUY, { requestId: randomUUID(), outfitId: 'ribbon' }));
    expect(bought.ok, JSON.stringify(bought)).toBe(true);
    // 마을 주민(모모)에게는 상점 안에서 말을 걸 수 없다
    const momo = await waitFor(a.rejected, () => a.room.send(MESSAGE.TALK, { villagerId: 'momo', hour: 14 }));
    expect(momo.action).toBe('talk');
    await a.room.leave();
  });

  it('포근이는 계산대 뒤에서만 움직인다 (상점 벽·계산대를 넘지 않는다)', async () => {
    const a = await join(await newMember('구경꾼'));
    const start = Date.now();
    const keeper = () => serverRoom(a).state.villagers.get(SHOP_KEEPER_ID)!;
    const counterZ = SHOP_INTERIOR.origin.z - 1.6 - 0.35;
    while (Date.now() - start < 1500) {
      const v = keeper();
      expect(v.z).toBeLessThan(counterZ);
      expect(Math.abs(v.x - SHOP_INTERIOR.origin.x)).toBeLessThan(5);
      await sleep(100);
    }
    await a.room.leave();
  });
});
