/**
 * 업데이트 19-B 통합 테스트 — 반려동물 보물 찾기 · 공놀이.
 * 실제 서버 + 실제 마이그레이션 SQL(PGlite) + 실제 WebSocket 클라이언트.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { boot, type ColyseusTestServer } from '@colyseus/testing';
import type { Room as ClientRoom } from '@colyseus/sdk';
import type { PGlite } from '@electric-sql/pglite';
import {
  EVENT,
  MESSAGE,
  PET_REACTIONS,
  ROOM_NAME,
  petTouchReactions,
  type MyPetsEvent,
  type PetCareResultEvent,
  type PetKind,
  type PetReactionEvent,
  type PetTreasureEvent,
  type PlayerDataEvent,
  type RejectedEvent,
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

interface PetSeed {
  kind: PetKind;
  nickname?: string;
  affinity?: number;
}

/** 마을 구성원 + 가방 + 반려동물 (첫 번째를 데리고 다닌다) */
async function newMember(name: string, items: Record<string, number> = {}, pets: PetSeed[] = []) {
  const u = await auth.createUser(`care${++userCount}@test.local`, 'password-1234', name);
  await pg.query('insert into public.village_members (village_id, user_id) values ($1, $2)', [villageId, u.userId]);
  expect((await api('PUT', '/me/character', u.accessToken, { name, species: 'cat', colorId: 'cheese' })).status).toBe(200);
  await pg.query(
    'insert into public.player_progress (user_id, currency) values ($1, 0) on conflict (user_id) do update set currency = excluded.currency',
    [u.userId],
  );
  for (const p of pets) {
    await pg.query('insert into public.owned_pets (user_id, pet_kind, nickname, affinity) values ($1, $2, $3, $4)', [u.userId, p.kind, p.nickname ?? null, p.affinity ?? 0]);
  }
  if (pets.length) await pg.query('update public.player_progress set active_pet = $2 where user_id = $1', [u.userId, pets[0].kind]);
  for (const [item, q] of Object.entries(items)) {
    await pg.query('insert into public.inventory_items (user_id, item_id, quantity) values ($1, $2, $3)', [u.userId, item, q]);
  }
  return { token: u.accessToken, userId: u.userId };
}

interface Joined {
  room: ClientRoom<any, any>;
  data: PlayerDataEvent[];
  pets: MyPetsEvent[];
  care: PetCareResultEvent[];
  reactions: PetReactionEvent[];
  treasure: PetTreasureEvent[];
  rejected: RejectedEvent[];
}

async function join(token: string): Promise<Joined> {
  colyseus.sdk.auth.token = token;
  const room = (await colyseus.sdk.joinOrCreate(ROOM_NAME, { villageId })) as ClientRoom<any, any>;
  const j: Joined = { room, data: [], pets: [], care: [], reactions: [], treasure: [], rejected: [] };
  room.onMessage(EVENT.PLAYER_DATA, (e: PlayerDataEvent) => j.data.push(e));
  room.onMessage(EVENT.MY_PETS, (e: MyPetsEvent) => j.pets.push(e));
  room.onMessage(EVENT.PET_CARE_RESULT, (e: PetCareResultEvent) => j.care.push(e));
  room.onMessage(EVENT.PET_REACTION, (e: PetReactionEvent) => j.reactions.push(e));
  room.onMessage(EVENT.PET_TREASURE, (e: PetTreasureEvent) => j.treasure.push(e));
  room.onMessage(EVENT.REJECTED, (e: RejectedEvent) => j.rejected.push(e));
  room.onMessage('*', () => undefined);
  await until(() => room.state?.players !== undefined && j.data.length > 0 && j.pets.length > 0);
  return j;
}

