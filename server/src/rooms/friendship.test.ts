/**
 * 업데이트 26-B 주민 친밀도 통합 테스트.
 * 실제 서버 + 실제 마이그레이션 SQL(PGlite) + 실제 WebSocket 클라이언트.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { boot, type ColyseusTestServer } from '@colyseus/testing';
import type { Room as ClientRoom } from '@colyseus/sdk';
import type { PGlite } from '@electric-sql/pglite';
import {
  EVENT,
  FRIEND_TALK,
  FRIEND_TEXT,
  MESSAGE,
  ROOM_NAME,
  dailyKey,
  isCircleBlockedIn,
  pickDailyBoard,
  villagerSpace,
  type CollectionStateEvent,
  type FriendshipStateEvent,
  type PlayerDataEvent,
  type VillagerGiftResultEvent,
  type VillagerId,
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

async function api(method: string, path: string, token: string, body: unknown) {
  const res = await fetch(`${BASE}/api${path}`, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
  return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, any> };
}
async function until(check: () => boolean, timeout = 5000) {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeout) throw new Error('시간 초과');
    await sleep(20);
  }
}

async function newMember(items: Record<string, number> = {}, points: Partial<Record<VillagerId, number>> = {}) {
  const name = `친구${++userCount}`;
  const u = await auth.createUser(`fr${userCount}@test.local`, 'password-1234', name);
  await pg.query('insert into public.village_members (village_id, user_id) values ($1, $2)', [villageId, u.userId]);
  expect((await api('PUT', '/me/character', u.accessToken, { name, species: 'cat', colorId: 'cheese' })).status).toBe(200);
  await pg.query('insert into public.player_progress (user_id, currency) values ($1, 0) on conflict (user_id) do update set currency = 0', [u.userId]);
  for (const [item, q] of Object.entries(items)) await pg.query('insert into public.inventory_items (user_id, item_id, quantity) values ($1, $2, $3)', [u.userId, item, q]);
  for (const [v, p] of Object.entries(points)) {
    await pg.query('insert into public.villager_friendship (user_id, village_id, villager_id, visits, points) values ($1, $2, $3, 5, $4)', [u.userId, villageId, v, p]);
  }
  return { token: u.accessToken, userId: u.userId, name };
}

interface Joined {
  room: ClientRoom<any, any>;
  data: PlayerDataEvent[];
  talks: VillagerTalkEvent[];
  states: FriendshipStateEvent[];
  gifts: VillagerGiftResultEvent[];
  collections: CollectionStateEvent[];
  results: { ok: boolean }[];
}
async function join(token: string): Promise<Joined> {
  colyseus.sdk.auth.token = token;
  const room = (await colyseus.sdk.joinOrCreate(ROOM_NAME, { villageId })) as ClientRoom<any, any>;
  const j: Joined = { room, data: [], talks: [], states: [], gifts: [], collections: [], results: [] };
  room.onMessage(EVENT.PLAYER_DATA, (e: PlayerDataEvent) => j.data.push(e));
  room.onMessage(EVENT.VILLAGER_TALK, (e: VillagerTalkEvent) => j.talks.push(e));
  room.onMessage(EVENT.FRIENDSHIP_STATE, (e: FriendshipStateEvent) => j.states.push(e));
  room.onMessage(EVENT.VILLAGER_GIFT_RESULT, (e: VillagerGiftResultEvent) => j.gifts.push(e));
  room.onMessage(EVENT.COLLECTION_STATE, (e: CollectionStateEvent) => j.collections.push(e));
  room.onMessage(EVENT.QUEST_RESULT, (e: { ok: boolean }) => j.results.push(e));
  room.onMessage(EVENT.DAILY_RESULT, (e: { ok: boolean }) => j.results.push(e));
  room.onMessage('*', () => undefined);
  await until(() => room.state?.players !== undefined && j.data.length > 0 && j.states.length > 0 && j.collections.length > 0);
  return j;
}
const serverRoom = (j: Joined) => colyseus.getRoomById(j.room.roomId) as unknown as VillageRoom;
const last = <T>(list: T[]): T => list[list.length - 1];
const friend = (j: Joined, id: VillagerId) => last(j.states).villagers.find((v) => v.villagerId === id);
const bag = (j: Joined, item: string) => last(j.data).progress.inventory.find((i) => i.itemId === item)?.quantity ?? 0;

function standBy(j: Joined, id: string, space = villagerSpace(id)) {
  const v = serverRoom(j).state.villagers.get(id)!;
  const p = serverRoom(j).state.players.get(j.room.sessionId)!;
  for (let r = 0.9; r <= 1.8; r += 0.1) {
    for (let a = 0; a < 32; a++) {
      const x = v.x + Math.cos((a / 32) * Math.PI * 2) * r;
      const z = v.z + Math.sin((a / 32) * Math.PI * 2) * r;
      if (isCircleBlockedIn(villagerSpace(id), x, z, 0.4)) continue;
      Object.assign(p, { space, x, z });
      return;
    }
  }
  throw new Error('설 자리가 없음');
}
async function talk(j: Joined, villagerId: VillagerId) {
  standBy(j, villagerId);
  const n = j.talks.length;
  j.room.send(MESSAGE.TALK, { villagerId, hour: 14 });
  await until(() => j.talks.length > n);
  return last(j.talks);
}
async function gift(j: Joined, villagerId: VillagerId, itemId: string, requestId: string = randomUUID()) {
  const n = j.gifts.length;
  j.room.send(MESSAGE.VILLAGER_GIFT, { requestId, villagerId, itemId });
  await until(() => j.gifts.length > n);
  return last(j.gifts);
}

beforeAll(async () => {
  const local = await openLocalDatabase();
  pg = local.pg;
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  const services = withDb(createTokenVerifier({ issuer: auth.issuer, keys: auth.keys }), local.db, 'local', auth);
  colyseus = await boot(createGameServer(loadEnv({ NODE_ENV: 'test', LOCAL_SUPABASE: 'true', INVITE_RATE_LIMIT_PER_MINUTE: '1000' }), services));
  const o = await auth.createUser('friend-room-owner@test.local', 'password-1234', '촌장');
  villageId = (await api('POST', '/villages', o.accessToken, { name: '친구 마을' })).body.villageId;
});
afterAll(async () => {
  await colyseus.shutdown();
});
beforeEach(() => vi.restoreAllMocks());

describe('이야기', () => {
  it('오늘 첫 이야기에 +2, 그 뒤로는 오르지 않고 DB 도 다시 부르지 않는다', async () => {
    const m = await newMember();
    const j = await join(m.token);
    expect(last(j.states).villagers).toEqual([]);
    const first = await talk(j, 'momo');
    expect(first).toMatchObject({ visits: 1, gift: { currency: 30 }, friend: { gained: 2, unlocked: [] } });
    expect(friend(j, 'momo')).toMatchObject({ points: 2, talkDay: dailyKey(Date.now()) });
    const spy = vi.spyOn(VillageRoom.friendshipRepo!, 'talk');
    expect((await talk(j, 'momo')).friend).toBeUndefined();
    expect(spy).not.toHaveBeenCalled();
    await j.room.leave();
  });

  it('밀린 단계 보상을 한꺼번에 받고(♥2~5), 새 대사와 칭호가 바로 나온다. 다음엔 다시 주지 않는다', async () => {
    const m = await newMember({}, { momo: 199 });
    const j = await join(m.token);
    const t = await talk(j, 'momo');
    expect(t.friend?.gained).toBe(2);
    expect(t.friend?.unlocked.map((u) => u.level)).toEqual([2, 3, 4, 5]);
    expect(t.friend?.unlocked[3]).toEqual({ level: 5, reward: { items: [], currency: 50 }, titleId: 'friend_momo' });
    const fill = (l: string) => l.replaceAll('{name}', m.name);
    expect(FRIEND_TALK.momo.greets.map(fill)).toContain(t.lines[0]);
    expect(t.lines).toContain(fill(FRIEND_TALK.momo.story[0]));
    await until(() => last(j.data).progress.currency === 50 && last(j.collections).activeTitle === 'friend_momo');
    expect([bag(j, 'daisy'), bag(j, 'carrot_seed')]).toEqual([3, 2]);
    expect((await talk(j, 'momo')).friend).toBeUndefined();
    expect(last(j.data).progress.currency).toBe(50);
    await j.room.leave();
  });

  it('친밀도 저장이 실패해도 대화와 첫 선물은 예전처럼 된다', async () => {
    const m = await newMember();
    const j = await join(m.token);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(VillageRoom.friendshipRepo!, 'talk').mockRejectedValue(new Error('DB 멈춤'));
    const t = await talk(j, 'gomdol');
    expect(t).toMatchObject({ visits: 1, gift: { items: [{ itemId: 'flower_seed', quantity: 3 }] } });
    expect(t.friend).toBeUndefined();
    await until(() => bag(j, 'flower_seed') === 3);
    await j.room.leave();
  });
});

describe('선물', () => {
  it('좋아하는 것을 주면 +5 와 한마디, 가방이 1개 준다. 오늘은 한 번만', async () => {
    const m = await newMember({ tulip: 3, silver_coin: 2 });
    const j = await join(m.token);
    standBy(j, 'momo');
    expect(await gift(j, 'momo', 'silver_coin')).toMatchObject({ ok: false, message: FRIEND_TEXT.blocked });
    expect(await gift(j, 'momo', 'apple')).toMatchObject({ ok: false, message: '가방에 사과가 없어요.' });
    const id = randomUUID();
    expect(await gift(j, 'momo', 'tulip', id)).toMatchObject({ ok: true, gained: 5, love: true, line: FRIEND_TALK.momo.love });
    await until(() => bag(j, 'tulip') === 2);
    expect(friend(j, 'momo')).toMatchObject({ points: 5, found: ['tulip'], giftDay: dailyKey(Date.now()) });
    expect(await gift(j, 'momo', 'tulip', id)).toMatchObject({ ok: true, gained: 5 }); // 같은 요청: 다시 줄지 않는다
    expect(await gift(j, 'momo', 'tulip')).toMatchObject({ ok: false, message: FRIEND_TEXT.giftedToday });
    expect(bag(j, 'tulip')).toBe(2);
    await j.room.leave();
  });

  it('멀리서는 안 되고, 포근이에게는 상점 안에서만 줄 수 있다', async () => {
    const m = await newMember({ peach: 2 });
    const j = await join(m.token);
    standBy(j, 'momo');
    expect(await gift(j, 'coco', 'peach')).toMatchObject({ ok: false, message: expect.stringContaining('가까이') });
    // 같은 좌표라도 마을에 있으면 상점 안 포근이에게 줄 수 없다
    standBy(j, 'pogeun', '');
    expect((await gift(j, 'pogeun', 'peach')).ok).toBe(false);
    standBy(j, 'pogeun');
    expect(await gift(j, 'pogeun', 'peach')).toMatchObject({ ok: true, love: true });
    await until(() => bag(j, 'peach') === 1);
    await j.room.leave();
  });

  it('요청 모양이 틀리면 서버가 읽지 않는다 (점수를 적어 보내도 무시)', async () => {
    const m = await newMember({ stone: 1 });
    const j = await join(m.token);
    standBy(j, 'momo');
    j.room.send(MESSAGE.VILLAGER_GIFT, { requestId: randomUUID(), villagerId: 'momo', itemId: 'stone', points: 200, love: true });
    await until(() => j.gifts.length > 0);
    expect(j.gifts[0]).toMatchObject({ ok: true, gained: 2, love: false });
    await j.room.leave();
  });
});

describe('부탁', () => {
  it('이야기 퀘스트를 끝내면 부탁한 주민 +10', async () => {
    const m = await newMember();
    await pg.query(`insert into public.player_quests (user_id, quest_id, status, progress, completed_at) values ($1, 'gather_wildflowers', 'ready_to_claim', '{"wildflower":5}', now())`, [m.userId]);
    const j = await join(m.token);
    standBy(j, 'bori');
    j.room.send(MESSAGE.QUEST_CLAIM, { villagerId: 'bori' });
    await until(() => friend(j, 'bori') !== undefined);
    expect(last(j.results).ok).toBe(true);
    expect(last(j.states).gained).toEqual({ villagerId: 'bori', points: 10 });
    expect(friend(j, 'bori')?.points).toBe(10);
    j.room.send(MESSAGE.QUEST_CLAIM, { villagerId: 'bori' });
    await until(() => last(j.results).ok === false);
    expect(friend(j, 'bori')?.points).toBe(10);
    await j.room.leave();
  });

  it('오늘의 부탁을 끝내면 +4. 첫 저장이 실패해도 한 번 더 시도한다', async () => {
    const m = await newMember();
    const day = dailyKey(Date.now());
    const { villagerId } = pickDailyBoard(villageId, day)[0];
    await pg.query(
      `insert into public.player_daily_quests (user_id, day, villager_id, template_id, status, progress, completed_at) values ($1, $2, $3, 'd_branch', 'ready_to_claim', '{"branch":10}', now())`,
      [m.userId, day, villagerId],
    );
    const j = await join(m.token);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const spy = vi.spyOn(VillageRoom.friendshipRepo!, 'quest').mockRejectedValueOnce(new Error('DB 멈춤'));
    standBy(j, villagerId);
    j.room.send(MESSAGE.DAILY_CLAIM, { villagerId });
    await until(() => friend(j, villagerId) !== undefined);
    expect(last(j.results).ok).toBe(true);
    expect(spy).toHaveBeenCalledTimes(2);
    expect(friend(j, villagerId)?.points).toBe(4);
    await j.room.leave();
  });
});
