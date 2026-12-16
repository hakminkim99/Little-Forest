/**
 * 업데이트 19-A 통합 테스트 — 반려동물 돌봄 (간식 · 이름 · 친밀도).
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
  PET_REACTIONS,
  ROOM_NAME,
  petTouchReactions,
  type MyPetsEvent,
  type PetCareResultEvent,
  type PetKind,
  type PetReactionEvent,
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
  rejected: RejectedEvent[];
}

async function join(token: string): Promise<Joined> {
  colyseus.sdk.auth.token = token;
  const room = (await colyseus.sdk.joinOrCreate(ROOM_NAME, { villageId })) as ClientRoom<any, any>;
  const j: Joined = { room, data: [], pets: [], care: [], reactions: [], rejected: [] };
  room.onMessage(EVENT.PLAYER_DATA, (e: PlayerDataEvent) => j.data.push(e));
  room.onMessage(EVENT.MY_PETS, (e: MyPetsEvent) => j.pets.push(e));
  room.onMessage(EVENT.PET_CARE_RESULT, (e: PetCareResultEvent) => j.care.push(e));
  room.onMessage(EVENT.PET_REACTION, (e: PetReactionEvent) => j.reactions.push(e));
  room.onMessage(EVENT.REJECTED, (e: RejectedEvent) => j.rejected.push(e));
  room.onMessage('*', () => undefined);
  await until(() => room.state?.players !== undefined && j.data.length > 0 && j.pets.length > 0);
  return j;
}

const serverRoom = (j: Joined) => colyseus.getRoomById(j.room.roomId) as unknown as VillageRoom;
const serverPlayer = (j: Joined) => serverRoom(j).state.players.get(j.room.sessionId)!;
const internals = (j: Joined) => serverRoom(j) as unknown as { lastPetAt: Map<string, number>; petCare: { lastFeed: Map<string, number>; lastRename: Map<string, number> } };
/** 쿨다운을 건너뛴다 (시간을 기다리지 않으려고) */
const resetCooldowns = (j: Joined) => {
  internals(j).lastPetAt.clear();
  internals(j).petCare.lastFeed.clear();
  internals(j).petCare.lastRename.clear();
};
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
const feed = (j: Joined, itemId: string, requestId: string = randomUUID()) => care(j, MESSAGE.PET_FEED, { requestId, itemId });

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