const serverRoom = (j: Joined) => colyseus.getRoomById(j.room.roomId) as unknown as VillageRoom;
const serverPlayer = (j: Joined) => serverRoom(j).state.players.get(j.room.sessionId)!;
interface TreasureInternals {
  petCare: { lastPlay: Map<string, number> };
  petTreasure: { walk: Map<string, { walked: number; spot: { id: string; kind: string; x: number; z: number; expiresAt: number } | null }>; onTick(s: string, p: unknown, dx: number, dz: number): void; found: Map<string, number> };
}
const internals = (j: Joined) => serverRoom(j) as unknown as TreasureInternals;
/** 공놀이 쿨다운을 건너뛴다 (시간을 기다리지 않으려고) */
const resetCooldowns = (j: Joined) => internals(j).petCare.lastPlay.clear();
/** 주인이 마을에서 80 걸은 것으로 친다 (틱마다 2씩, 한 번에 큰 이동은 순간이동으로 보고 세지 않는다). random 은 0 (항상 발견) */
function walk80(j: Joined) {
  const spy = vi.spyOn(Math, 'random').mockReturnValue(0);
  try {
    for (let i = 0; i < 40; i++) internals(j).petTreasure.onTick(j.room.sessionId, serverPlayer(j), 2, 0);
  } finally {
    spy.mockRestore();
  }
}
const spotOf = (j: Joined) => internals(j).petTreasure.walk.get(j.room.sessionId)?.spot ?? null;
const lastPets = (j: Joined) => j.pets[j.pets.length - 1];
const qty = async (u: string, item: string) =>
  (await pg.query<{ q: number }>('select quantity as q from public.inventory_items where user_id = $1 and item_id = $2', [u, item])).rows[0]?.q ?? 0;
const dbPet = async (u: string, kind: PetKind) =>
  (await pg.query<{ affinity: number; nickname: string | null }>('select affinity, nickname from public.owned_pets where user_id = $1 and pet_kind = $2', [u, kind])).rows[0];

/** 돌봄 요청을 보내고 결과를 기다린다 */
async function care(j: Joined, type: string, msg: unknown): Promise<PetCareResultEvent> {
  const before = j.care.length;
  j.room.send(type, msg);
  await until(() => j.care.length > before);
  return j.care[j.care.length - 1];
}

beforeAll(async () => {
  const local = await openLocalDatabase();
  pg = local.pg;
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  const services = withDb(createTokenVerifier({ issuer: auth.issuer, keys: auth.keys }), local.db, 'local', auth);
  colyseus = await boot(createGameServer(loadEnv({ NODE_ENV: 'test', LOCAL_SUPABASE: 'true', INVITE_RATE_LIMIT_PER_MINUTE: '1000' }), services));
  const o = await auth.createUser('care-owner@test.local', 'password-1234', '촌장');
  owner = { token: o.accessToken, userId: o.userId };
  villageId = (await api('POST', '/villages', owner.token, { name: '돌봄 마을' })).body.villageId;
  await api('PUT', '/me/character', owner.token, { name: '촌장', species: 'bear', colorId: 'honey' });
});

afterAll(async () => {
  await colyseus.shutdown();
});


const claim = (j: Joined, spotId: string, extra: Record<string, unknown> = {}, requestId: string = randomUUID()) =>
  care(j, MESSAGE.PET_TREASURE_CLAIM, { requestId, spotId, ...extra });
const acorns = async (u: string) => (await pg.query<{ c: number }>('select currency as c from public.player_progress where user_id = $1', [u])).rows[0].c;

