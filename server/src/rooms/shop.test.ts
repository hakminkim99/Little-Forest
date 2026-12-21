/**
 * Stage 5-3 통합 테스트 — 포근이의 도토리 상점 (서버 권한 거래).
 * 실제 서버 + 실제 마이그레이션 SQL(PGlite) + 실제 WebSocket 클라이언트.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { boot, type ColyseusTestServer } from '@colyseus/testing';
import type { Room as ClientRoom } from '@colyseus/sdk';
import type { PGlite } from '@electric-sql/pglite';
import {
  EVENT,
  MESSAGE,
  ROOM_NAME,
  SHOP_KEEPER_ID,
  SHOP_RANGE,
  SHOP_SPACE,
  isCircleBlockedIn,
  type MyPetsEvent,
  type PetResultEvent,
  type PetReactionEvent,
  type RejectedEvent,
  PET_REACTIONS,
  PET_INTERACT_SERVER_RANGE,
  type PlayerDataEvent,
  type ShopResultEvent,
  type ShopStateEvent,
} from '@little-forest/shared';
import { createGameServer } from '../app';
import { createTokenVerifier } from '../auth/tokenVerifier';
import { loadEnv } from '../config/env';
import { openLocalDatabase } from '../db/pgliteDb';
import { createLocalAuth, type LocalAuth } from '../dev/localAuth';
import { withDb } from '../services';
import { VillageRoom } from './VillageRoom';
import type { ShopSystem, ShopTradeCompleted } from './systems/shopSystem';

const BASE = 'http://localhost:2568';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let colyseus: ColyseusTestServer;
let pg: PGlite;
let auth: LocalAuth;
let villageId = '';
let owner = { token: '', userId: '' };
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

/** 마을 구성원 + 도토리·가방 */
async function newMember(name: string, currency = 0, items: Record<string, number> = {}) {
  const u = await auth.createUser(`shop${++userCount}@test.local`, 'password-1234', name);
  await pg.query('insert into public.village_members (village_id, user_id) values ($1, $2)', [villageId, u.userId]);
  expect((await api('PUT', '/me/character', u.accessToken, { name, species: 'cat', colorId: 'cheese' })).status).toBe(200);
  await pg.query(
    'insert into public.player_progress (user_id, currency) values ($1, $2) on conflict (user_id) do update set currency = excluded.currency',
    [u.userId, currency],
  );
  for (const [item, q] of Object.entries(items)) {
    await pg.query('insert into public.inventory_items (user_id, item_id, quantity) values ($1, $2, $3)', [u.userId, item, q]);
  }
  return { token: u.accessToken, userId: u.userId };
}

interface Joined {
  room: ClientRoom<any, any>;
  data: PlayerDataEvent[];
  states: ShopStateEvent[];
  results: ShopResultEvent[];
  pets: MyPetsEvent[];
  petResults: PetResultEvent[];
  reactions: PetReactionEvent[];
  rejected: RejectedEvent[];
  left: boolean;
}

async function join(token: string): Promise<Joined> {
  colyseus.sdk.auth.token = token;
  const room = (await colyseus.sdk.joinOrCreate(ROOM_NAME, { villageId })) as ClientRoom<any, any>;
  const j: Joined = { room, data: [], states: [], results: [], pets: [], petResults: [], reactions: [], rejected: [], left: false };
  room.onMessage(EVENT.PLAYER_DATA, (e: PlayerDataEvent) => j.data.push(e));
  room.onMessage(EVENT.SHOP_STATE, (e: ShopStateEvent) => j.states.push(e));
  room.onMessage(EVENT.SHOP_RESULT, (e: ShopResultEvent) => j.results.push(e));
  room.onMessage(EVENT.MY_PETS, (e: MyPetsEvent) => j.pets.push(e));
  room.onMessage(EVENT.PET_RESULT, (e: PetResultEvent) => j.petResults.push(e));
  room.onMessage(EVENT.PET_REACTION, (e: PetReactionEvent) => j.reactions.push(e));
  room.onMessage(EVENT.REJECTED, (e: RejectedEvent) => j.rejected.push(e));
  room.onMessage('*', () => undefined);
  room.onLeave(() => void (j.left = true));
  await until(() => room.state?.players !== undefined && j.data.length > 0 && j.pets.length > 0);
  return j;
}

const serverRoom = (j: Joined) => colyseus.getRoomById(j.room.roomId) as unknown as VillageRoom;
const serverPlayer = (j: Joined) => serverRoom(j).state.players.get(j.room.sessionId)!;
const shopOf = (j: Joined) => (serverRoom(j) as unknown as { shop: ShopSystem }).shop;
const currency = async (u: string) => (await pg.query<{ c: number }>('select currency as c from public.player_progress where user_id = $1', [u])).rows[0].c;
const qty = async (u: string, item: string) =>
  (await pg.query<{ q: number }>('select quantity as q from public.inventory_items where user_id = $1 and item_id = $2', [u, item])).rows[0]?.q ?? 0;
