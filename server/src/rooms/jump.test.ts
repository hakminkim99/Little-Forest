/**
 * 업데이트 3단계 통합 테스트 — 점프.
 * 실제 서버 + 실제 WebSocket 클라이언트로 점프 승인·쿨다운·동기화를 확인한다.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { boot, type ColyseusTestServer } from '@colyseus/testing';
import type { Room as ClientRoom } from '@colyseus/sdk';
import type { PGlite } from '@electric-sql/pglite';
import { EVENT, JUMP_COOLDOWN_MS, MESSAGE, ROOM_NAME, type PlayerDataEvent, type RejectedEvent } from '@little-forest/shared';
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

let ownerToken = '';
async function newMember(name: string) {
  const u = await auth.createUser(`jump${++userCount}@test.local`, 'password-1234', name);
  await pg.query('insert into public.village_members (village_id, user_id) values ($1, $2)', [villageId, u.userId]);
  expect((await api('PUT', '/me/character', u.accessToken, { name, species: 'rabbit', colorId: 'snow' })).status).toBe(200);
  return u.accessToken;
}

interface Joined {
  room: ClientRoom<any, any>;
  rejected: RejectedEvent[];
}

async function join(token: string): Promise<Joined> {
  colyseus.sdk.auth.token = token;
  const room = (await colyseus.sdk.joinOrCreate(ROOM_NAME, { villageId })) as ClientRoom<any, any>;
  const j: Joined = { room, rejected: [] };
  let gotData = false;
  room.onMessage(EVENT.PLAYER_DATA, (_: PlayerDataEvent) => (gotData = true));
  room.onMessage(EVENT.REJECTED, (e: RejectedEvent) => j.rejected.push(e));
  for (const t of [EVENT.VILLAGE_INFO, EVENT.SOCIAL_HISTORY, EVENT.SOCIAL, EVENT.GATHER_STATE]) room.onMessage(t, () => undefined);
  await until(() => room.state?.players !== undefined && gotData);
  return j;
}

const seqOf = (viewer: Joined, who: Joined) => viewer.room.state.players.get(who.room.sessionId)?.jumpSeq as number | undefined;
const serverRoom = (j: Joined) => colyseus.getRoomById(j.room.roomId) as unknown as VillageRoom;

beforeAll(async () => {
  const local = await openLocalDatabase();
  pg = local.pg;
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  const services = withDb(createTokenVerifier({ issuer: auth.issuer, keys: auth.keys }), local.db, 'local', auth);
  colyseus = await boot(createGameServer(loadEnv({ NODE_ENV: 'test', LOCAL_SUPABASE: 'true', INVITE_RATE_LIMIT_PER_MINUTE: '1000' }), services));
  const o = await auth.createUser('jumpowner@test.local', 'password-1234', '점프촌장');
  ownerToken = o.accessToken;
  villageId = (await api('POST', '/villages', ownerToken, { name: '점프 마을' })).body.villageId;
  await api('PUT', '/me/character', ownerToken, { name: '점프촌장', species: 'bear', colorId: 'honey' });
});
afterAll(async () => {
  await colyseus.shutdown();
});

describe('점프 (서버 승인)', () => {
  it('처음 들어오면 jumpSeq 는 0, 점프하면 1 이 되어 다른 사람에게도 보인다 (위치는 그대로)', async () => {
    const a = await join(await newMember('깡총이'));
    const b = await join(ownerToken);
    expect(seqOf(a, a)).toBe(0);
    const before = { x: a.room.state.players.get(a.room.sessionId).x, z: a.room.state.players.get(a.room.sessionId).z };
    a.room.send(MESSAGE.JUMP, {});
    await until(() => seqOf(b, a) === 1);
    expect(seqOf(a, a)).toBe(1);
    const after = a.room.state.players.get(a.room.sessionId);
    expect(after.x).toBe(before.x);
    expect(after.z).toBe(before.z);
    expect(a.rejected).toHaveLength(0);
    await Promise.all([a.room.leave(), b.room.leave()]);
    await sleep(150);
  });

  it('착지 전에 다시 보내면 거절(REJECTED jump)되고, 착지 후에는 다시 승인된다', async () => {
    const a = await join(await newMember('통통이'));
    a.room.send(MESSAGE.JUMP, {});
    await until(() => seqOf(a, a) === 1);
    a.room.send(MESSAGE.JUMP, {});
    await until(() => a.rejected.length === 1);
    expect(a.rejected[0].action).toBe('jump');
    expect(seqOf(a, a)).toBe(1);
    await sleep(JUMP_COOLDOWN_MS + 50);
    a.room.send(MESSAGE.JUMP, {});
    await until(() => seqOf(a, a) === 2);
    await a.room.leave();
    await sleep(150);
  });

  it('점프 요청을 마구 보내도 착지 한 번에 한 번만 승인된다', async () => {
    const a = await join(await newMember('폴짝이'));
    for (let i = 0; i < 40; i++) a.room.send(MESSAGE.JUMP, {});
    await sleep(300);
    expect(seqOf(a, a)).toBe(1);
    await a.room.leave();
    await sleep(150);
  });

  it('클라가 높이·시간을 함께 보내도 무시하고, 낚시 중에는 거절한다', async () => {
    const a = await join(await newMember('낚시꾼'));
    a.room.send(MESSAGE.JUMP, { height: 99, durationMs: 1, jumpSeq: 50 });
    await until(() => seqOf(a, a) === 1);
    await sleep(JUMP_COOLDOWN_MS + 50);
    // 서버 쪽 상태를 낚시 중으로 만든다 (실제 낚시 흐름은 activities.test 에서 확인)
    serverRoom(a).state.players.get(a.room.sessionId)!.action = 'fishing';
    a.room.send(MESSAGE.JUMP, {});
    await until(() => a.rejected.length === 1);
    expect(seqOf(a, a)).toBe(1);
    await a.room.leave();
    await sleep(150);
  });

  it('나중에 들어온 사람은 지금까지의 jumpSeq 를 그대로 받는다 (지난 점프는 값으로만 보이고 새 점프로 오지 않음)', async () => {
    const a = await join(await newMember('먼저온이'));
    a.room.send(MESSAGE.JUMP, {});
    await until(() => seqOf(a, a) === 1);
    const b = await join(ownerToken);
    expect(seqOf(b, a)).toBe(1);
    await Promise.all([a.room.leave(), b.room.leave()]);
    await sleep(150);
  });
});