describe('보물 발견', () => {
  it('마을에서 80 걸으면 주인 앞에 보물 자리가 생기고, 주인에게만 알려 주며 같은 공간에는 땅 파기 반응이 간다', async () => {
    const m = await newMember('주인', {}, [{ kind: 'puppy' }]);
    const f = await newMember('친구');
    const g = await newMember('집안');
    const a = await join(m.token);
    const b = await join(f.token);
    const c = await join(g.token);
    serverPlayer(c).space = 'house-sky';

    walk80(a);
    await until(() => a.treasure.length > 0 && b.reactions.length > 0);
    const spot = spotOf(a)!;
    expect(spot).toBeTruthy();
    expect(a.treasure[0]).toMatchObject({ spotId: spot.id, x: spot.x, z: spot.z });
    expect(a.treasure[0].expiresAt - Date.now()).toBeGreaterThan(55000);
    expect(Math.hypot(spot.x - serverPlayer(a).x, spot.z - serverPlayer(a).z)).toBeLessThanOrEqual(2.2);
    expect(b.reactions[0]).toMatchObject({ ownerSessionId: a.room.sessionId, reaction: 'dig' });
    await sleep(150);
    expect(b.treasure).toEqual([]);
    expect(c.reactions).toEqual([]);
    expect(c.treasure).toEqual([]);
    await Promise.all([a.room.leave(), b.room.leave(), c.room.leave()]);
  });

  it('80 이 되기 전에는 발견하지 않고, 한 사람에 하나만 생긴다', async () => {
    const m = await newMember('주인', {}, [{ kind: 'puppy' }]);
    const a = await join(m.token);
    for (let i = 0; i < 39; i++) internals(a).petTreasure.onTick(a.room.sessionId, serverPlayer(a), 2, 0);
    internals(a).petTreasure.onTick(a.room.sessionId, serverPlayer(a), 1, 0);
    expect(spotOf(a)).toBeNull();
    walk80(a);
    const first = spotOf(a)!;
    expect(first).toBeTruthy();
    walk80(a);
    expect(spotOf(a)!.id).toBe(first.id);
    await a.room.leave();
  });

  it('집·광산 같은 마을 밖에서는 걸어도 발견하지 않고, 반려동물이 없어도 없다', async () => {
    const m = await newMember('주인', {}, [{ kind: 'puppy' }]);
    const a = await join(m.token);
    serverPlayer(a).space = 'house-sky';
    walk80(a);
    expect(spotOf(a)).toBeNull();
    serverPlayer(a).space = '';
    serverPlayer(a).pet = '';
    walk80(a);
    expect(spotOf(a)).toBeNull();
    await a.room.leave();
  });

  it('확률이 맞지 않으면 발견하지 않는다', async () => {
    const m = await newMember('주인', {}, [{ kind: 'puppy' }]);
    const a = await join(m.token);
    const spy = vi.spyOn(Math, 'random').mockReturnValue(0.99);
    for (let i = 0; i < 40; i++) internals(a).petTreasure.onTick(a.room.sessionId, serverPlayer(a), 2, 0);
    spy.mockRestore();
    expect(spotOf(a)).toBeNull();
    await a.room.leave();
  });
});