const owned = async (u: string, kind: string) =>
  (await pg.query<{ q: number }>('select quantity as q from public.owned_furniture where user_id = $1 and kind = $2', [u, kind])).rows[0]?.q ?? 0;

/** 포근이 바로 옆 (서버 위치 기준)으로 — 업데이트 25-C: 포근이는 상점 안이라 상점 공간으로 옮긴다 */
async function standNearKeeper(j: Joined) {
  const v = serverRoom(j).state.villagers.get(SHOP_KEEPER_ID)!;
  for (let r = 0.9; r <= 1.8; r += 0.1) {
    for (let a = 0; a < 32; a++) {
      const x = v.x + Math.cos((a / 32) * Math.PI * 2) * r;
      const z = v.z + Math.sin((a / 32) * Math.PI * 2) * r;
      if (!isCircleBlockedIn(SHOP_SPACE, x, z, 0.4)) {
        const p = serverPlayer(j);
        p.space = SHOP_SPACE;
        p.x = x;
        p.z = z;
        return;
      }
    }
  }
  throw new Error('포근이 옆에 설 자리가 없음');
}

async function trade(j: Joined, msg: Record<string, unknown>): Promise<ShopResultEvent> {
  const before = j.results.length;
  j.room.send(MESSAGE.SHOP_TRADE, msg);
  await until(() => j.results.length > before);
  return j.results[j.results.length - 1];
}

async function open(j: Joined): Promise<ShopStateEvent> {
  const before = j.states.length;
  j.room.send(MESSAGE.SHOP_OPEN, {});
  await until(() => j.states.length > before);
  return j.states[j.states.length - 1];
}

beforeAll(async () => {
  const local = await openLocalDatabase();
  pg = local.pg;
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  const services = withDb(createTokenVerifier({ issuer: auth.issuer, keys: auth.keys }), local.db, 'local', auth);
  colyseus = await boot(createGameServer(loadEnv({ NODE_ENV: 'test', LOCAL_SUPABASE: 'true', INVITE_RATE_LIMIT_PER_MINUTE: '1000' }), services));
  const o = await auth.createUser('shop-owner@test.local', 'password-1234', '촌장');
  owner = { token: o.accessToken, userId: o.userId };
  villageId = (await api('POST', '/villages', owner.token, { name: '상점 마을' })).body.villageId;
  await api('PUT', '/me/character', owner.token, { name: '촌장', species: 'bear', colorId: 'honey' });
});
afterAll(async () => {
  await colyseus.shutdown();
});

describe('포근이와 상점 열기', () => {
  it('포근이는 상점 안에 있고, 상점 안 가까이에서만 상점이 열린다 (서버 위치 기준, 업데이트 25-C)', async () => {
    const m = await newMember('손님');
    const j = await join(m.token);
    expect(j.room.state.villagers.get(SHOP_KEEPER_ID)).toBeTruthy();
    const p = serverPlayer(j);
    // 마을(예전 자리 근처)에서는 거절 — 포근이는 가게 안
    p.x = 10;
    p.z = 9.3;
    expect(await open(j)).toEqual({ ok: false, reason: expect.stringContaining('가게 안') });
    const v = serverRoom(j).state.villagers.get(SHOP_KEEPER_ID)!;
    p.space = SHOP_SPACE;
    p.x = v.x;
    p.z = v.z + SHOP_RANGE + 1.5;
    expect(await open(j)).toEqual({ ok: false, reason: expect.stringContaining('가까이') });
    await standNearKeeper(j);
    // goodsBought: 업데이트 20-B (오늘 산 실용품 개수 — 아직 없다)
    expect(await open(j)).toEqual({ ok: true, storage: [], goodsBought: {} });
    await j.room.leave();
  });

  it('로그인하지 않으면 방에 들어올 수 없다 (상점 메시지를 보낼 수도 없다)', async () => {
    colyseus.sdk.auth.token = '';
    await expect(colyseus.sdk.joinOrCreate(ROOM_NAME, { villageId })).rejects.toBeTruthy();
  });
});