describe('간식 주기', () => {
  it('좋아하는 간식: 가방 1개 줄고, 친밀도·오늘 간식 수가 오르고, 같은 공간 사람에게만 반응이 보인다', async () => {
    const m = await newMember('주인', { apple: 3 }, [{ kind: 'puppy' }]);
    const f = await newMember('친구');
    const g = await newMember('집안');
    const a = await join(m.token);
    const b = await join(f.token);
    const c = await join(g.token);
    serverPlayer(c).space = 'house-sky';

    const r = await feed(a, 'apple');
    expect(r).toMatchObject({ ok: true, action: 'feed' });
    expect(r.message).toContain('사과');
    expect(r.message).toContain('좋아해요');
    expect(await qty(m.userId, 'apple')).toBe(2);
    await until(() => lastPets(a).pets[0].affinity === 4);
    expect(lastPets(a).pets[0]).toMatchObject({ kind: 'puppy', affinity: 4, treatsToday: 1 });
    await until(() => a.data[a.data.length - 1].progress.inventory.find((i) => i.itemId === 'apple')?.quantity === 2);
    // 같은 공간(마을)의 친구와 나는 반응을 받고, 집 안의 사람은 못 본다
    await until(() => a.reactions.length > 0 && b.reactions.length > 0);
    expect(a.reactions[0]).toMatchObject({ ownerSessionId: a.room.sessionId, kind: 'puppy', reaction: 'love' });
    expect(b.reactions[0]).toEqual(a.reactions[0]);
    await sleep(150);
    expect(c.reactions).toEqual([]);
    await Promise.all([a.room.leave(), b.room.leave(), c.room.leave()]);
  });

  it('보통 간식은 작은 반응(eat) 과 작은 점수', async () => {
    const m = await newMember('주인', { raspberry: 1 }, [{ kind: 'puppy' }]);
    const a = await join(m.token);
    expect(await feed(a, 'raspberry')).toMatchObject({ ok: true });
    await until(() => a.reactions.length > 0);
    expect(a.reactions[0].reaction).toBe('eat');
    await until(() => lastPets(a).pets[0].affinity === 2);
    await a.room.leave();
  });

  it('거절: 반려동물이 없을 때·간식이 아닐 때·별로 좋아하지 않을 때·가방에 없을 때 — 아무것도 바뀌지 않는다', async () => {
    const none = await newMember('빈손', { apple: 1 });
    const a0 = await join(none.token);
    expect(await feed(a0, 'apple')).toMatchObject({ ok: false, message: expect.stringContaining('반려동물') });
    expect(await qty(none.userId, 'apple')).toBe(1);
    await a0.room.leave();

    const m = await newMember('주인', { lemon: 2, sunflower: 1 }, [{ kind: 'puppy' }]);
    const a = await join(m.token);
    expect(await feed(a, 'lemon')).toMatchObject({ ok: false, message: '그건 간식이 아니에요.' });
    resetCooldowns(a);
    expect(await feed(a, 'sunflower')).toMatchObject({ ok: false, message: '강아지는 그건 별로 안 좋아해요.' });
    resetCooldowns(a);
    expect(await feed(a, 'apple')).toMatchObject({ ok: false, message: '가방에 사과가 없어요.' });
    expect(await qty(m.userId, 'lemon')).toBe(2);
    expect(await qty(m.userId, 'sunflower')).toBe(1);
    expect((await dbPet(m.userId, 'puppy')).affinity).toBe(0);
    expect(a.reactions).toEqual([]);
    await a.room.leave();
  });

  it('쿨다운: 바로 다시 주면 거절하고 간식은 한 번만 줄어든다', async () => {
    const m = await newMember('주인', { apple: 3 }, [{ kind: 'puppy' }]);
    const a = await join(m.token);
    expect(await feed(a, 'apple')).toMatchObject({ ok: true });
    expect(await feed(a, 'apple')).toMatchObject({ ok: false, message: '조금만 천천히 주세요~' });
    expect(await qty(m.userId, 'apple')).toBe(2);
    await a.room.leave();
  });

  it('같은 요청 id 를 다시 보내면 한 번만 줄고 "벌써 줬어요"', async () => {
    const m = await newMember('주인', { apple: 3 }, [{ kind: 'puppy' }]);
    const a = await join(m.token);
    const request = randomUUID();
    expect(await feed(a, 'apple', request)).toMatchObject({ ok: true });
    resetCooldowns(a);
    expect(await feed(a, 'apple', request)).toMatchObject({ ok: true, duplicate: true, message: '벌써 줬어요. 😋' });
    expect(await qty(m.userId, 'apple')).toBe(2);
    expect((await dbPet(m.userId, 'puppy')).affinity).toBe(4);
    await a.room.leave();
  });

  it('하루 한도(5): 이미 5번 줬으면 거절하고 간식도 친밀도도 그대로', async () => {
    const m = await newMember('주인', { apple: 5 }, [{ kind: 'puppy', affinity: 20 }]);
    await pg.query(`insert into public.pet_care_daily (user_id, pet_kind, day, treats, gain) values ($1, 'puppy', (now() at time zone 'Asia/Seoul')::date, 5, 20)`, [m.userId]);
    const a = await join(m.token);
    expect(lastPets(a).pets[0]).toMatchObject({ treatsToday: 5, affinity: 20 });
    expect(await feed(a, 'apple')).toMatchObject({ ok: false, message: expect.stringContaining('배가 불러요') });
    expect(await qty(m.userId, 'apple')).toBe(5);
    expect((await dbPet(m.userId, 'puppy')).affinity).toBe(20);
    await a.room.leave();
  });

  it('기절 중이면 줄 수 없다', async () => {
    const m = await newMember('주인', { apple: 1 }, [{ kind: 'puppy' }]);
    const a = await join(m.token);
    serverPlayer(a).hp = 0;
    expect(await feed(a, 'apple')).toMatchObject({ ok: false });
    expect(await qty(m.userId, 'apple')).toBe(1);
    await a.room.leave();
  });

  it('클라가 점수·좋아함을 보내도 읽지 않는다 (서버가 표로 정한다)', async () => {
    const m = await newMember('주인', { peach: 2 }, [{ kind: 'puppy' }]);
    const a = await join(m.token);
    // 강아지에게 복숭아는 "보통"(+2). 클라가 gain 99 를 보내도 무시
    expect(await care(a, MESSAGE.PET_FEED, { requestId: randomUUID(), itemId: 'peach', gain: 99, taste: 'love', userId: 'x' })).toMatchObject({ ok: true });
    await until(() => lastPets(a).pets[0].affinity === 2);
    expect((await dbPet(m.userId, 'puppy')).affinity).toBe(2);
    await a.room.leave();
  });

  it('친밀도 단계가 오르면 알림과 하트 샤워', async () => {
    const m = await newMember('주인', { apple: 1 }, [{ kind: 'puppy', affinity: 17 }]);
    const a = await join(m.token);
    const r = await feed(a, 'apple'); // +4 → 21 (♥2)
    expect(r).toMatchObject({ ok: true, levelUp: 2 });
    await until(() => a.reactions.length > 0);
    expect(a.reactions[0].reaction).toBe('shower');
    await a.room.leave();
  });
});

