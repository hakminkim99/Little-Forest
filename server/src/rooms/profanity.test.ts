/**
 * 업데이트 23-B 통합 테스트 — 욕 거르기.
 * 실제 서버 + 실제 마이그레이션 SQL(PGlite) + 실제 WebSocket 클라이언트.
 * 거를 말은 목록에서 꺼내 쓴다 (이 파일에 직접 적지 않는다).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { boot, type ColyseusTestServer } from '@colyseus/testing';
import type { Room as ClientRoom } from '@colyseus/sdk';
import type { PGlite } from '@electric-sql/pglite';
import {
  BAD_NAME_TEXT,
  EVENT,
  MESSAGE,
  PETS,
  PROFANITY_REPLACEMENTS,
  ROOM_NAME,
  SAFE_NAME,
  type MyPetsEvent,
  type PetCareResultEvent,
  type PlayerDataEvent,
  type SocialEvent,
} from '@little-forest/shared';
import { createGameServer } from '../app';
import { createTokenVerifier } from '../auth/tokenVerifier';
import { loadEnv } from '../config/env';
import { openLocalDatabase } from '../db/pgliteDb';
import { createLocalAuth, type LocalAuth } from '../dev/localAuth';
import { KO_PARTS } from '../safety/profanityWords';
import { withDb } from '../services';

const BAD = KO_PARTS[0]!;
const [B1, B2] = Array.from(BAD);
const isWord = (s: string) => (PROFANITY_REPLACEMENTS as readonly string[]).includes(s);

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

/** 마을 구성원 (가방·반려동물 선택) */
async function newMember(name: string, pet?: { kind: string; nickname?: string }) {
  const u = await auth.createUser(`swear${++userCount}@test.local`, 'password-1234', name);
  await pg.query('insert into public.village_members (village_id, user_id) values ($1, $2)', [villageId, u.userId]);
  expect((await api('PUT', '/me/character', u.accessToken, { name, species: 'cat', colorId: 'cheese' })).status).toBe(200);
  await pg.query('insert into public.player_progress (user_id, currency) values ($1, 0) on conflict (user_id) do nothing', [u.userId]);
  if (pet) {
    await pg.query('insert into public.owned_pets (user_id, pet_kind, nickname) values ($1, $2, $3)', [u.userId, pet.kind, pet.nickname ?? null]);
    await pg.query('update public.player_progress set active_pet = $2 where user_id = $1', [u.userId, pet.kind]);
  }
  return { token: u.accessToken, userId: u.userId };
}

interface Joined {
  room: ClientRoom<any, any>;
  social: SocialEvent[];
  care: PetCareResultEvent[];
  data: PlayerDataEvent[];
  pets: MyPetsEvent[];
}

async function join(token: string): Promise<Joined> {
  colyseus.sdk.auth.token = token;
  const room = (await colyseus.sdk.joinOrCreate(ROOM_NAME, { villageId })) as ClientRoom<any, any>;
  const j: Joined = { room, social: [], care: [], data: [], pets: [] };
  room.onMessage(EVENT.SOCIAL, (e: SocialEvent) => j.social.push(e));
  room.onMessage(EVENT.PET_CARE_RESULT, (e: PetCareResultEvent) => j.care.push(e));
  room.onMessage(EVENT.PLAYER_DATA, (e: PlayerDataEvent) => j.data.push(e));
  room.onMessage(EVENT.MY_PETS, (e: MyPetsEvent) => j.pets.push(e));
  room.onMessage('*', () => undefined);
  await until(() => room.state?.players !== undefined && j.data.length > 0 && j.pets.length > 0);
  return j;
}

const chats = (j: Joined) => j.social.filter((e) => e.kind === 'chat') as Array<SocialEvent & { text: string }>;