describe('판매·구매', () => {
  it('세 가지 채집물을 팔면 가방·도토리가 서버 값으로 바뀌고, 가구를 사면 보관함에 들어간다', async () => {
    const m = await newMember('장사꾼', 0, { wildflower: 4, mushroom: 2, branch: 5 });
    const j = await join(m.token);
    await standNearKeeper(j);
    const seen: ShopTradeCompleted[] = [];
    const off = shopOf(j).onTradeCompleted((e) => seen.push(e));
    expect(await trade(j, { requestId: randomUUID(), type: 'sell', productId: 'wildflower', quantity: 4 })).toMatchObject({ ok: true, total: 12, duplicate: false });
    expect(await trade(j, { requestId: randomUUID(), type: 'sell', productId: 'mushroom', quantity: 2 })).toMatchObject({ ok: true, total: 10 });
    expect(await trade(j, { requestId: randomUUID(), type: 'sell', productId: 'branch', quantity: 5 })).toMatchObject({ ok: true, total: 10 });
    expect(await currency(m.userId)).toBe(32);
    // 서버가 보낸 진행 데이터(가방·도토리)도 같은 값
    await until(() => j.data[j.data.length - 1].progress.currency === 32);
    expect(j.data[j.data.length - 1].progress.inventory.filter((i) => ['wildflower', 'mushroom', 'branch'].includes(i.itemId))).toEqual([]);
    const bought = await trade(j, { requestId: randomUUID(), type: 'buy', productId: 'rug', quantity: 1 });
    expect(bought).toMatchObject({ ok: true, unitPrice: 25, total: 25, storage: [{ kind: 'rug', quantity: 1 }] });
    expect(await currency(m.userId)).toBe(7);
    expect(await owned(m.userId, 'rug')).toBe(1);
    // 실제로 반영된 거래 4건만 내부 이벤트로
    expect(seen.map((e) => [e.type, e.productId, e.quantity, e.total, e.userId])).toEqual([
      ['sell', 'wildflower', 4, 12, m.userId],
      ['sell', 'mushroom', 2, 10, m.userId],
      ['sell', 'branch', 5, 10, m.userId],
      ['buy', 'rug', 1, 25, m.userId],
    ]);
    off();
    await j.room.leave();
  });

  it('업데이트 3-C: 광석을 팔면 정해진 가격으로 도토리가 늘고 가방에서 줄어든다. 가진 것보다 많이는 못 판다', async () => {
    const m = await newMember('광석장수', 0, { stone: 5, copper_ore: 2, gold_ore: 1, diamond: 1 });
    const j = await join(m.token);
    await standNearKeeper(j);
    expect(await trade(j, { requestId: randomUUID(), type: 'sell', productId: 'stone', quantity: 5 })).toMatchObject({ ok: true, unitPrice: 1, total: 5 });
    expect(await trade(j, { requestId: randomUUID(), type: 'sell', productId: 'copper_ore', quantity: 2 })).toMatchObject({ ok: true, unitPrice: 3, total: 6 });
    expect(await trade(j, { requestId: randomUUID(), type: 'sell', productId: 'gold_ore', quantity: 1 })).toMatchObject({ ok: true, unitPrice: 20, total: 20 });
    expect(await trade(j, { requestId: randomUUID(), type: 'sell', productId: 'diamond', quantity: 2 })).toMatchObject({ ok: false, code: 'not_enough_items' });
    expect(await trade(j, { requestId: randomUUID(), type: 'sell', productId: 'diamond', quantity: 1 })).toMatchObject({ ok: true, unitPrice: 60, total: 60 });
    expect(await currency(m.userId)).toBe(91);
    for (const id of ['stone', 'copper_ore', 'gold_ore', 'diamond']) expect(await qty(m.userId, id), id).toBe(0);
    await j.room.leave();
  });

  it('보유량보다 많이 팔기·도토리 부족·없는 상품·범위 밖 수량은 거절되고 값이 그대로', async () => {
    const m = await newMember('실수쟁이', 30, { mushroom: 1 });
    const j = await join(m.token);
    await standNearKeeper(j);
    const seen: ShopTradeCompleted[] = [];
    const off = shopOf(j).onTradeCompleted((e) => seen.push(e));
    expect(await trade(j, { requestId: randomUUID(), type: 'sell', productId: 'mushroom', quantity: 2 })).toMatchObject({ ok: false, code: 'not_enough_items' });
    expect(await trade(j, { requestId: randomUUID(), type: 'buy', productId: 'bed', quantity: 1 })).toMatchObject({ ok: false, code: 'not_enough_currency' });
    expect(await trade(j, { requestId: randomUUID(), type: 'sell', productId: 'koi', quantity: 1 })).toMatchObject({ ok: false, code: 'not_for_sale' });
    expect(await trade(j, { requestId: randomUUID(), type: 'buy', productId: 'wildflower', quantity: 1 })).toMatchObject({ ok: false, code: 'not_for_sale' });
    expect(await trade(j, { requestId: randomUUID(), type: 'buy', productId: 'rug', quantity: 11 })).toMatchObject({ ok: false, code: 'bad_quantity' });
    expect(await currency(m.userId)).toBe(30);
    expect(await qty(m.userId, 'mushroom')).toBe(1);
    expect(seen).toEqual([]);
    off();
    await j.room.leave();
  });

  it('가격·합계·잔액·userId 를 위조해 보내도 무시된다 (보낸 사람에게 정해진 가격으로만)', async () => {
    const victim = await newMember('피해자', 500, { wildflower: 9 });
    const m = await newMember('위조범', 10, { wildflower: 2 });
    const j = await join(m.token);
    await standNearKeeper(j);
    const r = await trade(j, {
      requestId: randomUUID(),
      type: 'sell',
      productId: 'wildflower',
      quantity: 2,
      userId: victim.userId,
      ownerId: victim.userId,
      homeId: randomUUID(),
      unitPrice: 9999,
      totalPrice: 99999,
      inventoryCount: 999,
      acornBalance: 99999,
    });
    expect(r).toMatchObject({ ok: true, unitPrice: 3, total: 6 });
    expect(await currency(m.userId)).toBe(16);
    expect(await qty(m.userId, 'wildflower')).toBe(0);
    expect(await currency(victim.userId)).toBe(500);
    expect(await qty(victim.userId, 'wildflower')).toBe(9);
    const buy = await trade(j, { requestId: randomUUID(), type: 'buy', productId: 'rug', quantity: 1, unitPrice: 1, userId: victim.userId });
    expect(buy).toMatchObject({ ok: false, code: 'not_enough_currency' });
    expect(await currency(victim.userId)).toBe(500);
    await j.room.leave();
  });

  it('같은 요청 id 를 다시 보내면 결과만 다시 받고 두 번 바뀌지 않는다 (이벤트도 한 번)', async () => {
    const m = await newMember('두번클릭', 200, { branch: 6 });
    const j = await join(m.token);
    await standNearKeeper(j);
    const seen: ShopTradeCompleted[] = [];
    const off = shopOf(j).onTradeCompleted((e) => seen.push(e));
    const sellId = randomUUID();
    expect(await trade(j, { requestId: sellId, type: 'sell', productId: 'branch', quantity: 3 })).toMatchObject({ ok: true, duplicate: false });
    expect(await trade(j, { requestId: sellId, type: 'sell', productId: 'branch', quantity: 3 })).toMatchObject({ ok: true, duplicate: true });
    const buyId = randomUUID();
    expect(await trade(j, { requestId: buyId, type: 'buy', productId: 'chair', quantity: 1 })).toMatchObject({ ok: true, duplicate: false });
    expect(await trade(j, { requestId: buyId, type: 'buy', productId: 'chair', quantity: 1 })).toMatchObject({ ok: true, duplicate: true, storage: [{ kind: 'chair', quantity: 1 }] });
    expect(await qty(m.userId, 'branch')).toBe(3);
    expect(await owned(m.userId, 'chair')).toBe(1);
    expect(await currency(m.userId)).toBe(200 + 6 - 45);
    expect(seen.map((e) => e.requestId)).toEqual([sellId, buyId]);
    off();
    await j.room.leave();
  });

  it('한꺼번에 여러 거래를 보내도 하나씩만 처리되고 값이 어긋나지 않는다', async () => {
    const m = await newMember('연타', 100, { mushroom: 3 });
    const j = await join(m.token);
    await standNearKeeper(j);
    const before = j.results.length;
    for (let i = 0; i < 5; i++) j.room.send(MESSAGE.SHOP_TRADE, { requestId: randomUUID(), type: 'buy', productId: 'nightstand', quantity: 1 });
    await until(() => j.results.length >= before + 5);
    const got = j.results.slice(before);
    const oks = got.filter((r) => r.ok).length;
    expect(oks).toBeGreaterThanOrEqual(1);
    expect(oks).toBeLessThanOrEqual(2);
    expect(got.filter((r) => !r.ok).every((r) => !r.ok && ['busy', 'not_enough_currency'].includes(r.code))).toBe(true);
    expect(await owned(m.userId, 'nightstand')).toBe(oks);
    expect(await currency(m.userId)).toBe(100 - 40 * oks);
    await j.room.leave();
  });
});