describe('이름', () => {
  it('짓고 나면 모든 사람의 화면 상태(petName)에 보이고, 다시 접속해도 그대로, 비우면 사라진다', async () => {
    const m = await newMember('주인', {}, [{ kind: 'hamster' }]);
    const f = await newMember('친구');
    const a = await join(m.token);
    const b = await join(f.token);
    expect(b.room.state.players.get(a.room.sessionId)?.petName).toBe('');
    expect(await care(a, MESSAGE.PET_RENAME, { kind: 'hamster', name: '  밤톨  ' })).toMatchObject({ ok: true, action: 'rename' });
    await until(() => b.room.state.players.get(a.room.sessionId)?.petName === '밤톨');
    expect(lastPets(a).pets[0].nickname).toBe('밤톨');
    expect((await dbPet(m.userId, 'hamster')).nickname).toBe('밤톨');

    await a.room.leave();
    await sleep(150);
    const again = await join(m.token);
    expect(again.room.state.players.get(again.room.sessionId)?.petName).toBe('밤톨');
    await until(() => b.room.state.players.get(again.room.sessionId)?.petName === '밤톨');

    resetCooldowns(again);
    expect(await care(again, MESSAGE.PET_RENAME, { kind: 'hamster', name: '' })).toMatchObject({ ok: true });
    await until(() => b.room.state.players.get(again.room.sessionId)?.petName === '');
    expect((await dbPet(m.userId, 'hamster')).nickname).toBeNull();
    await Promise.all([again.room.leave(), b.room.leave()]);
  });

  it('이상한 이름(길이·글자·제어 문자)·가지지 않은 반려동물은 거절하고 이름은 그대로', async () => {
    const m = await newMember('주인', {}, [{ kind: 'puppy', nickname: '몽이' }]);
    const a = await join(m.token);
    expect(serverPlayer(a).petName).toBe('몽이');
    for (const name of ['가나다라마바사아자차카', '<b>몽</b>', '몽\u0007이', '몽​이']) {
      resetCooldowns(a);
      expect(await care(a, MESSAGE.PET_RENAME, { kind: 'puppy', name }), name).toMatchObject({ ok: false });
    }
    resetCooldowns(a);
    expect(await care(a, MESSAGE.PET_RENAME, { kind: 'kitten', name: '냥이' })).toMatchObject({ ok: false });
    expect((await dbPet(m.userId, 'puppy')).nickname).toBe('몽이');
    expect(serverPlayer(a).petName).toBe('몽이');
    await a.room.leave();
  });

  it('이름 바꾸기 쿨다운 (10초)', async () => {
    const m = await newMember('주인', {}, [{ kind: 'puppy' }]);
    const a = await join(m.token);
    expect(await care(a, MESSAGE.PET_RENAME, { kind: 'puppy', name: '하나' })).toMatchObject({ ok: true });
    expect(await care(a, MESSAGE.PET_RENAME, { kind: 'puppy', name: '둘' })).toMatchObject({ ok: false, message: '이름은 조금 있다가 다시 바꿀 수 있어요.' });
    expect((await dbPet(m.userId, 'puppy')).nickname).toBe('하나');
    await a.room.leave();
  });

  it('데리고 다니는 반려동물을 바꾸면 이름표도 그 반려동물 것으로 바뀐다. 쉬게 하면 비어 있다', async () => {
    const m = await newMember('주인', {}, [
      { kind: 'puppy', nickname: '몽이' },
      { kind: 'kitten', nickname: '냥이' },
      { kind: 'chick' },
    ]);
    const f = await newMember('친구');
    const a = await join(m.token);
    const b = await join(f.token);
    const nameOf = () => b.room.state.players.get(a.room.sessionId)?.petName;
    await until(() => nameOf() === '몽이');
    a.room.send(MESSAGE.SET_ACTIVE_PET, { kind: 'kitten' });
    await until(() => nameOf() === '냥이');
    a.room.send(MESSAGE.SET_ACTIVE_PET, { kind: 'chick' });
    await until(() => nameOf() === '' && b.room.state.players.get(a.room.sessionId)?.pet === 'chick');
    a.room.send(MESSAGE.SET_ACTIVE_PET, { kind: null });
    await until(() => b.room.state.players.get(a.room.sessionId)?.pet === '');
    expect(nameOf()).toBe('');
    await Promise.all([a.room.leave(), b.room.leave()]);
  });
});