describe('보물 줍기', () => {
  it('내 보물을 주우면 서버가 뽑은 보상이 들어오고 친밀도·오늘 줍기 수가 오른다', async () => {
    const m = await newMember('주인', {}, [{ kind: 'puppy' }]);
    const a = await join(m.token);
    walk80(a);
    const spot = spotOf(a)!;
    // 주인이 보물 가까이에 있다
    const r = await claim(a, spot.id);
    expect(r).toMatchObject({ ok: true, action: 'treasure' });
    expect(r.message).toContain('찾았어요');
    await until(() => lastPets(a).pets[0].digsToday === 1);
    expect(lastPets(a).pets[0].affinity).toBe(3);
    expect(spotOf(a)).toBeNull();
    const got = (await acorns(m.userId)) - 0;
    const bag = await pg.query('select item_id from public.inventory_items where user_id = $1', [m.userId]);
    expect(got > 0 || bag.rows.length > 0).toBe(true);
    await a.room.leave();
  });

  it('클라가 보상·좌표·친밀도를 같이 보내도 읽지 않는다 (보상은 서버가 정한다)', async () => {
    const m = await newMember('주인', {}, [{ kind: 'puppy' }]);
    const a = await join(m.token);
    walk80(a);
    const spot = spotOf(a)!;
    const spy = vi.spyOn(Math, 'random').mockReturnValue(0); // 서버의 보상: 도토리 10
    const r = await claim(a, spot.id, { reward: { items: [{ itemId: 'clover', quantity: 9 }], currency: 999 }, currency: 999, x: 0, z: 0, gain: 9999 });
    spy.mockRestore();
    expect(r.ok).toBe(true);
    expect(await acorns(m.userId)).toBe(10);
    expect(await qty(m.userId, 'clover')).toBe(0);
    expect(await dbPet(m.userId, 'puppy')).toMatchObject({ affinity: 3 });
    await a.room.leave();
  });

  it('남의 보물·없는 보물·이미 주운 보물은 거절한다', async () => {
    const m = await newMember('주인', {}, [{ kind: 'puppy' }]);
    const f = await newMember('친구', {}, [{ kind: 'chick' }]);
    const a = await join(m.token);
    const b = await join(f.token);
    walk80(a);
    const spot = spotOf(a)!;
    // 친구가 주인의 보물 id 로 주우려 해도 안 된다
    expect(await claim(b, spot.id)).toMatchObject({ ok: false });
    expect(await acorns(f.userId)).toBe(0);
    expect(await claim(a, randomUUID())).toMatchObject({ ok: false });
    expect(spotOf(a)).not.toBeNull();
    expect(await claim(a, spot.id)).toMatchObject({ ok: true });
    expect(await claim(a, spot.id)).toMatchObject({ ok: false });
    await Promise.all([a.room.leave(), b.room.leave()]);
  });

  it('60초가 지나면 조용히 사라지고, 그래도 한도는 깎이지 않는다', async () => {
    const m = await newMember('주인', {}, [{ kind: 'puppy' }]);
    const a = await join(m.token);
    walk80(a);
    const spot = spotOf(a)!;
    spot.expiresAt = Date.now() - 1;
    expect(await claim(a, spot.id)).toMatchObject({ ok: false, message: expect.stringContaining('사라졌') });
    expect(spotOf(a)).toBeNull();
    expect(await dbPet(m.userId, 'puppy')).toMatchObject({ affinity: 0 });
    expect((await pg.query('select 1 from public.pet_care_daily where user_id = $1', [m.userId])).rows).toHaveLength(0);
    await a.room.leave();
  });

  it('멀리 떨어져 있으면 거절하고 보물은 그대로 남는다. 집 안에서도 못 줍는다', async () => {
    const m = await newMember('주인', {}, [{ kind: 'puppy' }]);
    const a = await join(m.token);
    walk80(a);
    const spot = spotOf(a)!;
    const p = serverPlayer(a);
    const { x, z } = p;
    p.x = spot.x + 15;
    p.z = spot.z;
    expect(await claim(a, spot.id)).toMatchObject({ ok: false, message: expect.stringContaining('가까이') });
    p.x = x;
    p.z = z;
    p.space = 'house-sky';
    expect(await claim(a, spot.id)).toMatchObject({ ok: false });
    p.space = '';
    expect(spotOf(a)).not.toBeNull();
    expect(await acorns(m.userId)).toBe(0);
    await a.room.leave();
  });

  it('하루 한도(♥1 = 3)를 채우면 "더 못 찾을 것 같아요" — 아무것도 바뀌지 않고, 발견도 더 이어지지 않는다', async () => {
    const m = await newMember('주인', {}, [{ kind: 'puppy' }]);
    const a = await join(m.token);
    for (let i = 0; i < 3; i++) {
      walk80(a);
      expect(await claim(a, spotOf(a)!.id)).toMatchObject({ ok: true });
    }
    const accorns = await acorns(m.userId);
    const aff = (await dbPet(m.userId, 'puppy')).affinity;
    // 한도를 넘겨 발견된 보물(발견 상한 = 한도 + 2)은 주우려 하면 거절된다
    walk80(a);
    const extra = spotOf(a)!;
    expect(await claim(a, extra.id)).toMatchObject({ ok: false, message: expect.stringContaining('더 못 찾') });
    expect(spotOf(a)).toBeNull();
    expect(await acorns(m.userId)).toBe(accorns);
    expect((await dbPet(m.userId, 'puppy')).affinity).toBe(aff);
    await a.room.leave();
  });

  it('같은 요청 id 를 다시 보내면 한 번만 들어온다', async () => {
    const m = await newMember('주인', {}, [{ kind: 'puppy' }]);
    const a = await join(m.token);
    walk80(a);
    const spot = spotOf(a)!;
    const request = randomUUID();
    const spy = vi.spyOn(Math, 'random').mockReturnValue(0);
    expect(await claim(a, spot.id, {}, request)).toMatchObject({ ok: true });
    spy.mockRestore();
    // 보물은 사라졌다 — 같은 요청을 다시 보내도 아무것도 더 들어오지 않는다
    await claim(a, spot.id, {}, request);
    expect(await acorns(m.userId)).toBe(10);
    await a.room.leave();
  });
});