describe('서버가 막는 경우', () => {
  it('집·공용 집 안, 앉은 채, 낚시 중, 포근이에게서 멀면 거래할 수 없다', async () => {
    const m = await newMember('방랑자', 100, { wildflower: 3 });
    const j = await join(m.token);
    await standNearKeeper(j);
    const p = serverPlayer(j);
    for (const space of ['house-sky', 'home:00000000-0000-4000-8000-000000000000']) {
      p.space = space;
      expect(await trade(j, { requestId: randomUUID(), type: 'sell', productId: 'wildflower', quantity: 1 })).toMatchObject({ ok: false, code: 'not_allowed', message: expect.stringContaining('집 안') });
      expect((await open(j)).ok).toBe(false);
    }
    p.space = SHOP_SPACE;
    p.furnitureAction = 'sit';
    expect(await trade(j, { requestId: randomUUID(), type: 'sell', productId: 'wildflower', quantity: 1 })).toMatchObject({ ok: false, code: 'not_allowed' });
    p.furnitureAction = '';
    p.action = 'fishing';
    expect(await trade(j, { requestId: randomUUID(), type: 'sell', productId: 'wildflower', quantity: 1 })).toMatchObject({ ok: false, code: 'not_allowed' });
    p.action = 'idle';
    const v = serverRoom(j).state.villagers.get(SHOP_KEEPER_ID)!;
    p.x = v.x;
    p.z = v.z + SHOP_RANGE + 1.5;
    expect(await trade(j, { requestId: randomUUID(), type: 'buy', productId: 'rug', quantity: 1 })).toMatchObject({ ok: false, code: 'not_allowed', message: expect.stringContaining('가까이') });
    expect(await currency(m.userId)).toBe(100);
    expect(await qty(m.userId, 'wildflower')).toBe(3);
    expect(await owned(m.userId, 'rug')).toBe(0);
    await j.room.leave();
  });

  it('형식이 틀린 거래(소수·0·문자 수량, 잘못된 요청 id)는 처리되지 않는다', async () => {
    const m = await newMember('엉터리', 100, { wildflower: 5 });
    for (const bad of [
      { requestId: randomUUID(), type: 'sell', productId: 'wildflower', quantity: 1.5 },
      { requestId: randomUUID(), type: 'sell', productId: 'wildflower', quantity: 0 },
      { requestId: randomUUID(), type: 'sell', productId: 'wildflower', quantity: '3' },
      { requestId: 'not-a-uuid', type: 'sell', productId: 'wildflower', quantity: 1 },
      { requestId: randomUUID(), type: 'steal', productId: 'wildflower', quantity: 1 },
    ]) {
      const j = await join(m.token);
      await standNearKeeper(j);
      j.room.send(MESSAGE.SHOP_TRADE, bad);
      await sleep(250);
      expect(j.results.filter((r) => r.ok)).toEqual([]);
      if (!j.left) await j.room.leave();
      await sleep(100);
    }
    expect(await qty(m.userId, 'wildflower')).toBe(5);
    expect(await currency(m.userId)).toBe(100);
  });

  it('다른 사람의 거래는 내 값에 영향을 주지 않는다 (두 계정)', async () => {
    const a = await newMember('가나', 50, { mushroom: 2 });
    const b = await newMember('다라', 50, { mushroom: 2 });
    const ja = await join(a.token);
    const jb = await join(b.token);
    await standNearKeeper(ja);
    await standNearKeeper(jb);
    expect(await trade(ja, { requestId: randomUUID(), type: 'sell', productId: 'mushroom', quantity: 2 })).toMatchObject({ ok: true });
    expect(await trade(ja, { requestId: randomUUID(), type: 'buy', productId: 'plant', quantity: 1 })).toMatchObject({ ok: true });
    expect(await currency(a.userId)).toBe(50 + 10 - 30);
    expect(await currency(b.userId)).toBe(50);
    expect(await qty(b.userId, 'mushroom')).toBe(2);
    expect(await owned(b.userId, 'plant')).toBe(0);
    expect(jb.results).toEqual([]);
    await Promise.all([ja.room.leave(), jb.room.leave()]);
  });
});

