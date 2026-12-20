/**
 * 내 개인 집 요청 (개인 집 시스템 2단계) — 실제 서버 + 실제 WebSocket 클라이언트, DB 는 로컬 PGlite.
 * 확인: 소유자는 서버가 인증한 사용자, 답은 요청한 사람에게만, 방 상태(schema)에는 들어가지 않음.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { boot, type ColyseusTestServer } from '@colyseus/testing';
import type { Room as ClientRoom } from '@colyseus/sdk';
import type { PGlite } from '@electric-sql/pglite';
import { DEFAULT_HOME_TEMPLATE_ID, EVENT, MESSAGE, ROOM_NAME, getHomeTemplate, type MyHomeEvent, type PlayerDataEvent } from '@little-forest/shared';
import { createGameServer } from '../app';
import { createTokenVerifier } from '../auth/tokenVerifier';
import { loadEnv } from '../config/env';
import { openLocalDatabase } from '../db/pgliteDb';
import { createLocalAuth, type LocalAuth } from '../dev/localAuth';
import { withDb } from '../services';

const BASE = 'http://localhost:2568';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let colyseus: ColyseusTestServer;
let pg: PGlite;
let auth: LocalAuth;
let villageId = '';
let count = 0;
const template = getHomeTemplate(DEFAULT_HOME_TEMPLATE_ID)!;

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
  const u = await auth.createUser(`myhome${++count}@test.local`, 'password-1234', name);
  await pg.query('insert into public.village_members (village_id, user_id) values ($1, $2)', [villageId, u.userId]);
  expect((await api('PUT', '/me/character', u.accessToken, { name, species: 'rabbit', colorId: 'snow' })).status).toBe(200);
  return { userId: u.userId, token: u.accessToken };
}

interface Joined {
  room: ClientRoom<any, any>;
  homes: MyHomeEvent[];
}

async function join(m: Member): Promise<Joined> {
  colyseus.sdk.auth.token = m.token;
  const room = (await colyseus.sdk.joinOrCreate(ROOM_NAME, { villageId })) as ClientRoom<any, any>;
  const j: Joined = { room, homes: [] };
  let gotData = false;
  room.onMessage(EVENT.PLAYER_DATA, (_: PlayerDataEvent) => (gotData = true));
  room.onMessage(EVENT.MY_HOME, (e: MyHomeEvent) => j.homes.push(e));
  for (const t of [EVENT.VILLAGE_INFO, EVENT.SOCIAL_HISTORY, EVENT.SOCIAL, EVENT.GATHER_STATE, EVENT.SAVE_STATUS, EVENT.REJECTED]) room.onMessage(t, () => undefined);
  await until(() => room.state?.players !== undefined && gotData);
  return j;
}

async function ask(j: Joined, payload: unknown = {}): Promise<MyHomeEvent> {
  const n = j.homes.length;
  j.room.send(MESSAGE.GET_MY_HOME, payload);
  await until(() => j.homes.length > n);
  return j.homes[j.homes.length - 1];
}

const homeIdOf = async (userId: string) =>
  (await pg.query<{ id: string }>('select id from public.personal_homes where owner_id = $1', [userId])).rows.map((r) => r.id);

beforeAll(async () => {
  const local = await openLocalDatabase();
  pg = local.pg;
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  const services = withDb(createTokenVerifier({ issuer: auth.issuer, keys: auth.keys }), local.db, 'local', auth);
  colyseus = await boot(createGameServer(loadEnv({ NODE_ENV: 'test', LOCAL_SUPABASE: 'true', INVITE_RATE_LIMIT_PER_MINUTE: '1000' }), services));
  const o = await auth.createUser('myhomeowner@test.local', 'password-1234', '집주인촌장');
  villageId = (await api('POST', '/villages', o.accessToken, { name: '내 집 마을' })).body.villageId;
});
afterAll(async () => {
  await colyseus.shutdown();
});

describe('내 개인 집 요청 (실제 서버)', () => {
  it('처음 요청하면 내 집이 만들어져 나에게만 온다 — 같은 마을 친구에게는 가지 않고, 방 상태에도 없다', async () => {
    const a = await join(await newMember('집주인'));
    const b = await join(await newMember('이웃'));
    const r = await ask(a);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.created).toBe(true);
    expect(r.home.template).toBe('cozy-basic');
    expect(r.home.revision).toBe(0);
    expect(r.home.furniture).toHaveLength(template.furniture.length);
    expect(r.home).not.toHaveProperty('ownerId');
    await sleep(300);
    expect(b.homes).toHaveLength(0);
    // 방 상태(모두에게 동기화되는 schema)에는 개인 집 정보가 없다
    const stateJson = JSON.stringify(b.room.state.toJSON());
    expect(stateJson).not.toContain(r.home.homeId);
    expect(stateJson).not.toContain(r.home.furniture[0].id);
    // gatherDepleted (Stage 5-1) 는 공용 채집 장소 id 만, monsters (업데이트 8-3A) 는 모험의 숲 몬스터만,
    // bugs (업데이트 22-C) 는 마을 곤충(자리·종류)만 담는다 — 개인 집 정보가 아니다
    expect(Object.keys(b.room.state.toJSON()).sort()).toEqual(['bugs', 'decorations', 'garden', 'gatherDepleted', 'monsters', 'players', 'villagers'].sort());
    await Promise.all([a.room.leave(), b.room.leave()]);
  });

  it('다시 요청하면 같은 집 (created=false), 집은 한 채', async () => {
    const m = await newMember('다시');
    const a = await join(m);
    const first = await ask(a);
    await sleep(2100);
    const second = await ask(a);
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(second.created).toBe(false);
    expect(second.home.homeId).toBe(first.home.homeId);
    expect(await homeIdOf(m.userId)).toEqual([first.home.homeId]);
    await a.room.leave();
  });

  it('메시지에 다른 사람의 userId·ownerId·homeId 를 넣어도 무시하고 내 집만 준다', async () => {
    const victim = await newMember('피해자');
    const v = await join(victim);
    const vh = await ask(v);
    if (!vh.ok) throw new Error('생성 실패');
    const m = await newMember('꾀돌이');
    const a = await join(m);
    const r = await ask(a, { userId: victim.userId, ownerId: victim.userId, homeId: vh.home.homeId });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.home.homeId).not.toBe(vh.home.homeId);
    expect(await homeIdOf(m.userId)).toEqual([r.home.homeId]);
    expect(await homeIdOf(victim.userId)).toEqual([vh.home.homeId]);
    await Promise.all([a.room.leave(), v.room.leave()]);
  });

  it('요청을 몰아 보내도 집은 한 채, DB 는 한 번만 부르고 나머지는 무시·거절된다', async () => {
    const m = await newMember('연타');
    const a = await join(m);
    for (let i = 0; i < 6; i++) a.room.send(MESSAGE.GET_MY_HOME, {});
    await until(() => a.homes.some((e) => e.ok));
    await sleep(400);
    expect(a.homes.filter((e) => e.ok)).toHaveLength(1);
    expect(a.homes.filter((e) => !e.ok).every((e) => !e.ok && e.reason === '잠시 후에 다시 해 주세요.')).toBe(true);
    expect(await homeIdOf(m.userId)).toHaveLength(1);
    await a.room.leave();
  });

  it('두 사용자의 집 id·가구 id 는 서로 다르다', async () => {
    const a = await join(await newMember('가'));
    const b = await join(await newMember('나'));
    const ra = await ask(a);
    const rb = await ask(b);
    if (!ra.ok || !rb.ok) throw new Error('생성 실패');
    expect(ra.home.homeId).not.toBe(rb.home.homeId);
    const ids = new Set(ra.home.furniture.map((f) => f.id));
    expect(rb.home.furniture.some((f) => ids.has(f.id))).toBe(false);
    await Promise.all([a.room.leave(), b.room.leave()]);
  });

  it('로그인하지 않았거나 마을 구성원이 아니면 방에 들어올 수 없어 요청 자체를 못 한다', async () => {
    colyseus.sdk.auth.token = '';
    await expect(colyseus.sdk.joinOrCreate(ROOM_NAME, { villageId })).rejects.toThrow();
    const stranger = await auth.createUser('stranger-home@test.local', 'password-1234', '나그네');
    colyseus.sdk.auth.token = stranger.accessToken;
    await expect(colyseus.sdk.joinOrCreate(ROOM_NAME, { villageId })).rejects.toThrow();
    expect(await homeIdOf(stranger.userId)).toHaveLength(0);
  });
});