beforeAll(async () => {
  const local = await openLocalDatabase();
  pg = local.pg;
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  const services = withDb(createTokenVerifier({ issuer: auth.issuer, keys: auth.keys }), local.db, 'local', auth);
  colyseus = await boot(createGameServer(loadEnv({ NODE_ENV: 'test', LOCAL_SUPABASE: 'true', INVITE_RATE_LIMIT_PER_MINUTE: '1000' }), services));
  const o = await auth.createUser('swear-owner@test.local', 'password-1234', '촌장');
  owner = { token: o.accessToken, userId: o.userId };
  villageId = (await api('POST', '/villages', owner.token, { name: '고운말 마을' })).body.villageId;
  await api('PUT', '/me/character', owner.token, { name: '촌장', species: 'bear', colorId: 'honey' });
});

afterAll(async () => {
  await colyseus.shutdown();
});

describe('채팅', () => {
  it('욕이 든 채팅은 모든 사람에게 같은 숲 낱말로 보이고, 평범한 채팅은 그대로', async () => {
    const a = await join((await newMember('말순')).token);
    const b = await join((await newMember('말돌')).token);
    a.room.send(MESSAGE.CHAT, { text: `야 ${B1} ${B2} 진짜` });
    await until(() => chats(a).length > 0 && chats(b).length > 0);
    const seenA = chats(a)[0]!.text;
    const seenB = chats(b)[0]!.text;
    expect(seenA).toBe(seenB);
    expect(seenA).not.toContain(B1 + B2);
    const m = /^야 (.+) 진짜$/.exec(seenA);
    expect(m && isWord(m[1]!)).toBe(true);

    await new Promise((r) => setTimeout(r, 500));
    a.room.send(MESSAGE.CHAT, { text: '안녕 오늘 날씨 좋다' });
    await until(() => chats(b).length > 1);
    expect(chats(b)[1]!.text).toBe('안녕 오늘 날씨 좋다');
    await Promise.all([a.room.leave(), b.room.leave()]);
  });
});

describe('이름', () => {
  it('욕이 든 캐릭터 이름은 거절, 평범한 이름은 저장', async () => {
    const m = await newMember('이름표');
    const bad = await api('PUT', '/me/character', m.token, { name: `${BAD}왕`, species: 'cat', colorId: 'cheese' });
    expect(bad.status).toBe(400);
    expect(bad.body).toMatchObject({ code: 'bad_name', error: BAD_NAME_TEXT });
    const row = await pg.query<{ n: string }>('select character_name as n from public.profiles where id = $1', [m.userId]);
    expect(row.rows[0]!.n).toBe('이름표');
    expect((await api('PUT', '/me/character', m.token, { name: '새이름', species: 'cat', colorId: 'cheese' })).status).toBe(200);
  });

  it('욕이 든 마을 이름은 거절', async () => {
    const r = await api('PATCH', `/villages/${villageId}`, owner.token, { name: `${BAD} 마을`, settings: {} });
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('bad_name');
  });

  it('욕이 든 반려동물 이름은 거절 (아무것도 저장 안 함)', async () => {
    const m = await newMember('주인', { kind: 'puppy' });
    const a = await join(m.token);
    a.room.send(MESSAGE.PET_RENAME, { kind: 'puppy', name: `${BAD}이` });
    await until(() => a.care.length > 0);
    expect(a.care[0]).toMatchObject({ ok: false, action: 'rename', message: BAD_NAME_TEXT });
    const row = await pg.query<{ n: string | null }>('select nickname as n from public.owned_pets where user_id = $1', [m.userId]);
    expect(row.rows[0]!.n).toBeNull();
    await a.room.leave();
  });

  it('이미 저장된 욕 이름은 다른 사람에게 "숲 친구"·종류 이름으로 보인다', async () => {
    const m = await newMember('예전이', { kind: 'puppy', nickname: `${BAD}` });
    await pg.query('update public.profiles set character_name = $2 where id = $1', [m.userId, `${BAD}왕`]);
    const a = await join(m.token);
    const b = await join((await newMember('구경꾼')).token);
    await until(() => b.room.state.players.get(a.room.sessionId) !== undefined);
    await until(() => b.room.state.players.get(a.room.sessionId)?.petName === PETS.puppy.name);
    expect(b.room.state.players.get(a.room.sessionId)?.name).toBe(SAFE_NAME);
    await Promise.all([a.room.leave(), b.room.leave()]);
  });
});