describe('업데이트 6-1A: 반려동물', () => {
  async function buyPet(j: Joined, msg: Record<string, unknown>): Promise<ShopResultEvent> {
    const before = j.results.length;
    j.room.send(MESSAGE.PET_BUY, msg);
    await until(() => j.results.length > before);
    return j.results[j.results.length - 1];
  }
  const petsNow = async (u: string) =>
    (await pg.query<{ k: string }>('select pet_kind as k from public.owned_pets where user_id = $1 order by 1', [u])).rows.map((r) => r.k);

  it('입장하면 내 반려동물(없음)을 받고, 포근이 곁에서 사면 도토리·목록이 서버 값으로 바뀐다', async () => {
    const m = await newMember('집사', 300);
    const j = await join(m.token);
    expect(j.pets[0]).toEqual({ pets: [], activePet: null });
    await standNearKeeper(j);
    // 가격·userId 를 넣어 보내도 무시된다
    const r = await buyPet(j, { requestId: randomUUID(), kind: 'puppy', price: 1, userId: owner.userId });
    expect(r).toMatchObject({ ok: true, type: 'pet', productId: 'pet_puppy', total: 200, duplicate: false });
    expect(r.ok && r.message).toContain('새 친구가 생겼네');
    await until(() => j.pets.length > 1);
    expect(j.pets.at(-1)).toMatchObject({ pets: [{ kind: 'puppy' }], activePet: 'puppy' });
    expect(j.data.at(-1)?.progress.currency).toBe(100);
    expect(await currency(m.userId)).toBe(100);
    // 도토리가 모자라면 서버(DB)가 거절
    expect(await buyPet(j, { requestId: randomUUID(), kind: 'kitten' })).toMatchObject({ ok: false, code: 'not_enough_currency' });
    // 같은 종류는 다시 못 산다 (도토리가 넉넉해도)
    await pg.query('update public.player_progress set currency = 1000 where user_id = $1', [m.userId]);
    expect(await buyPet(j, { requestId: randomUUID(), kind: 'puppy' })).toMatchObject({ ok: false, code: 'already_owned' });
    expect(await currency(m.userId)).toBe(1000);
    expect(await petsNow(m.userId)).toEqual(['puppy']);
    await j.room.leave();
  });

  it('포근이에게서 멀거나 집 안이면 살 수 없고, 없는 종류·잘못된 요청 id 는 처리되지 않는다', async () => {
    const m = await newMember('멀리', 1000);
    const j = await join(m.token);
    await standNearKeeper(j);
    const p = serverPlayer(j);
    p.x += SHOP_RANGE + 3;
    expect(await buyPet(j, { requestId: randomUUID(), kind: 'chick' })).toMatchObject({ ok: false, code: 'not_allowed' });
    await standNearKeeper(j);
    expect(await buyPet(j, { requestId: randomUUID(), kind: 'dragon' })).toMatchObject({ ok: false, code: 'not_for_sale' });
    j.room.send(MESSAGE.PET_BUY, { requestId: 'not-a-uuid', kind: 'chick' });
    await sleep(250);
    expect(await petsNow(m.userId)).toEqual([]);
    expect(await currency(m.userId)).toBe(1000);
    await j.room.leave();
  });

  it('가방에서 고르기: 가진 것·null 만, 바뀐 값은 같은 사용자의 모든 창에. 다시 들어와도 그대로', async () => {
    const m = await newMember('두창', 1000);
    const a = await join(m.token);
    await standNearKeeper(a);
    expect(await buyPet(a, { requestId: randomUUID(), kind: 'hamster' })).toMatchObject({ ok: true });
    expect(await buyPet(a, { requestId: randomUUID(), kind: 'duckling' })).toMatchObject({ ok: true });
    await until(() => a.pets.at(-1)?.pets.length === 2);
    expect(a.pets.at(-1)?.activePet).toBe('hamster');

    const before = a.pets.length;
    a.room.send(MESSAGE.SET_ACTIVE_PET, { kind: 'duckling' });
    await until(() => a.pets.length > before);
    expect(a.pets.at(-1)?.activePet).toBe('duckling');

    // 가지지 않은 반려동물은 거절 (값 그대로)
    a.room.send(MESSAGE.SET_ACTIVE_PET, { kind: 'kitten' });
    await until(() => a.petResults.length > 0);
    expect(a.petResults.at(-1)).toMatchObject({ ok: false });
    a.room.send(MESSAGE.SET_ACTIVE_PET, { kind: 'dragon' });
    await until(() => a.petResults.length > 1);
    expect(a.petResults.at(-1)).toMatchObject({ ok: false });

    a.room.send(MESSAGE.SET_ACTIVE_PET, { kind: null });
    await until(() => a.pets.at(-1)?.activePet === null);
    await a.room.leave();
    await sleep(150);

    const again = await join(m.token);
    expect(again.pets[0]).toMatchObject({ activePet: null });
    expect(again.pets[0].pets.map((p) => p.kind)).toEqual(['hamster', 'duckling']);
    await again.room.leave();
  });

  it('다른 사람의 반려동물 고르기·구매는 내게 오지 않는다', async () => {
    const a = await newMember('가', 500);
    const b = await newMember('나', 500);
    const ja = await join(a.token);
    const jb = await join(b.token);
    await standNearKeeper(ja);
    const seen = jb.pets.length;
    expect(await buyPet(ja, { requestId: randomUUID(), kind: 'chick' })).toMatchObject({ ok: true });
    await sleep(200);
    expect(jb.pets.length).toBe(seen);
    expect(jb.results).toEqual([]);
    expect(await petsNow(b.userId)).toEqual([]);
    await Promise.all([ja.room.leave(), jb.room.leave()]);
  });

  it('업데이트 6-1B: 데리고 다니는 반려동물은 PlayerState.pet 으로 다른 사람 화면에도 간다 (서버만 바꾼다)', async () => {
    const m = await newMember('산책', 1000);
    const other = await newMember('구경', 0);
    const a = await join(m.token);
    const b = await join(other.token);
    const petOf = (viewer: Joined, who: Joined) => viewer.room.state.players.get(who.room.sessionId)?.pet;
    expect(serverPlayer(a).pet).toBe('');
    await standNearKeeper(a);
    expect(await buyPet(a, { requestId: randomUUID(), kind: 'puppy' })).toMatchObject({ ok: true });
    await until(() => petOf(b, a) === 'puppy');
    expect(petOf(a, a)).toBe('puppy');
    expect(petOf(a, b)).toBe('');

    // 가방에서 바꾸기 / 쉬게 하기 → 모두에게
    expect(await buyPet(a, { requestId: randomUUID(), kind: 'kitten' })).toMatchObject({ ok: true });
    a.room.send(MESSAGE.SET_ACTIVE_PET, { kind: 'kitten' });
    await until(() => petOf(b, a) === 'kitten');
    a.room.send(MESSAGE.SET_ACTIVE_PET, { kind: null });
    await until(() => petOf(b, a) === '');
    // 가지지 않은 종류로는 못 바꾼다
    a.room.send(MESSAGE.SET_ACTIVE_PET, { kind: 'duckling' });
    await until(() => a.petResults.length > 0);
    expect(petOf(b, a)).toBe('');

    // 다시 들어오면 DB 값으로 (서버가 입장할 때 정한다)
    a.room.send(MESSAGE.SET_ACTIVE_PET, { kind: 'puppy' });
    await until(() => petOf(b, a) === 'puppy');
    await a.room.leave();
    await sleep(150);
    const again = await join(m.token);
    await until(() => petOf(b, again) === 'puppy');
    expect(serverPlayer(again).pet).toBe('puppy');
    await Promise.all([again.room.leave(), b.room.leave()]);
  });

  it('업데이트 6-1C: 쓰다듬기 — 같은 공간 사람들이 반응을 받고, 거리·쿨다운·반려동물 유무는 서버가 확인한다', async () => {
    const m = await newMember('주인', 500);
    const f = await newMember('친구', 0);
    const g = await newMember('집안', 0);
    const a = await join(m.token);
    const b = await join(f.token);
    const c = await join(g.token);
    await standNearKeeper(a);
    expect(await buyPet(a, { requestId: randomUUID(), kind: 'hamster' })).toMatchObject({ ok: true });
    await until(() => serverPlayer(a).pet === 'hamster');
    // 친구는 주인 옆, 세 번째 사람은 다른 공간(집 안)
    const pa = serverPlayer(a);
    const pb = serverPlayer(b);
    pb.space = pa.space; // 업데이트 25-C: 주인이 상점 안이라 친구도 상점 안
    pb.x = pa.x + 1;
    pb.z = pa.z;
    serverPlayer(c).space = 'house-sky';

    b.room.send(MESSAGE.PET_INTERACT, { targetSessionId: a.room.sessionId, reaction: 'hop' });
    await until(() => a.reactions.length > 0 && b.reactions.length > 0);
    const r = b.reactions[0];
    expect(r).toMatchObject({ ownerSessionId: a.room.sessionId, kind: 'hamster', bySessionId: b.room.sessionId, byName: '친구' });
    expect(PET_REACTIONS).toContain(r.reaction);
    expect(a.reactions[0]).toEqual(r);
    await sleep(150);
    expect(c.reactions).toEqual([]);

    // 쿨다운 안의 연타는 무시
    b.room.send(MESSAGE.PET_INTERACT, { targetSessionId: a.room.sessionId });
    await sleep(200);
    expect(b.reactions).toHaveLength(1);

    // 멀면 거절
    await sleep(1500);
    pb.x = pa.x + PET_INTERACT_SERVER_RANGE + 1;
    b.room.send(MESSAGE.PET_INTERACT, { targetSessionId: a.room.sessionId });
    await until(() => b.rejected.some((e) => e.action === 'pet'));
    expect(b.reactions).toHaveLength(1);

    // 반려동물이 없는 사람·다른 공간의 반려동물은 대상이 아니다
    pb.x = pa.x + 1;
    a.room.send(MESSAGE.PET_INTERACT, { targetSessionId: b.room.sessionId });
    await until(() => a.rejected.some((e) => e.action === 'pet'));
    c.room.send(MESSAGE.PET_INTERACT, { targetSessionId: a.room.sessionId });
    await until(() => c.rejected.some((e) => e.action === 'pet'));

    // 주인이 자기 반려동물을 쓰다듬어도 된다
    const before = a.reactions.length;
    a.room.send(MESSAGE.PET_INTERACT, { targetSessionId: a.room.sessionId });
    await until(() => a.reactions.length > before);
    expect(a.reactions.at(-1)).toMatchObject({ bySessionId: a.room.sessionId });
    await Promise.all([a.room.leave(), b.room.leave(), c.room.leave()]);
  });
});