describe('쓰다듬기와 친밀도', () => {
  it('내 반려동물을 쓰다듬으면 친밀도가 +1 씩 오르고 하루 10 점에서 멈춘다 (더 쓰다듬어도 반응은 나온다)', async () => {
    const m = await newMember('주인', {}, [{ kind: 'puppy' }]);
    const a = await join(m.token);
    for (let i = 1; i <= 10; i++) {
      resetCooldowns(a);
      a.room.send(MESSAGE.PET_INTERACT, { targetSessionId: a.room.sessionId });
      await until(() => a.reactions.length >= i);
      await until(() => (lastPets(a).pets[0].affinity ?? 0) === Math.min(i, 10));
    }
    expect(lastPets(a).pets[0]).toMatchObject({ affinity: 10, touchToday: 10 });
    resetCooldowns(a);
    a.room.send(MESSAGE.PET_INTERACT, { targetSessionId: a.room.sessionId });
    await until(() => a.reactions.length >= 11);
    await sleep(200);
    expect((await dbPet(m.userId, 'puppy')).affinity).toBe(10);
    for (const r of a.reactions) expect(petTouchReactions(1)).toContain(r.reaction);
    await a.room.leave();
  });

  it('단계가 오르면 알림(touch)과 하트 샤워', async () => {
    const m = await newMember('주인', {}, [{ kind: 'kitten', affinity: 19 }]);
    const a = await join(m.token);
    a.room.send(MESSAGE.PET_INTERACT, { targetSessionId: a.room.sessionId });
    await until(() => a.care.length > 0);
    expect(a.care[0]).toMatchObject({ ok: true, action: 'touch', levelUp: 2 });
    await until(() => a.reactions.some((r) => r.reaction === 'shower'));
    expect((await dbPet(m.userId, 'kitten')).affinity).toBe(20);
    await a.room.leave();
  });

  it('친밀도 ♥5 에서는 새 반응이 나올 수 있고, 간식 전용 반응(eat·love)은 나오지 않는다', async () => {
    const m = await newMember('주인', {}, [{ kind: 'duckling', affinity: 300 }]);
    const a = await join(m.token);
    for (let i = 1; i <= 24; i++) {
      resetCooldowns(a);
      a.room.send(MESSAGE.PET_INTERACT, { targetSessionId: a.room.sessionId });
      await until(() => a.reactions.length >= i);
    }
    const allowed = petTouchReactions(5);
    for (const r of a.reactions) expect(allowed).toContain(r.reaction);
    expect(a.reactions.some((r) => !(PET_REACTIONS as readonly string[]).includes(r.reaction))).toBe(true);
    await a.room.leave();
  });

  it('남의 반려동물을 쓰다듬으면 기본 반응만 나오고 누구의 친밀도도 오르지 않는다', async () => {
    const m = await newMember('주인', {}, [{ kind: 'hamster', affinity: 300 }]);
    const f = await newMember('친구', {}, [{ kind: 'puppy' }]);
    const a = await join(m.token);
    const b = await join(f.token);
    const pa = serverPlayer(a);
    const pb = serverPlayer(b);
    pb.x = pa.x + 1;
    pb.z = pa.z;
    for (let i = 1; i <= 8; i++) {
      resetCooldowns(b);
      b.room.send(MESSAGE.PET_INTERACT, { targetSessionId: a.room.sessionId });
      await until(() => b.reactions.length >= i);
    }
    for (const r of b.reactions) expect(PET_REACTIONS as readonly string[]).toContain(r.reaction);
    await sleep(200);
    expect((await dbPet(m.userId, 'hamster')).affinity).toBe(300);
    expect((await dbPet(f.userId, 'puppy')).affinity).toBe(0);
    await Promise.all([a.room.leave(), b.room.leave()]);
  });
});

describe('다른 기능에 영향이 없다', () => {
  it('반려동물이 없는 사람의 PET_INTERACT·간식은 예전처럼 조용히 거절된다', async () => {
    const m = await newMember('빈손', { apple: 1 });
    const a = await join(m.token);
    a.room.send(MESSAGE.PET_INTERACT, { targetSessionId: a.room.sessionId });
    await until(() => a.rejected.some((e) => e.action === 'pet'));
    await a.room.leave();
  });
});
