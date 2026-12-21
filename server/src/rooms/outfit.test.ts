/**
 * 업데이트 22-A: 옷·모자 통합 테스트 (실제 서버 + 실제 WebSocket 클라이언트 + 로컬 DB).
 * - 입은 옷이 다른 사람 화면(방 상태)에 보인다 · 다시 접속해도 그대로
 * - 사기는 포근이 곁에서만, 도토리는 DB 가격표대로
 * - 숨바꼭질에서 숨은 사람은 옷을 갈아입어도 다른 사람에게 아무것도 가지 않는다
 * - 업데이트 23-A: 바지 칸이 다른 사람에게 보이고, bottom 없는 예전 메시지는 바지를 그대로 둔다
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

vi.setConfig({ testTimeout: 60_000 });
import { randomUUID } from 'node:crypto';
import { boot, type ColyseusTestServer } from '@colyseus/testing';
import type { Room as ClientRoom } from '@colyseus/sdk';
import type { PGlite } from '@electric-sql/pglite';
import {
  EVENT,
  MESSAGE,
  ROOM_NAME,
  SHOP_KEEPER_ID,
  SHOP_SPACE,
  isCircleBlockedIn,
  hidePavilionGatePoint,
  type HideStateEvent,
  type HideTimings,
  type OutfitResultEvent,
  type OutfitStateEvent,
  type PlayerDataEvent,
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
const TIMINGS: HideTimings = { countMs: 3000, seekMs: 6000, doneMs: 700, minSeekMs: 100 };

let colyseus: ColyseusTestServer;
let pg: PGlite;
let auth: LocalAuth;
let villageId = '';
let userCount = 0;
const everyone: ClientRoom<any, any>[] = [];

async function api(method: string, path: string, token?: string, body?: unknown) {
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, any> };
}

async function until(check: () => boolean, timeout = 6000) {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeout) throw new Error('시간 초과');
    await sleep(15);
  }
}

interface Member {
  userId: string;
  token: string;
  name: string;
}
interface Logged {
  type: string;
  payload: any;
}
interface Joined {
  m: Member;
  room: ClientRoom<any, any>;
  log: Logged[];
  results: SpaceResultEvent[];
}

async function newMember(name: string, currency?: number): Promise<Member> {
  const u = await auth.createUser(`of${++userCount}@test.local`, 'password-1234', name);
  await pg.query('insert into public.village_members (village_id, user_id) values ($1, $2)', [villageId, u.userId]);
  expect((await api('PUT', '/me/character', u.accessToken, { name, species: 'cat', colorId: 'cheese' })).status).toBe(200);
  const m = { userId: u.userId, token: u.accessToken, name };
  if (currency !== undefined) {
    // 첫 입장 때 진행 데이터가 생긴다 → 한 번 들어갔다 나와서 도토리를 맞춘다
    const j = await join(m);
    await j.room.leave();
    await sleep(150);
    await pg.query('update public.player_progress set currency = $2 where user_id = $1', [u.userId, currency]);
  }
  return m;
}

async function join(m: Member): Promise<Joined> {
  colyseus.sdk.auth.token = m.token;
  const room = (await colyseus.sdk.joinOrCreate(ROOM_NAME, { villageId })) as ClientRoom<any, any>;
  const j: Joined = { m, room, log: [], results: [] };
  everyone.push(room);
  let gotData = false;
  for (const t of Object.values(EVENT)) room.onMessage(t, (payload: unknown) => j.log.push({ type: t, payload }));
  room.onMessage(EVENT.PLAYER_DATA, (_: PlayerDataEvent) => (gotData = true));
  room.onMessage(EVENT.SPACE_RESULT, (e: SpaceResultEvent) => j.results.push(e));
  await until(() => room.state?.players !== undefined && gotData);
  return j;
}

const serverRoom = (j: Joined) => colyseus.getRoomById(j.room.roomId) as unknown as VillageRoom;
const serverPlayer = (j: Joined) => serverRoom(j).state.players.get(j.room.sessionId)!;
const seen = (viewer: Joined, who: Joined) => viewer.room.state.players.get(who.room.sessionId);
const events = <T>(j: Joined, type: string) => j.log.filter((l) => l.type === type).map((l) => l.payload as T);

async function result(j: Joined, type: string, body: object): Promise<OutfitResultEvent> {
  const n = events(j, EVENT.OUTFIT_RESULT).length;
  j.room.send(type, body);
  await until(() => events(j, EVENT.OUTFIT_RESULT).length > n);
  return events<OutfitResultEvent>(j, EVENT.OUTFIT_RESULT).at(-1)!;
}

function standNearKeeper(j: Joined) {
  const v = serverRoom(j).state.villagers.get(SHOP_KEEPER_ID)!;
  for (let r = 0.9; r <= 1.8; r += 0.1) {
    for (let a = 0; a < 32; a++) {
      const x = v.x + Math.cos((a / 32) * Math.PI * 2) * r;
      const z = v.z + Math.sin((a / 32) * Math.PI * 2) * r;
      // 업데이트 25-C: 포근이는 상점 안
      if (!isCircleBlockedIn(SHOP_SPACE, x, z, 0.4)) {
        const p = serverPlayer(j);
        p.space = SHOP_SPACE;
        p.x = x;
        p.z = z;
        return;
      }
    }
  }
  throw new Error('포근이 옆 빈자리가 없어요');
}

const acorns = async (userId: string) => (await pg.query<{ c: number }>('select currency as c from public.player_progress where user_id = $1', [userId])).rows[0].c;

beforeAll(async () => {
  const local = await openLocalDatabase();
  pg = local.pg;
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  const services = withDb(createTokenVerifier({ issuer: auth.issuer, keys: auth.keys }), local.db, 'local', auth);
  colyseus = await boot(createGameServer(loadEnv({ NODE_ENV: 'test', LOCAL_SUPABASE: 'true', INVITE_RATE_LIMIT_PER_MINUTE: '1000' }), services));
  VillageRoom.hideSeekTimings = TIMINGS;
  const o = await auth.createUser('ofowner@test.local', 'password-1234', '옷촌장');
  villageId = (await api('POST', '/villages', o.accessToken, { name: '옷 마을' })).body.villageId;
});
afterEach(async () => {
  for (const r of everyone.splice(0)) {
    try {
      await r.leave();
    } catch {
      /* 이미 나감 */
    }
  }
  await sleep(250);
});
afterAll(async () => {
  VillageRoom.hideSeekTimings = undefined;
  await colyseus.shutdown();
});