describe('공놀이', () => {
  it('공을 던지면 같은 공간 사람들에게 같은 seed 의 fetch 반응이 가고, 친밀도 +2', async () => {
    const m = await newMember('주인', {}, [{ kind: 'puppy' }]);
    const f = await newMember('친구');
    const g = await newMember('집안');
    const a = await join(m.token);
    const b = await join(f.token);
    const c = await join(g.token);
    serverPlayer(c).space = 'house-sky';
    a.room.send(MESSAGE.PET_PLAY, { requestId: randomUUID() });
    await until(() => a.reactions.length > 0 && b.reactions.length > 0);
    expect(a.reactions[0]).toMatchObject({ ownerSessionId: a.room.sessionId, kind: 'puppy', reaction: 'fetch' });
    expect(typeof a.reactions[0].seed).toBe('number');
    expect(b.reactions[0].seed).toBe(a.reactions[0].seed);
    await until(() => lastPets(a).pets[0].affinity === 2);
    expect(lastPets(a).pets[0]).toMatchObject({ playsToday: 2 });
    await sleep(150);
    expect(c.reactions).toEqual([]);
    await Promise.all([a.room.leave(), b.room.leave(), c.room.leave()]);
  });

  it('쿨다운(6초) 안에 다시 던지면 거절하고 친밀도는 그대로', async () => {
    const m = await newMember('주인', {}, [{ kind: 'puppy' }]);
    const a = await join(m.token);
    a.room.send(MESSAGE.PET_PLAY, { requestId: randomUUID() });
    await until(() => a.reactions.length === 1);
    const r = await care(a, MESSAGE.PET_PLAY, { requestId: randomUUID() });
    expect(r).toMatchObject({ ok: false, action: 'play' });
    await sleep(100);
    expect(a.reactions).toHaveLength(1);
    await a.room.leave();
  });

  it('하루 한도(10점) 뒤에도 놀 수는 있고 점수만 오르지 않는다', async () => {
    const m = await newMember('주인', {}, [{ kind: 'puppy' }]);
    const a = await join(m.token);
    for (let i = 0; i < 5; i++) {
      resetCooldowns(a);
      a.room.send(MESSAGE.PET_PLAY, { requestId: randomUUID() });
      await until(() => a.reactions.length === i + 1);
      await until(() => (lastPets(a).pets[0].playsToday ?? 0) === (i + 1) * 2);
    }
    expect((await dbPet(m.userId, 'puppy')).affinity).toBe(10);
    resetCooldowns(a);
    a.room.send(MESSAGE.PET_PLAY, { requestId: randomUUID() });
    await until(() => a.reactions.length === 6);
    await sleep(200);
    expect((await dbPet(m.userId, 'puppy')).affinity).toBe(10);
    await a.room.leave();
  });

  it('반려동물이 없거나 기절 중이면 거절된다', async () => {
    const none = await newMember('빈손');
    const a0 = await join(none.token);
    expect(await care(a0, MESSAGE.PET_PLAY, { requestId: randomUUID() })).toMatchObject({ ok: false, action: 'play' });
    expect(a0.reactions).toEqual([]);
    await a0.room.leave();
    const m = await newMember('주인', {}, [{ kind: 'puppy' }]);
    const a = await join(m.token);
    serverPlayer(a).hp = 0;
    expect(await care(a, MESSAGE.PET_PLAY, { requestId: randomUUID() })).toMatchObject({ ok: false });
    expect(a.reactions).toEqual([]);
    await a.room.leave();
  });
});
