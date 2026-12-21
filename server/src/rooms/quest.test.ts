/**
 * Stage 5-4 통합 테스트 — 주민 연속 퀘스트 (서버 권한, 개인별 진행).
 * 실제 서버 + 실제 마이그레이션 SQL(PGlite) + 실제 WebSocket 클라이언트.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { boot, type ColyseusTestServer } from '@colyseus/testing';
import type { Room as ClientRoom } from '@colyseus/sdk';
import type { PGlite } from '@electric-sql/pglite';
import {
  EVENT,
  GATHER_SPOTS,
  MESSAGE,
  ROOM_NAME,
  isCircleBlockedIn,
  villagerSpace,
  type ActivityResultEvent,
  type PlayerDataEvent,
  type QuestResultEvent,
  type QuestState,
  type QuestStateEvent,
  type ShopResultEvent,
} from '@little-forest/shared';
import { createGameServer } from '../app';
import { createTokenVerifier } from '../auth/tokenVerifier';
import { loadEnv } from '../config/env';
import { openLocalDatabase } from '../db/pgliteDb';
import type { Db } from '../db/db';
import { createLocalAuth, type LocalAuth } from '../dev/localAuth';
import { withDb } from '../services';
import { VillageRoom } from './VillageRoom';
import { DEFAULT_TIMING } from './systems/activities';

const BASE = 'http://localhost:2568';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let colyseus: ColyseusTestServer;
let pg: PGlite;
let db: Db;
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

async function until(check: () => boolean, timeout = 5000) {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeout) throw new Error('시간 초과');
    await sleep(20);
  }
}

async function newMember(name: string, currency = 0, items: Record<string, number> = {}) {
  const u = await auth.createUser(`q${++userCount}@test.local`, 'password-1234', name);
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
  quest: QuestState[];
  results: QuestResultEvent[];
  acts: ActivityResultEvent[];
  shop: ShopResultEvent[];
}

async function join(token: string): Promise<Joined> {
  colyseus.sdk.auth.token = token;
  const room = (await colyseus.sdk.joinOrCreate(ROOM_NAME, { villageId })) as ClientRoom<any, any>;
  const j: Joined = { room, data: [], quest: [], results: [], acts: [], shop: [] };
  room.onMessage(EVENT.PLAYER_DATA, (e: PlayerDataEvent) => j.data.push(e));
  room.onMessage(EVENT.QUEST_STATE, (e: QuestStateEvent) => j.quest.push(e.state));
  room.onMessage(EVENT.QUEST_RESULT, (e: QuestResultEvent) => j.results.push(e));
  room.onMessage(EVENT.ACTIVITY_RESULT, (e: ActivityResultEvent) => j.acts.push(e));
  room.onMessage(EVENT.SHOP_RESULT, (e: ShopResultEvent) => j.shop.push(e));
  room.onMessage('*', () => undefined);
  await until(() => room.state?.players !== undefined && j.data.length > 0 && j.quest.length > 0);
  return j;
}

const serverRoom = (j: Joined) => colyseus.getRoomById(j.room.roomId) as unknown as VillageRoom;
const serverPlayer = (j: Joined) => serverRoom(j).state.players.get(j.room.sessionId)!;
const lastQuest = (j: Joined) => j.quest[j.quest.length - 1];
const currency = async (u: string) => (await pg.query<{ c: number }>('select currency as c from public.player_progress where user_id = $1', [u])).rows[0].c;

function standNear(j: Joined, x: number, z: number, min: number, max: number, space = '') {
  for (let r = min; r <= max; r += 0.1) {
    for (let a = 0; a < 32; a++) {
      const px = x + Math.cos((a / 32) * Math.PI * 2) * r;
      const pz = z + Math.sin((a / 32) * Math.PI * 2) * r;
      if (!isCircleBlockedIn(space, px, pz, 0.4)) {
        const p = serverPlayer(j);
        p.space = space;
        p.x = px;
        p.z = pz;
        return;
      }
    }
  }
  throw new Error('설 자리가 없음');
}

const standByVillager = (j: Joined, id: string) => {
  const v = serverRoom(j).state.villagers.get(id)!;
  // 업데이트 25-C: 주민이 사는 공간으로 (포근이 = 상점 안)
  standNear(j, v.x, v.z, 0.9, 1.8, villagerSpace(id));
};

async function ask(j: Joined, type: string, msg: Record<string, unknown>): Promise<QuestResultEvent> {
  const before = j.results.length;
  j.room.send(type, msg);
  await until(() => j.results.length > before);
  return j.results[j.results.length - 1];
}

const wildflowers = GATHER_SPOTS.filter((s) => s.kind === 'wildflower');

async function gatherAt(j: Joined, spot: (typeof GATHER_SPOTS)[number]) {
  standNear(j, spot.x, spot.z, 0, Math.min(0.8, spot.reach));
  const before = j.acts.length;
  j.room.send(MESSAGE.GATHER, { spotId: spot.id });
  await until(() => j.acts.length > before);
  const r = j.acts[j.acts.length - 1];
  await sleep(1300); // 앞 동작이 끝나야 다음 채집
  return r;
}

/** DB 에 바로 "앞 퀘스트는 끝냄" 상태를 만든다 (테스트 준비용) */
async function seedCompleted(userId: string, ids: string[]) {
  for (const id of ids) {
    await pg.query(
      `insert into public.player_quests (user_id, quest_id, status, progress, completed_at, claimed_at) values ($1, $2, 'completed', '{}', now(), now())`,
      [userId, id],
    );
  }
}