describe('업데이트 20-B: 도토리 실용품 (GOODS_BUY)', () => {
  async function goods(j: Joined, msg: Record<string, unknown>): Promise<ShopResultEvent> {
    const before = j.results.length;
    j.room.send(MESSAGE.GOODS_BUY, msg);
    await until(() => j.results.length > before);
    return j.results[j.results.length - 1];
  }

  it('포근이 곁에서 사면 도토리·가방이 서버 값으로 바뀌고, 하루 한도가 있는 숫돌은 남은 개수가 상점 열기에 온다', async () => {
    const m = await newMember('실용품손님', 300);
    const j = await join(m.token);
    await standNearKeeper(j);
    expect(await goods(j, { requestId: randomUUID(), itemId: 'potion_hp', quantity: 2 })).toMatchObject({
      ok: true,
      type: 'goods',
      productId: 'potion_hp',
      quantity: 2,
      unitPrice: 15,
      total: 30,
      duplicate: false,
    });
    expect(await currency(m.userId)).toBe(270);
    expect(await qty(m.userId, 'potion_hp')).toBe(2);
    expect(await goods(j, { requestId: randomUUID(), itemId: 'whetstone', quantity: 2 })).toMatchObject({ ok: true, boughtToday: 2 });
    expect(await goods(j, { requestId: randomUUID(), itemId: 'whetstone', quantity: 2 })).toMatchObject({ ok: false, code: 'daily_limit' });
    expect(await currency(m.userId)).toBe(190);
    expect(await open(j)).toEqual({ ok: true, storage: [], goodsBought: { whetstone: 2 } });
    await j.room.leave();
  });

  it('포근이에게서 멀거나 집·앉은 채·낚시 중이면 못 산다 (도토리 그대로)', async () => {
    const m = await newMember('먼손님', 100);
    const j = await join(m.token);
    await standNearKeeper(j);
    const p = serverPlayer(j);
    p.space = 'house-sky';
    expect(await goods(j, { requestId: randomUUID(), itemId: 'salt', quantity: 1 })).toMatchObject({ ok: false, code: 'not_allowed' });
    p.space = SHOP_SPACE;
    p.furnitureAction = 'sit';
    expect(await goods(j, { requestId: randomUUID(), itemId: 'salt', quantity: 1 })).toMatchObject({ ok: false, code: 'not_allowed' });
    p.furnitureAction = '';
    const v = serverRoom(j).state.villagers.get(SHOP_KEEPER_ID)!;
    p.x = v.x;
    p.z = v.z + SHOP_RANGE + 1.5;
    expect(await goods(j, { requestId: randomUUID(), itemId: 'salt', quantity: 1 })).toMatchObject({ ok: false, code: 'not_allowed', message: expect.stringContaining('가까이') });
    expect(await currency(m.userId)).toBe(100);
    expect(await qty(m.userId, 'salt')).toBe(0);
    await j.room.leave();
  });

  it('가격·합계·한도·userId 를 위조해 보내도 무시된다. 없는 상품·범위 밖 수량·잘못된 요청 id 는 처리되지 않는다', async () => {
    const victim = await newMember('피해자2', 500);
    const m = await newMember('위조범2', 20);
    const j = await join(m.token);
    await standNearKeeper(j);
    const r = await goods(j, { requestId: randomUUID(), itemId: 'potion_mp', quantity: 1, userId: victim.userId, unitPrice: 1, total: 1, dailyMax: 99, grantQuantity: 99, price: 0 });
    expect(r).toMatchObject({ ok: true, unitPrice: 15, total: 15 });
    expect(await currency(m.userId)).toBe(5);
    expect(await qty(m.userId, 'potion_mp')).toBe(1);
    expect(await currency(victim.userId)).toBe(500);
    expect(await goods(j, { requestId: randomUUID(), itemId: 'diamond', quantity: 1 })).toMatchObject({ ok: false });
    // 형식이 틀린 요청은 서버가 처리하지 않는다 (결과가 오지 않는다)
    const before = j.results.length;
    j.room.send(MESSAGE.GOODS_BUY, { requestId: 'nope', itemId: 'salt', quantity: 1 });
    j.room.send(MESSAGE.GOODS_BUY, { requestId: randomUUID(), itemId: 'salt', quantity: 0 });
    j.room.send(MESSAGE.GOODS_BUY, { requestId: randomUUID(), itemId: 'salt', quantity: 11 });
    j.room.send(MESSAGE.GOODS_BUY, { requestId: randomUUID(), itemId: 'salt', quantity: 1.5 });
    await sleep(300);
    expect(j.results.length).toBe(before);
    expect(await currency(m.userId)).toBe(5);
    await j.room.leave();
  });

  it('같은 요청 id 를 다시 보내면 결과만 다시 받고 두 번 사지 않는다', async () => {
    const m = await newMember('두번클릭2', 100);
    const j = await join(m.token);
    await standNearKeeper(j);
    const requestId = randomUUID();
    expect(await goods(j, { requestId, itemId: 'rice_ball', quantity: 2 })).toMatchObject({ ok: true, duplicate: false });
    expect(await goods(j, { requestId, itemId: 'rice_ball', quantity: 2 })).toMatchObject({ ok: true, duplicate: true });
    expect(await currency(m.userId)).toBe(50);
    expect(await qty(m.userId, 'rice_ball')).toBe(2);
    await j.room.leave();
  });
});