describe('옷·모자 (실제 서버)', () => {
  it('입장하면 빈 옷과 내 상태가 오고, 무료 옷을 입으면 친구 화면에도 보인다 · 다시 접속해도 그대로', async () => {
    const a = await join(await newMember('모모'));
    const b = await join(await newMember('보보'));
    await until(() => events(a, EVENT.OUTFIT_STATE).length > 0);
    expect(events<OutfitStateEvent>(a, EVENT.OUTFIT_STATE)[0]).toEqual({ outfit: { hat: '', top: '', acc: '', bottom: '' }, owned: [] });
    await until(() => seen(b, a) !== undefined);
    expect(seen(b, a).hat).toBe('');

    const r = await result(a, MESSAGE.OUTFIT_WEAR, { hat: 'straw_hat', top: 'stripe_tee', acc: '' });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    await until(() => seen(b, a)?.hat === 'straw_hat');
    expect(seen(b, a).top).toBe('stripe_tee');
    expect(seen(b, a).acc).toBe('');
    expect(events<OutfitStateEvent>(a, EVENT.OUTFIT_STATE).at(-1)!.outfit).toEqual({ hat: 'straw_hat', top: 'stripe_tee', acc: '', bottom: '' });

    // 다시 접속
    await a.room.leave();
    await sleep(200);
    const a2 = await join(a.m);
    expect(serverPlayer(a2).hat).toBe('straw_hat');
    await until(() => seen(b, a2)?.top === 'stripe_tee');
  });

  it('안 가진 옷·칸이 틀린 옷은 입을 수 없고 아무것도 바뀌지 않는다', async () => {
    const a = await join(await newMember('미미'));
    const r1 = await result(a, MESSAGE.OUTFIT_WEAR, { hat: 'wizard_hat', top: '', acc: '' });
    expect(r1).toMatchObject({ ok: false, code: 'not_owned' });
    const r2 = await result(a, MESSAGE.OUTFIT_WEAR, { hat: 'stripe_tee', top: '', acc: '' });
    expect(r2).toMatchObject({ ok: false, code: 'wrong_slot' });
    expect(serverPlayer(a).hat).toBe('');
  });

  it('옷은 포근이 곁에서만 살 수 있고, 산 옷은 입을 수 있다. 모자라면 도토리가 그대로다', async () => {
    const m = await newMember('도도', 100);
    const a = await join(m);
    // 멀리서는 거절
    const far = await result(a, MESSAGE.OUTFIT_BUY, { requestId: randomUUID(), outfitId: 'ribbon' });
    expect(far).toMatchObject({ ok: false, code: 'too_far' });
    standNearKeeper(a);
    const ok = await result(a, MESSAGE.OUTFIT_BUY, { requestId: randomUUID(), outfitId: 'ribbon' });
    expect(ok.ok, JSON.stringify(ok)).toBe(true);
    expect(await acorns(m.userId)).toBe(70);
    await until(() => events<OutfitStateEvent>(a, EVENT.OUTFIT_STATE).at(-1)!.owned.includes('ribbon'));
    standNearKeeper(a);
    const poor = await result(a, MESSAGE.OUTFIT_BUY, { requestId: randomUUID(), outfitId: 'wizard_hat' });
    expect(poor).toMatchObject({ ok: false, code: 'not_enough_currency' });
    expect(await acorns(m.userId)).toBe(70);
    const wear = await result(a, MESSAGE.OUTFIT_WEAR, { hat: '', top: '', acc: 'ribbon' });
    expect(wear.ok).toBe(true);
    expect(serverPlayer(a).acc).toBe('ribbon');
  });

  it('숨바꼭질에서 숨은 사람의 옷은 다른 사람에게 가지 않는다 (숨은 채 갈아입어도)', async () => {
    const a = await join(await newMember('술래'));
    const b = await join(await newMember('숨은이'));
    const c = await join(await newMember('숨은이둘'));
    for (const j of [a, b, c]) {
      const g = hidePavilionGatePoint();
      const p = serverPlayer(j);
      p.x = g.x;
      p.z = g.z;
      const n = j.results.length;
      j.room.send(MESSAGE.HIDE_ENTER, {});
      await until(() => j.results.length > n);
      expect(j.results.at(-1)!.ok, JSON.stringify(j.results.at(-1))).toBe(true);
    }
    const lastHide = (j: Joined) => events<HideStateEvent>(j, EVENT.HIDE_STATE).at(-1);
    await until(() => [a, b, c].every((j) => lastHide(j)?.participants.length === 3));
    a.room.send(MESSAGE.HIDE_VOLUNTEER, {});
    await until(() => !!lastHide(a)?.volunteer);
    a.room.send(MESSAGE.HIDE_START, {});
    await until(() => lastHide(b)?.phase === 'counting');
    await until(() => seen(a, b) === undefined && seen(a, c) === undefined);

    const logStart = a.log.length;
    await pg.query(`insert into public.owned_outfits (user_id, outfit_id) values ($1, 'devil_tail')`, [b.m.userId]);
    // 숨는 동안 갈아입는다 — 서버에서는 바뀌지만 술래에게는 아무것도 안 간다 (바지 칸도)
    const r = await result(b, MESSAGE.OUTFIT_WEAR, { hat: 'straw_hat', top: '', acc: 'red_scarf', bottom: 'devil_tail' });
    expect(r.ok).toBe(true);
    expect(serverPlayer(b).hat).toBe('straw_hat');
    await sleep(300);
    expect(seen(a, b)).toBeUndefined();
    const aSince = JSON.stringify(a.log.slice(logStart));
    expect(aSince.includes('straw_hat')).toBe(false);
    expect(aSince.includes('red_scarf')).toBe(false);
    expect(serverPlayer(b).bottom).toBe('devil_tail');
    expect(aSince.includes('devil_tail')).toBe(false);
    expect(aSince.includes(b.room.sessionId)).toBe(false);
  });

  it('업데이트 23-A: 바지를 입으면 친구 화면에 보이고, bottom 없는 예전 메시지는 바지를 그대로 둔다', async () => {
    const a = await join(await newMember('꼬리'));
    const b = await join(await newMember('구경'));
    await pg.query(`insert into public.owned_outfits (user_id, outfit_id) values ($1, 'devil_tail')`, [a.m.userId]);
    const r = await result(a, MESSAGE.OUTFIT_WEAR, { hat: '', top: '', acc: '', bottom: 'devil_tail' });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    await until(() => seen(b, a)?.bottom === 'devil_tail');
    // 예전 화면: bottom 없이 모자만 바꿈 → 바지 유지
    const old = await result(a, MESSAGE.OUTFIT_WEAR, { hat: 'straw_hat', top: '', acc: '' });
    expect(old.ok).toBe(true);
    await until(() => seen(b, a)?.hat === 'straw_hat');
    expect(seen(b, a).bottom).toBe('devil_tail');
    // 바지 칸에 모자는 못 입는다
    expect(await result(a, MESSAGE.OUTFIT_WEAR, { hat: '', top: '', acc: '', bottom: 'straw_hat' })).toMatchObject({ ok: false, code: 'wrong_slot' });
    // 다시 접속해도 바지 그대로
    await a.room.leave();
    await sleep(200);
    const a2 = await join(a.m);
    expect(serverPlayer(a2).bottom).toBe('devil_tail');
  });
});