beforeAll(async () => {
  VillageRoom.timing = { ...DEFAULT_TIMING, gatherRespawnMs: () => 60_000 };
  const local = await openLocalDatabase();
  pg = local.pg;
  db = local.db;
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  const services = withDb(createTokenVerifier({ issuer: auth.issuer, keys: auth.keys }), db, 'local', auth);
  colyseus = await boot(createGameServer(loadEnv({ NODE_ENV: 'test', LOCAL_SUPABASE: 'true', INVITE_RATE_LIMIT_PER_MINUTE: '1000' }), services));
  const o = await auth.createUser('quest-room-owner@test.local', 'password-1234', '촌장');
  villageId = (await api('POST', '/villages', o.accessToken, { name: '부탁 마을' })).body.villageId;
  await api('PUT', '/me/character', o.accessToken, { name: '촌장', species: 'bear', colorId: 'honey' });
});
afterAll(async () => {
  VillageRoom.timing = DEFAULT_TIMING;
  await colyseus.shutdown();
});

describe('퀘스트 시작', () => {
  it('입장하면 내 퀘스트 상태를 나에게만 받는다 (처음엔 보리의 1번)', async () => {
    const m = await newMember('새내기');
    const j = await join(m.token);
    expect(lastQuest(j)).toEqual({ current: null, completed: [], next: 'gather_wildflowers' });
    await j.room.leave();
  });

  it('나루·포근이는 첫 퀘스트를 주지 않고, 보리에게서 멀거나 집 안이면 수락할 수 없다', async () => {
    const m = await newMember('조급이');
    const j = await join(m.token);
    standByVillager(j, 'naru');
    expect(await ask(j, MESSAGE.QUEST_START, { villagerId: 'naru' })).toMatchObject({ ok: false, code: 'wrong_npc' });
    standByVillager(j, 'pogeun');
    expect(await ask(j, MESSAGE.QUEST_START, { villagerId: 'pogeun' })).toMatchObject({ ok: false, code: 'wrong_npc' });
    // 보리에게서 멀리 (상점 안 좌표 그대로 마을로)
    serverPlayer(j).space = '';
    expect(await ask(j, MESSAGE.QUEST_START, { villagerId: 'bori' })).toMatchObject({ ok: false, code: 'not_allowed', message: expect.stringContaining('가까이') });
    standByVillager(j, 'bori');
    const p = serverPlayer(j);
    p.space = 'house-sky';
    expect(await ask(j, MESSAGE.QUEST_START, { villagerId: 'bori' })).toMatchObject({ ok: false, code: 'not_allowed' });
    p.space = '';
    p.furnitureAction = 'sit';
    expect(await ask(j, MESSAGE.QUEST_START, { villagerId: 'bori' })).toMatchObject({ ok: false, code: 'not_allowed' });
    p.furnitureAction = '';
    expect(await ask(j, MESSAGE.QUEST_START, { villagerId: 'nobody' })).toMatchObject({ ok: false, code: 'not_allowed' });
    expect((await pg.query('select count(*)::int as c from public.player_quests where user_id = $1', [m.userId])).rows[0]).toEqual({ c: 0 });
    await j.room.leave();
  });

  it('questId·progress·reward·userId 를 위조해 보내도 무시: 보리의 1번만, 보낸 사람에게만 시작된다', async () => {
    const a = await newMember('위조가');
    const b = await newMember('구경꾼');
    const ja = await join(a.token);
    const jb = await join(b.token);
    standByVillager(ja, 'bori');
    const r = await ask(ja, MESSAGE.QUEST_START, {
      villagerId: 'bori',
      questId: 'purchase_home_furniture',
      objectiveId: 'furniture',
      progress: { wildflower: 5 },
      currentCount: 5,
      targetCount: 1,
      completed: true,
      reward: 9999,
      userId: b.userId,
      ownerId: b.userId,
    });
    expect(r).toMatchObject({ ok: true, action: 'start', questId: 'gather_wildflowers' });
    await until(() => lastQuest(ja).current !== null);
    expect(lastQuest(ja).current).toMatchObject({ questId: 'gather_wildflowers', status: 'active', progress: { wildflower: 0 } });
    // 위조한 보상 요청도 무시 (목표를 안 채웠다)
    expect(await ask(ja, MESSAGE.QUEST_CLAIM, { villagerId: 'bori', reward: 9999, completed: true })).toMatchObject({ ok: false, code: 'not_ready' });
    await sleep(200);
    // B 는 자기 입장 때 받은 상태 하나뿐 (A 의 퀘스트가 방송되지 않는다)
    expect(jb.quest).toEqual([{ current: null, completed: [], next: 'gather_wildflowers' }]);
    expect((await pg.query('select count(*)::int as c from public.player_quests where user_id = $1', [b.userId])).rows[0]).toEqual({ c: 0 });
    await Promise.all([ja.room.leave(), jb.room.leave()]);
  });
});

describe('채집·보상·재접속', () => {
  it('수락할 때 가방의 들꽃부터 세고, 그 뒤 실제로 딴 들꽃을 센다. 다른 사람이 딴 것은 내 진행도가 아니다. 5/5 → 보리에게 보상 20, 한 번만', async () => {
    const a = await newMember('들꽃이', 10);
    const b = await newMember('옆집', 0);
    const ja = await join(a.token);
    const jb = await join(b.token);
    // 수락 전에 딴 들꽃은 가방에 있으니 수락할 때 1 부터 시작한다
    expect(await gatherAt(ja, wildflowers[0])).toMatchObject({ ok: true });
    standByVillager(ja, 'bori');
    expect(await ask(ja, MESSAGE.QUEST_START, { villagerId: 'bori' })).toMatchObject({ ok: true });
    await until(() => lastQuest(ja).current?.progress.wildflower === 1);
    // B 가 들꽃을 따도 A 는 그대로
    expect(await gatherAt(jb, wildflowers[1])).toMatchObject({ ok: true });
    for (const spot of wildflowers.slice(2, 6)) expect(await gatherAt(ja, spot)).toMatchObject({ ok: true });
    await until(() => lastQuest(ja).current?.status === 'ready_to_claim');
    expect(lastQuest(ja).current?.progress).toEqual({ wildflower: 5 });
    expect(jb.quest).toHaveLength(1);
    // 멀리서는 보상을 받을 수 없다
    standNear(ja, wildflowers[2].x, wildflowers[2].z, 0, 0.8);
    expect(await ask(ja, MESSAGE.QUEST_CLAIM, { villagerId: 'bori' })).toMatchObject({ ok: false, code: 'not_allowed' });
    // 다른 주민에게 보고해도 안 된다
    standByVillager(ja, 'naru');
    expect(await ask(ja, MESSAGE.QUEST_CLAIM, { villagerId: 'naru' })).toMatchObject({ ok: false, code: 'wrong_npc' });
    standByVillager(ja, 'bori');
    const before = await currency(a.userId);
    expect(await ask(ja, MESSAGE.QUEST_CLAIM, { villagerId: 'bori' })).toMatchObject({ ok: true, action: 'claim', questId: 'gather_wildflowers', reward: 20 });
    expect(await currency(a.userId)).toBe(before + 20);
    await until(() => ja.data[ja.data.length - 1].progress.currency === before + 20);
    await until(() => lastQuest(ja).next === 'gather_forest_materials');
    expect(await ask(ja, MESSAGE.QUEST_CLAIM, { villagerId: 'bori' })).toMatchObject({ ok: false, code: 'nothing_to_claim' });
    expect(await currency(a.userId)).toBe(before + 20);
    // 재접속하면 DB 의 최신 상태를 다시 받는다
    await ja.room.leave();
    const again = await join(a.token);
    expect(lastQuest(again)).toEqual({ current: null, completed: ['gather_wildflowers'], next: 'gather_forest_materials' });
    // 이제 나루가 다음 퀘스트를 준다
    standByVillager(again, 'naru');
    expect(await ask(again, MESSAGE.QUEST_START, { villagerId: 'naru' })).toMatchObject({ ok: true, questId: 'gather_forest_materials' });
    await Promise.all([again.room.leave(), jb.room.leave()]);
  });

  it('판매가 성공하면 3번 진행도가 같은 응답 흐름으로 바로 온다 (실패한 거래는 오르지 않는다)', async () => {
    const a = await newMember('장사꾼', 0, { branch: 2, mushroom: 1 });
    await seedCompleted(a.userId, ['gather_wildflowers', 'gather_forest_materials']);
    const j = await join(a.token);
    standByVillager(j, 'pogeun');
    expect(await ask(j, MESSAGE.QUEST_START, { villagerId: 'pogeun' })).toMatchObject({ ok: true, questId: 'sell_gathered_items' });
    const trade = async (msg: Record<string, unknown>) => {
      const before = j.shop.length;
      j.room.send(MESSAGE.SHOP_TRADE, msg);
      await until(() => j.shop.length > before);
      return j.shop[j.shop.length - 1];
    };
    expect(await trade({ requestId: randomUUID(), type: 'sell', productId: 'branch', quantity: 5 })).toMatchObject({ ok: false });
    expect(await trade({ requestId: randomUUID(), type: 'sell', productId: 'branch', quantity: 2, soldQuantity: 99 })).toMatchObject({ ok: true });
    await until(() => lastQuest(j).current?.progress.sold === 2);
    expect(await trade({ requestId: randomUUID(), type: 'sell', productId: 'mushroom', quantity: 1 })).toMatchObject({ ok: true });
    await until(() => lastQuest(j).current?.status === 'ready_to_claim');
    expect(await ask(j, MESSAGE.QUEST_CLAIM, { villagerId: 'pogeun' })).toMatchObject({ ok: true, reward: 40 });
    await until(() => lastQuest(j).next === 'purchase_home_furniture');
    await j.room.leave();
  });

  it('방이 닫히고 새로 열려도(서버 메모리에 아무것도 없는 상태) DB 의 진행 상황을 그대로 받는다', async () => {
    const a = await newMember('끈기');
    await seedCompleted(a.userId, ['gather_wildflowers']);
    const j = await join(a.token);
    const oldRoomId = j.room.roomId;
    standByVillager(j, 'naru');
    expect(await ask(j, MESSAGE.QUEST_START, { villagerId: 'naru' })).toMatchObject({ ok: true });
    await j.room.leave();
    // 방에 아무도 없으면 방이 닫힌다 → 다시 들어오면 새 방 (서버 메모리의 상태는 모두 사라진 뒤)
    await until(() => !colyseus.getRoomById(oldRoomId));
    await pg.query(`update public.player_quests set progress = '{"mushroom": 2, "branch": 1}' where user_id = $1 and quest_id = 'gather_forest_materials'`, [a.userId]);
    const back = await join(a.token);
    expect(back.room.roomId).not.toBe(oldRoomId);
    expect(lastQuest(back)).toMatchObject({
      current: { questId: 'gather_forest_materials', status: 'active', progress: { mushroom: 2, branch: 1 } },
      completed: ['gather_wildflowers'],
      next: null,
    });
    await back.room.leave();
  });
});
