/**
 * 8단계 통합 테스트 — 동물 주민, 대화, 낚시, 채집, 텃밭.
 * 실제 서버 + 실제 마이그레이션 SQL(PGlite) + 실제 WebSocket 클라이언트.
 * 낚시 입질·텃밭 자라는 시간만 짧게 바꿔서 시험한다 (규칙은 같다).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { MapSchema } from '@colyseus/schema';
import { boot, type ColyseusTestServer } from '@colyseus/testing';
import type { Room as ClientRoom } from '@colyseus/sdk';
import type { PGlite } from '@electric-sql/pglite';
import {
  EVENT,
  FISHING,
  CROP_SEASON,
  GARDEN_HELP_REWARD,
  GARDEN_PLOTS,
  GARDEN_REACH,
  gameTimeAt,
  GATHER_SPOTS,
  NO_COIN_MESSAGE,
  PLAZA,
  WISH,
  WISH_LINES,
  rollRespawnMsFor,
  MESSAGE,
  POND,
  ROOM_NAME,
  VILLAGERS,
  isCircleBlocked,
  BRIDGE,
  FISH_DEFS,
  fishingWaterAt,
  bugPositionAt,
  mineDoorstep,
  MINE_ENTRANCE,
  BUG_CATCH_REACH,
  type ActivityResultEvent,
  type GatherStateEvent,
  type PlayerDataEvent,
  type RejectedEvent,
  type QuestStateEvent,
  type SaveStatusEvent,
  type VillagerTalkEvent,
  isCircleBlockedIn,
} from '@little-forest/shared';
import { createGameServer } from '../app';
import { createTokenVerifier } from '../auth/tokenVerifier';
import { loadEnv } from '../config/env';
import { activityRepo } from '../db/activityRepo';
import { openLocalDatabase } from '../db/pgliteDb';
import { createLocalAuth, type LocalAuth } from '../dev/localAuth';
import { withDb } from '../services';
import { VillageRoom } from './VillageRoom';
import { GardenPlotState, VillagerState } from './schema/VillageState';
import { DEFAULT_TIMING } from './systems/activities';
import { VillagerSystem } from './systems/villagerSystem';

/** 연못에서 나올 수 있는 물고기 (업데이트 22-C: 계절에 따라 금붕어·개구리밥 새우도 나온다) */
const POND_FISH_IDS: readonly string[] = FISH_DEFS.filter((f) => f.water === 'pond').map((f) => f.itemId);

const BASE = 'http://localhost:2568';
const GROW_MS = 500;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let colyseus: ColyseusTestServer;
let pg: PGlite;
let auth: LocalAuth;
let villageId = '';
let owner = { token: '', userId: '' };
let userCount = 0;
let repo: ReturnType<typeof activityRepo>;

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

async function newMember(name = '주민', token?: { token: string; userId: string }) {
  if (token) return token;
  const u = await auth.createUser(`a${++userCount}@test.local`, 'password-1234', name);
  await pg.query('insert into public.village_members (village_id, user_id) values ($1, $2)', [villageId, u.userId]);
  expect((await api('PUT', '/me/character', u.accessToken, { name, species: 'cat', colorId: 'cheese' })).status).toBe(200);
  return { token: u.accessToken, userId: u.userId };
}

interface Joined {
  room: ClientRoom<any, any>;
  data: PlayerDataEvent[];
  talks: VillagerTalkEvent[];
  results: ActivityResultEvent[];
  bites: number;
  /** 업데이트 25-B: 입질 때 받은 당길 시간 */
  biteWindows: number[];
  gather: GatherStateEvent[];
  rejected: RejectedEvent[];
  saves: SaveStatusEvent[];
  quests: QuestStateEvent[];
}

async function join(token: string, village = villageId): Promise<Joined> {
  colyseus.sdk.auth.token = token;
  const room = (await colyseus.sdk.joinOrCreate(ROOM_NAME, { villageId: village })) as ClientRoom<any, any>;
  const j: Joined = { room, data: [], talks: [], results: [], bites: 0, biteWindows: [], gather: [], rejected: [], saves: [], quests: [] };
  room.onMessage(EVENT.PLAYER_DATA, (e: PlayerDataEvent) => j.data.push(e));
  room.onMessage(EVENT.VILLAGER_TALK, (e: VillagerTalkEvent) => j.talks.push(e));
  room.onMessage(EVENT.ACTIVITY_RESULT, (e: ActivityResultEvent) => j.results.push(e));
  room.onMessage(EVENT.FISH_BITE, (e: { windowMs: number }) => {
    j.bites++;
    j.biteWindows.push(e.windowMs);
  });
  room.onMessage(EVENT.GATHER_STATE, (e: GatherStateEvent) => j.gather.push(e));
  room.onMessage(EVENT.REJECTED, (e: RejectedEvent) => j.rejected.push(e));
  room.onMessage(EVENT.SAVE_STATUS, (e: SaveStatusEvent) => j.saves.push(e));
  room.onMessage(EVENT.QUEST_STATE, (e: QuestStateEvent) => j.quests.push(e));
  for (const t of [EVENT.VILLAGE_INFO, EVENT.SOCIAL_HISTORY, EVENT.SOCIAL]) room.onMessage(t, () => undefined);
  await until(() => room.state?.players !== undefined && j.data.length > 0 && j.gather.length > 0);
  return j;
}

const me = (j: Joined) => j.room.state.players.get(j.room.sessionId);
const latest = (j: Joined) => j.data[j.data.length - 1].progress;
const qty = (j: Joined, item: string) => latest(j).inventory.find((i: { itemId: string }) => i.itemId === item)?.quantity ?? 0;
const serverRoom = (j: Joined) => colyseus.getRoomById(j.room.roomId) as unknown as VillageRoom;

async function teleport(j: Joined, x: number, z: number) {
  const p = serverRoom(j).state.players.get(j.room.sessionId)!;
  p.x = x;
  p.z = z;
  await until(() => Math.abs(me(j).x - x) < 0.01 && Math.abs(me(j).z - z) < 0.01);
}

/** (cx, cz) 에서 거리 [min, max] 사이의 설 수 있는 자리 */
function standableNear(cx: number, cz: number, min: number, max: number) {
  for (let r = min; r <= max; r += 0.2) {
    for (let a = 0; a < 32; a++) {
      const x = cx + Math.cos((a / 32) * Math.PI * 2) * r;
      const z = cz + Math.sin((a / 32) * Math.PI * 2) * r;
      if (!isCircleBlocked(x, z)) return { x, z };
    }
  }
  throw new Error('설 자리가 없음');
}

async function leaveAll(...rooms: Joined[]) {
  await Promise.all(rooms.map((j) => j.room.leave().catch(() => undefined)));
  await sleep(150);
}

async function asUser<T>(userId: string, sql: string) {
  return pg.transaction(async (tx) => {
    await tx.exec('set local role authenticated');
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: userId, role: 'authenticated' })]);
    return (await tx.query<T>(sql)).rows;
  });
}

async function dbQty(userId: string, item: string) {
  const r = await pg.query<{ quantity: number }>('select quantity from public.inventory_items where user_id = $1 and item_id = $2', [userId, item]);
  return r.rows[0]?.quantity ?? 0;
}

/** 주민 바로 옆으로 가서 말 걸기 */
async function talkTo(j: Joined, villagerId: string) {
  const v = serverRoom(j).state.villagers.get(villagerId)!;
  const spot = standableNear(v.x, v.z, 0.9, 2);
  await teleport(j, spot.x, spot.z);
  const before = j.talks.length;
  j.room.send(MESSAGE.TALK, { villagerId, hour: 14 });
  await until(() => j.talks.length > before);
  return j.talks[j.talks.length - 1];
}

beforeAll(async () => {
  VillageRoom.timing = { fishBiteDelayMs: () => 300, reelWindowMs: 700, gardenGrowMs: GROW_MS, gatherRespawnMs: () => 60_000, chopActionMs: 300, bugCatchMs: 300 };
  const local = await openLocalDatabase();
  pg = local.pg;
  repo = activityRepo(local.db);
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  const services = withDb(createTokenVerifier({ issuer: auth.issuer, keys: auth.keys }), local.db, 'local', auth);
  colyseus = await boot(createGameServer(loadEnv({ NODE_ENV: 'test', LOCAL_SUPABASE: 'true', INVITE_RATE_LIMIT_PER_MINUTE: '1000', VILLAGE_CREATOR_EMAILS: 'neighbor-owner@test.local,neighbor2-owner@test.local' }), services));
  const o = await auth.createUser('owner8@test.local', 'password-1234', '촌장');
  owner = { token: o.accessToken, userId: o.userId };
  villageId = (await api('POST', '/villages', owner.token, { name: '활동 마을' })).body.villageId;
  await api('PUT', '/me/character', owner.token, { name: '촌장', species: 'bear', colorId: 'honey' });
});
afterAll(async () => {
  VillageRoom.timing = DEFAULT_TIMING;
  await colyseus.shutdown();
});

describe('동물 주민', () => {
  it('주민 다섯이 방에 있고, 모두에게 같은 자리로 보인다', async () => {
    const a = await join(owner.token);
    const m = await newMember('구경꾼');
    const b = await join(m.token);
    expect([...a.room.state.villagers.keys()].sort()).toEqual(VILLAGERS.map((v) => v.id).sort());
    await sleep(200);
    for (const v of VILLAGERS) {
      const va = a.room.state.villagers.get(v.id);
      const vb = b.room.state.villagers.get(v.id);
      expect(Math.hypot(va.x - vb.x, va.z - vb.z)).toBeLessThan(0.6);
    }
    await leaveAll(a, b);
  });

  it('산책하는 동안 건물·물·나무를 뚫지 않고 집 근처에 머문다. 말을 걸면 멈춰서 바라본다', () => {
    const map = new MapSchema<VillagerState>();
    let seed = 1;
    const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const sys = new VillagerSystem(map, random);
    let now = 0;
    sys.init(now);
    let moved = 0;
    const start = new Map([...map.entries()].map(([id, v]) => [id, { x: v.x, z: v.z }]));
    for (let i = 0; i < 30 * 120; i++) {
      now += 1000 / 30;
      sys.step(1 / 30, now);
      for (const [id, v] of map) {
        const def = VILLAGERS.find((d) => d.id === id)!;
        // 업데이트 25-C: 포근이는 상점 안 (상점 벽·계산대로 본다)
        expect(def.space ? isCircleBlockedIn(def.space, v.x, v.z, 0.39) : isCircleBlocked(v.x, v.z, 0.39), `${id} ${v.x},${v.z}`).toBe(false);
        expect(Math.hypot(v.x - def.home.x, v.z - def.home.z)).toBeLessThan(def.wanderRadius + 0.5);
      }
    }
    for (const [id, v] of map) if (Math.hypot(v.x - start.get(id)!.x, v.z - start.get(id)!.z) > 0.5) moved++;
    expect(moved).toBeGreaterThan(0);
    const fox = map.get('yeoul')!;
    sys.talk('yeoul', { x: fox.x + 1, z: fox.z }, now);
    const at = { x: fox.x, z: fox.z };
    for (let i = 0; i < 30 * 5; i++) {
      now += 1000 / 30;
      sys.step(1 / 30, now);
    }
    expect([fox.x, fox.z]).toEqual([at.x, at.z]);
    expect(fox.rotY).toBeCloseTo(Math.PI / 2, 3);
  });
});

describe('주민과 대화', () => {
  it('처음엔 자기소개와 선물(저장됨), 다시 말을 걸면 다른 대사, 멀면 거절', async () => {
    const m = await newMember('이웃');
    const j = await join(m.token);
    const before = latest(j).currency;

    const first = await talkTo(j, 'momo');
    expect(first.visits).toBe(1);
    expect(first.lines.join(' ')).toContain('모모');
    expect(first.lines.join(' ')).toContain('이웃');
    expect(first.gift?.currency).toBe(30);
    await until(() => latest(j).currency === before + 30);

    const second = await talkTo(j, 'momo');
    expect(second.visits).toBe(2);
    expect(second.gift).toBeUndefined();
    expect(second.lines).not.toEqual(first.lines);
    expect(latest(j).currency).toBe(before + 30); // 선물은 한 번만

    // 업데이트 11: 곧바로 또 말을 걸어도 첫 마디가 직전과 다르다 (서버가 직전 대사를 기억해 빼고 고름)
    await sleep(1300);
    const third = await talkTo(j, 'momo');
    expect(third.lines[0]).not.toBe(second.lines[0]);

    // 곰돌은 꽃씨 3알
    const bear = await talkTo(j, 'gomdol');
    expect(bear.gift?.items).toEqual([{ itemId: 'flower_seed', quantity: 3 }]);
    expect(await dbQty(m.userId, 'flower_seed')).toBe(3);

    // 멀리서는 대화할 수 없다
    await teleport(j, 0, 3);
    j.room.send(MESSAGE.TALK, { villagerId: 'yeoul', hour: 10 });
    await until(() => j.rejected.some((r) => r.action === 'talk'));
    const rows = await pg.query<{ villager_id: string; visits: number }>('select villager_id, visits from public.villager_friendship where user_id = $1 order by villager_id', [m.userId]);
    expect(rows.rows).toEqual([
      { villager_id: 'gomdol', visits: 1 },
      { villager_id: 'momo', visits: 3 },
    ]);
    await leaveAll(j);
  });

  it('다시 접속해도 친밀도가 이어진다 (처음 인사를 다시 하지 않음)', async () => {
    const m = await newMember('단골');
    const a = await join(m.token);
    await talkTo(a, 'yeoul');
    await leaveAll(a);
    const b = await join(m.token);
    const t = await talkTo(b, 'yeoul');
    expect(t.visits).toBe(2);
    expect(t.gift).toBeUndefined();
    await leaveAll(b);
  });

  it('꽃씨가 다 떨어지면 곰돌이 다시 준다 (DB 가 시간 간격 확인)', async () => {
    const m = await newMember('농부');
    const j = await join(m.token);
    await talkTo(j, 'gomdol');
    await pg.query(`delete from public.inventory_items where user_id = $1 and item_id = 'flower_seed'`, [m.userId]);
    // 아직 간격이 안 지남 → 안 줌
    expect((await talkTo(j, 'gomdol')).gift).toBeUndefined();
    await pg.query(`update public.villager_friendship set last_gift_at = now() - interval '1 hour' where user_id = $1`, [m.userId]);
    const refill = await talkTo(j, 'gomdol');
    expect(refill.gift?.items).toEqual([{ itemId: 'flower_seed', quantity: 2 }]);
    expect(refill.lines.join(' ')).toContain('꽃씨');
    await leaveAll(j);
  });
});

describe('낚시', () => {
  const pondSpot = () => standableNear(POND.x, POND.z, (FISHING.minDistance + FISHING.maxDistance) / 2, FISHING.maxDistance);

  it('입질이 오면 당겨서 물고기를 낚고, 가방·도감에 저장된다. 다른 사람에게도 낚싯대 동작이 보인다', async () => {
    const m = await newMember('강태공');
    const j = await join(m.token);
    const friend = await join(owner.token);
    const spot = pondSpot();
    await teleport(j, spot.x, spot.z);

    j.room.send(MESSAGE.FISH_CAST, {});
    await until(() => friend.room.state.players.get(j.room.sessionId)?.action === 'fishing');
    await until(() => j.bites > 0);
    await until(() => me(j).action === 'fishBite');
    j.room.send(MESSAGE.FISH_REEL, {});
    await until(() => j.results.length > 0);
    const r = j.results[0];
    expect(r).toMatchObject({ kind: 'fish', ok: true });
    const fish = r.reward!.items[0].itemId;
    expect(POND_FISH_IDS).toContain(fish);
    expect(r.newEntries).toEqual([fish]);
    await until(() => qty(j, fish) === 1);
    expect(await dbQty(m.userId, fish)).toBe(1);
    const col = await pg.query('select 1 from public.collection_entries where user_id = $1 and item_id = $2', [m.userId, fish]);
    expect(col.rows).toHaveLength(1);
    await leaveAll(j, friend);
  });

  it('업데이트 2: 여울의 낚시 퀘스트를 진행 중이면, 낚은 물고기가 같은 흐름에서 진행도로 세져 나에게만 온다', async () => {
    const m = await newMember('비밀친구');
    await pg.query(`insert into public.player_quests (user_id, quest_id, status) values ($1, 'yeoul_pond_catch', 'active')`, [m.userId]);
    const j = await join(m.token);
    const friend = await join(owner.token);
    const spot = pondSpot();
    await teleport(j, spot.x, spot.z);
    j.room.send(MESSAGE.FISH_CAST, {});
    await until(() => me(j).action === 'fishBite');
    j.room.send(MESSAGE.FISH_REEL, {});
    await until(() => j.quests.some((q) => q.state.current?.progress.fish === 1));
    expect(j.results.at(-1)).toMatchObject({ kind: 'fish', ok: true });
    expect(friend.quests.some((q) => q.state.current?.questId === 'yeoul_pond_catch')).toBe(false);
    await leaveAll(j, friend);
  });

  it('너무 일찍 당기거나 늦으면 놓치고, 아무것도 저장되지 않는다', async () => {
    const m = await newMember('조급이');
    const j = await join(m.token);
    const spot = pondSpot();
    await teleport(j, spot.x, spot.z);
    j.room.send(MESSAGE.FISH_CAST, {});
    await until(() => me(j).action === 'fishing');
    j.room.send(MESSAGE.FISH_REEL, {});
    await until(() => j.results.length === 1);
    expect(j.results[0]).toMatchObject({ ok: false });
    expect(j.results[0].message).toContain('일찍');

    j.room.send(MESSAGE.FISH_CAST, {});
    await until(() => j.bites > 0);
    await until(() => j.results.length === 2, 3000); // 기다리기만 하면 도망감
    expect(j.results[1].message).toContain('도망');
    await until(() => me(j).action === '');
    const rows = await pg.query(`select 1 from public.inventory_items where user_id = $1 and item_id = any($2::text[])`, [m.userId, POND_FISH_IDS]);
    expect(rows.rows).toHaveLength(0);
    await leaveAll(j);
  });

  it('물가가 아니면 던질 수 없고, 걸으면 낚시가 끝난다', async () => {
    const m = await newMember('산책러');
    const j = await join(m.token);
    await teleport(j, 0, 3);
    j.room.send(MESSAGE.FISH_CAST, {});
    await until(() => j.rejected.some((r) => r.action === 'fish'));

    const spot = pondSpot();
    await teleport(j, spot.x, spot.z);
    j.room.send(MESSAGE.FISH_CAST, {});
    await until(() => me(j).action === 'fishing');
    const away = { dx: (spot.x - POND.x) / Math.hypot(spot.x - POND.x, spot.z - POND.z), dz: (spot.z - POND.z) / Math.hypot(spot.x - POND.x, spot.z - POND.z) };
    for (let i = 1; i <= 4; i++) {
      j.room.send(MESSAGE.INPUT, { seq: i, ...away });
      await sleep(33);
    }
    await until(() => j.results.some((r) => r.message.includes('움직여서')));
    await until(() => me(j).action === '');
    await sleep(500);
    expect(j.bites).toBe(0);
    await leaveAll(j);
  });
});

describe('업데이트 22-C: 강·바다 낚시', () => {
  /** 그 물가에서 낚시할 수 있는 설 자리 (격자로 찾는다) */
  const spotFor = (water: 'river' | 'sea') => {
    for (let x = -40; x <= 40; x += 0.5) {
      for (let z = -40; z <= 40; z += 0.5) {
        if (fishingWaterAt(x, z) === water && !isCircleBlocked(x, z)) return { x, z };
      }
    }
    throw new Error('자리 없음');
  };
  const catchAt = async (name: string, water: 'river' | 'sea') => {
    const m = await newMember(name);
    const j = await join(m.token);
    const spot = spotFor(water);
    await teleport(j, spot.x, spot.z);
    j.room.send(MESSAGE.FISH_CAST, {});
    await until(() => me(j).action === 'fishBite');
    j.room.send(MESSAGE.FISH_REEL, {});
    await until(() => j.results.length > 0);
    const r = j.results[0];
    await leaveAll(j);
    return { r, m };
  };

  it('강 둑에서는 강 물고기, 바닷가에서는 바다 물고기가 낚인다 (어떤 물고기인지는 서버 시각으로 서버가 정한다)', async () => {
    const river = await catchAt('강가낚시꾼', 'river');
    expect(river.r).toMatchObject({ kind: 'fish', ok: true });
    const riverFish = river.r.reward!.items[0].itemId;
    expect(FISH_DEFS.filter((f) => f.water === 'river').map((f) => f.itemId)).toContain(riverFish);
    expect(river.r.message).toContain('강에서');
    expect(await dbQty(river.m.userId, riverFish)).toBe(1);

    const sea = await catchAt('바다낚시꾼', 'sea');
    expect(sea.r).toMatchObject({ kind: 'fish', ok: true });
    expect(FISH_DEFS.filter((f) => f.water === 'sea').map((f) => f.itemId)).toContain(sea.r.reward!.items[0].itemId);
    expect(sea.r.message).toContain('바다에서');
  });

  it('다리 위에서는 던질 수 없다', async () => {
    const m = await newMember('다리위');
    const j = await join(m.token);
    await teleport(j, BRIDGE.x, BRIDGE.z);
    j.room.send(MESSAGE.FISH_CAST, {});
    await until(() => j.rejected.some((r) => r.action === 'fish'));
    expect(j.rejected.at(-1)!.reason).toContain('물가');
    expect(me(j).action).toBe('');
    await leaveAll(j);
  });
});

describe('업데이트 22-C: 마을 곤충', () => {
  type BugView = { spotId: string; bugId: string; seed: number; spawnedAt: number };
  const firstBug = async (j: Joined) => {
    await until(() => (j.room.state.bugs?.size ?? 0) > 0, 4000);
    const [id, b] = [...j.room.state.bugs.entries()][0] as [string, BugView];
    return { id, bug: { spotId: b.spotId, bugId: b.bugId, seed: b.seed, spawnedAt: b.spawnedAt } };
  };
  /** 돌아다니는 곤충의 지금 위치 바로 옆 (서버와 같은 계산) */
  const besideBug = (bug: BugView) => {
    const p = bugPositionAt(bug, Date.now())!;
    for (const d of [0.3, 0.6, 0.9, 1.2]) {
      for (let a = 0; a < 16; a++) {
        const x = p.x + Math.cos((a / 16) * Math.PI * 2) * d;
        const z = p.z + Math.sin((a / 16) * Math.PI * 2) * d;
        if (!isCircleBlocked(x, z)) return { x, z };
      }
    }
    throw new Error('곤충 옆에 설 자리가 없음');
  };
  const catchSend = (j: Joined, bugId: string) => j.room.send(MESSAGE.BUG_CATCH, { bugId });

  it('곤충이 마을에 나타나 돌아다니고, 다가가 잡으면 가방·도감에 들어간다. 두 사람이 동시에 잡으면 한 사람만', async () => {
    const am = await newMember('곤충박사');
    const bm = await newMember('곤충조수');
    const a = await join(am.token);
    const b = await join(bm.token);
    const { id, bug } = await firstBug(a);
    // 위치는 생긴 시각·씨앗값으로 계산 — 시간이 지나면 움직인다
    const p0 = bugPositionAt(bug, bug.spawnedAt + 1000)!;
    const p1 = bugPositionAt(bug, bug.spawnedAt + 5000)!;
    expect(Math.hypot(p1.x - p0.x, p1.z - p0.z)).toBeGreaterThan(0.05);
    const s = besideBug(bug);
    await teleport(a, s.x, s.z);
    await teleport(b, s.x, s.z);
    catchSend(a, id);
    catchSend(b, id);
    await until(() => a.results.length + b.results.length >= 2, 4000);
    const all = [...a.results, ...b.results].filter((r) => r.kind === 'bug');
    expect(all.filter((r) => r.ok)).toHaveLength(1);
    expect(all.filter((r) => !r.ok)[0].message).toContain('먼저');
    const winner = a.results.some((r) => r.ok) ? am : bm;
    const won = all.find((r) => r.ok)!;
    expect(won.reward!.items[0].itemId).toBe(bug.bugId);
    expect(won.message).toContain('잡았어요');
    expect(await dbQty(winner.userId, bug.bugId)).toBe(1);
    await until(() => !a.room.state.bugs.has(id));
    await leaveAll(a, b);
  });

  it('멀면 거절, 잡는 동안 움직이면 놓친다 (곤충은 그대로 남는다)', async () => {
    const m = await newMember('살금이');
    const j = await join(m.token);
    const { id, bug } = await firstBug(j);
    const far = bugPositionAt(bug, Date.now())!;
    const spot = standableNear(far.x, far.z, 6, 12);
    await teleport(j, spot.x, spot.z);
    catchSend(j, id);
    await until(() => j.rejected.some((r) => r.action === 'bug'));
    expect(j.rejected.at(-1)!.reason).toContain('가까이');
    expect(BUG_CATCH_REACH).toBe(1.5);

    const s = besideBug(bug);
    await teleport(j, s.x, s.z);
    catchSend(j, id);
    await until(() => me(j).action === 'gather');
    j.room.send(MESSAGE.INPUT, { seq: 1, dx: 1, dz: 0 });
    await until(() => j.results.some((r) => r.kind === 'bug' && !r.ok), 3000);
    expect(j.results.at(-1)!.message).toContain('움직여서');
    expect(j.room.state.bugs.has(id)).toBe(true);
    expect(await dbQty(m.userId, bug.bugId)).toBe(0);
    await leaveAll(j);
  });

  it('곤충은 마을에 있는 사람에게만 보인다 — 광산에 들어가면 곤충이 오지 않는다', async () => {
    const m = await newMember('광산구경');
    const v = await newMember('마을지기');
    const j = await join(m.token);
    const k = await join(v.token);
    await firstBug(j);
    j.room.onMessage(EVENT.SPACE_RESULT, () => undefined);
    const door = mineDoorstep(0.5);
    const p = serverRoom(j).state.players.get(j.room.sessionId)!;
    p.x = door.x;
    p.z = door.z;
    p.rotY = MINE_ENTRANCE.rotY + Math.PI;
    await until(() => Math.abs(me(j).x - door.x) < 0.01);
    j.room.send(MESSAGE.ENTER_MINE, {});
    await until(() => me(j).space === 'mine', 4000);
    await until(() => (j.room.state.bugs?.size ?? 0) === 0, 4000);
    expect(k.room.state.bugs.size).toBeGreaterThan(0);
    // 광산 안에서 보낸 잡기는 거절
    const [anyId] = [...k.room.state.bugs.keys()];
    j.room.send(MESSAGE.BUG_CATCH, { bugId: anyId });
    await until(() => j.rejected.some((r) => r.action === 'bug'));
    await leaveAll(j, k);
  });
});

describe('채집 (Stage 5-1: 마을 공유 장소)', () => {
  const flowers = GATHER_SPOTS.filter((s) => s.kind === 'flower');
  const flower = flowers[0];
  const oak = GATHER_SPOTS.find((s) => s.kind === 'oakTree')!;
  const depleted = (j: Joined) => [...(j.room.state.gatherDepleted?.keys?.() ?? [])] as string[];
  const gatherResults = (j: Joined) => j.results.filter((r) => r.kind === 'gather');

  async function standAt(j: Joined, spot: (typeof GATHER_SPOTS)[number]) {
    const p = standableNear(spot.x, spot.z, 0, Math.min(0.8, spot.reach));
    await teleport(j, p.x, p.z);
  }

  it('마을이 열리면 정해진 채집 장소가 모두 나와 있다', async () => {
    const j = await join((await newMember('첫손님')).token);
    await until(() => j.room.state.gatherDepleted !== undefined);
    expect(depleted(j)).toEqual([]);
    const nodes = serverRoom(j)['activities'].gatherNodes;
    for (const s of GATHER_SPOTS) expect(nodes.availability(s.id)).toBe('available');
    await leaveAll(j);
  });

  it('한 사람이 따면 같은 마을 모두에게서 사라지고, 다른 사람은 딸 수 없다 (얻는 것은 딴 사람만)', async () => {
    const a = await join((await newMember('꽃순이')).token);
    const bm = await newMember('늦은손');
    const b = await join(bm.token);
    await standAt(a, flower);
    a.room.send(MESSAGE.GATHER, { spotId: flower.id });
    await until(() => gatherResults(a).length === 1);
    const r = gatherResults(a)[0];
    expect(r).toMatchObject({ kind: 'gather', ok: true });
    // 다시 나타나는 시각은 클라에 보내지 않는다
    expect(JSON.stringify(r)).not.toMatch(/readyAt|cooldown|respawn/);
    const item = r.reward!.items[0].itemId;
    await until(() => qty(a, item) >= 1);

    // 두 사람 모두의 방 상태에서 사라짐
    await until(() => depleted(a).includes(flower.id) && depleted(b).includes(flower.id));

    const bItemBefore = await dbQty(bm.userId, item);
    await standAt(b, flower);
    b.room.send(MESSAGE.GATHER, { spotId: flower.id });
    await until(() => gatherResults(b).length === 1);
    expect(gatherResults(b)[0]).toMatchObject({ ok: false });
    expect(gatherResults(b)[0].message).toContain('먼저 따 갔어요');
    expect(gatherResults(b)[0].reward).toBeUndefined();
    expect(await dbQty(bm.userId, item)).toBe(bItemBefore);
    await leaveAll(a, b);
  });

  it('시간이 되기 전에는 다시 나타나지 않고, 서버가 정한 시간이 지나면 모두에게 다시 나타난다 (클라가 보낸 시각은 무시)', async () => {
    VillageRoom.timing = { ...VillageRoom.timing, gatherRespawnMs: () => 900 };
    try {
      const a = await join((await newMember('기다림이')).token);
      const b = await join((await newMember('구경꾼')).token);
      const spot = flowers[1];
      await standAt(a, spot);
      await standAt(b, spot);
      a.room.send(MESSAGE.GATHER, { spotId: spot.id });
      await until(() => depleted(a).includes(spot.id) && depleted(b).includes(spot.id));
      const nodes = serverRoom(a)['activities'].gatherNodes;
      const at = nodes.respawnTimeOf(spot.id)!;
      expect(at).toBeGreaterThan(Date.now());

      // 클라가 시각·재생성 값을 지어내 보내도 (스키마가 장소 id 만 받는다) 일찍 나타나지 않는다
      b.room.send(MESSAGE.GATHER, { spotId: spot.id, readyAt: 0, respawnMs: 0, now: Date.now() + 3_600_000 });
      await until(() => gatherResults(b).length === 1);
      expect(gatherResults(b)[0].ok).toBe(false);
      expect(nodes.respawnTimeOf(spot.id)).toBe(at);
      await sleep(Math.max(0, at - Date.now() - 400));
      expect(depleted(a)).toContain(spot.id);
      expect(depleted(b)).toContain(spot.id);

      // 시간이 지나면 두 사람 모두에게 다시 나타나고, 다시 딸 수 있다
      await until(() => !depleted(a).includes(spot.id) && !depleted(b).includes(spot.id), 3000);
      expect(Date.now()).toBeGreaterThanOrEqual(at);
      await sleep(1300); // b 의 앞 요청 동작 시간
      b.room.send(MESSAGE.GATHER, { spotId: spot.id });
      await until(() => gatherResults(b).length === 2);
      expect(gatherResults(b)[1].ok).toBe(true);
      await leaveAll(a, b);
    } finally {
      VillageRoom.timing = { ...VillageRoom.timing, gatherRespawnMs: () => 60_000 };
    }
  });

  it('여러 사람이 같은 장소를 동시에 요청해도 한 명만 얻는다. 한 사람이 연타해도 한 번만 얻는다', async () => {
    const members = await Promise.all(['동시1', '동시2', '동시3'].map((n) => newMember(n)));
    const js: Joined[] = [];
    for (const m of members) js.push(await join(m.token));
    const spot = flowers[2];
    for (const j of js) await standAt(j, spot);
    for (const j of js) for (let k = 0; k < 3; k++) j.room.send(MESSAGE.GATHER, { spotId: spot.id });
    await until(() => js.every((j) => gatherResults(j).length >= 1));
    await sleep(300);
    const oks = js.flatMap((j) => gatherResults(j).filter((r) => r.ok));
    expect(oks).toHaveLength(1);
    const item = oks[0].reward!.items[0].itemId;
    const got = await Promise.all(members.map((m) => dbQty(m.userId, item)));
    expect(got.filter((q) => q > 0)).toHaveLength(1);
    expect(got.reduce((a, b) => a + b, 0)).toBe(oks[0].reward!.items.filter((i) => i.itemId === item).reduce((a, i) => a + i.quantity, 0));
    await leaveAll(...js);
  });

  it('꽃밭 꽃은 한 사람이 딴 뒤 대기 시간 동안 다른 꽃도 딸 수 없다 (다른 채집물은 된다)', async () => {
    const m = await newMember('꽃바구니');
    const j = await join(m.token);
    await standAt(j, flowers[10]);
    j.room.send(MESSAGE.GATHER, { spotId: flowers[10].id });
    await until(() => gatherResults(j).length === 1);
    expect(gatherResults(j)[0].ok).toBe(true);
    await sleep(1300); // 채집 동작 시간
    await standAt(j, flowers[11]);
    j.room.send(MESSAGE.GATHER, { spotId: flowers[11].id });
    await until(() => gatherResults(j).length === 2);
    expect(gatherResults(j)[1]).toMatchObject({ ok: false });
    expect(gatherResults(j)[1].message).toMatch(/꽃은 \d+초 뒤에 다시 딸 수 있어요/);
    // 그 꽃은 사라지지 않았다 (다른 사람은 딸 수 있다)
    expect(depleted(j)).not.toContain(flowers[11].id);
    // 도토리나무는 된다 (다른 테스트가 쓰는 첫 번째 나무 말고 마지막 나무)
    const lastOak = GATHER_SPOTS.filter((s) => s.kind === 'oakTree').at(-1)!;
    const nearOak = standableNear(lastOak.x, lastOak.z, 0.9, lastOak.reach);
    await teleport(j, nearOak.x, nearOak.z);
    j.room.send(MESSAGE.GATHER, { spotId: lastOak.id });
    await until(() => gatherResults(j).length === 3);
    expect(gatherResults(j)[2].ok).toBe(true);
    expect(gatherResults(j)[2].reward!.currency).toBeGreaterThanOrEqual(5);
    expect(gatherResults(j)[2].reward!.currency).toBeLessThanOrEqual(10);
    await leaveAll(j);
  });

  it('공용 집·개인 집 안에서는 딸 수 없고, 앉거나 누운 채로도 딸 수 없다', async () => {
    const j = await join((await newMember('집순이')).token);
    const spot = flowers[3];
    await standAt(j, spot);
    const p = serverRoom(j).state.players.get(j.room.sessionId)!;
    for (const space of ['house-sky', 'home:00000000-0000-4000-8000-000000000000']) {
      p.space = space;
      const before = j.rejected.length;
      j.room.send(MESSAGE.GATHER, { spotId: spot.id });
      await until(() => j.rejected.length > before);
      expect(j.rejected[j.rejected.length - 1].action).toBe('gather');
    }
    p.space = '';
    p.furnitureAction = 'sit';
    const before = j.rejected.length;
    j.room.send(MESSAGE.GATHER, { spotId: spot.id });
    await until(() => j.rejected.length > before);
    expect(j.rejected[j.rejected.length - 1].reason).toContain('앉거나 누운');
    p.furnitureAction = '';
    expect(gatherResults(j)).toHaveLength(0);
    expect(serverRoom(j)['activities'].gatherNodes.availability(spot.id)).toBe('available');
    await leaveAll(j);
  });

  it('다른 마을의 채집 상태에는 영향이 없다', async () => {
    const o2 = await auth.createUser('neighbor-owner@test.local', 'password-1234', '이웃촌장');
    const created = await api('POST', '/villages', o2.accessToken, { name: '이웃 마을' });
    expect(created.status).toBe(201);
    expect((await api('PUT', '/me/character', o2.accessToken, { name: '이웃촌장', species: 'cat', colorId: 'cheese' })).status).toBe(200);
    const other = await join(o2.accessToken, created.body.villageId);
    const here = await join((await newMember('이쪽')).token);
    expect(other.room.roomId).not.toBe(here.room.roomId);
    const spot = flowers[4];
    await standAt(here, spot);
    here.room.send(MESSAGE.GATHER, { spotId: spot.id });
    await until(() => depleted(here).includes(spot.id));
    await sleep(200);
    expect(depleted(other)).toEqual([]);
    expect(serverRoom(other)['activities'].gatherNodes.availability(spot.id)).toBe('available');
    await leaveAll(other, here);
  });

  it('서버 재시작(방이 새로 열림)하면 모든 장소가 다시 나와 있고, 닫힌 방에는 남는 상태가 없다', async () => {
    const m = await newMember('재시작');
    const j = await join(m.token);
    const spot = flowers[6];
    await standAt(j, spot);
    j.room.send(MESSAGE.GATHER, { spotId: spot.id });
    await until(() => depleted(j).includes(spot.id));
    const oldRoom = serverRoom(j);
    const oldNodes = oldRoom['activities'].gatherNodes;
    expect(oldNodes.depletedCount).toBe(1);
    await leaveAll(j);
    await until(() => colyseus.getRoomById(oldRoom.roomId) === undefined);
    expect(oldNodes.depletedCount).toBe(0);

    const back = await join(m.token);
    expect(back.room.roomId).not.toBe(oldRoom.roomId);
    expect(depleted(back)).toEqual([]);
    expect(serverRoom(back)['activities'].gatherNodes.availability(spot.id)).toBe('available');
    await leaveAll(back);
  });

  it('도토리나무에서는 도토리(재화)를 줍는다. 멀거나 없는 장소는 거절', async () => {
    const m = await newMember('다람이');
    const j = await join(m.token);
    const before = latest(j).currency;
    j.room.send(MESSAGE.GATHER, { spotId: oak.id });
    await until(() => j.rejected.some((x) => x.action === 'gather'));
    j.room.send(MESSAGE.GATHER, { spotId: 'tree-없음' });
    await until(() => j.rejected.filter((x) => x.action === 'gather').length === 2);

    const spot = standableNear(oak.x, oak.z, 0.9, oak.reach);
    await teleport(j, spot.x, spot.z);
    j.room.send(MESSAGE.GATHER, { spotId: oak.id });
    await until(() => j.results.length === 1);
    expect(j.results[0].ok).toBe(true);
    await until(() => latest(j).currency > before);
    await leaveAll(j);
  });

  it('동시에 두 번 요청해도 한 번만 얻는다 (DB 가 막음)', async () => {
    const m = await newMember('쌍둥이손');
    const reward = { items: [{ itemId: 'apple' as const, quantity: 1 }], currency: 0 };
    const results = await Promise.all([1, 2, 3].map(() => repo.gather(m.userId, villageId, 'roundTree-99', reward, 300)));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await dbQty(m.userId, 'apple')).toBe(1);
  });

  it('저장 응답이 끊기면 얻었다고 알리지 않고 저장 문제를 알린다. 결과 확인 전에는 장소를 되돌리지 않고, 저장되지 않음이 확인되면 되돌린다 (Stage 5-6)', async () => {
    const m = await newMember('불운이');
    const j = await join(m.token);
    const other = GATHER_SPOTS.filter((s) => s.kind === 'flower')[5];
    const spot = standableNear(other.x, other.z, 0, 0.8);
    await teleport(j, spot.x, spot.z);
    const spy = vi.spyOn(VillageRoom.activityRepo!, 'gather').mockRejectedValueOnce(new Error('DB 연결 끊김'));
    j.room.send(MESSAGE.GATHER, { spotId: other.id });
    await until(() => j.saves.some((s) => s.what === 'activity'));
    expect(j.results).toHaveLength(0);
    spy.mockRestore();
    // Stage 5-6: 저장됐는지 모르는 동안은 사라진 채로 둔다 (다른 사람 화면에 일찍 다시 나타나지 않게)
    expect(serverRoom(j)['activities'].gatherNodes.availability(other.id)).toBe('depleted');
    await until(() => depleted(j).includes(other.id)); // 방 상태가 클라에 도착할 때까지
    // 서버가 같은 사건 id 로 결과를 확인 → 이번 요청은 DB 에 닿지 않았으므로 "저장 안 됨" 확정 → 다시 나와 있다
    await until(() => serverRoom(j)['activities'].gatherNodes.availability(other.id) === 'available', 8000);
    await until(() => !depleted(j).includes(other.id));
    expect(j.results).toHaveLength(0);
    expect(serverRoom(j)['activities'].unresolvedGatherCount).toBe(0);
    await leaveAll(j);
  });
});

describe('나무 베기 (업데이트 4)', () => {
  const trees = GATHER_SPOTS.filter((s) => s.kind === 'chopTree');
  const depleted = (j: Joined) => [...(j.room.state.gatherDepleted?.keys?.() ?? [])] as string[];
  const gatherResults = (j: Joined) => j.results.filter((r) => r.kind === 'gather');
  async function standAtTree(j: Joined, spot: (typeof GATHER_SPOTS)[number]) {
    const p = standableNear(spot.x, spot.z, 0.9, spot.reach);
    await teleport(j, p.x, p.z);
  }

  it('베면 나뭇가지 10개, 도끼질 동작이 모두에게 보이고, 나무는 모두에게서 10~30분 동안 사라진다', async () => {
    // 이 테스트만 실제 규칙(종류별 시간)으로
    const saved = VillageRoom.timing;
    VillageRoom.timing = { ...VillageRoom.timing, gatherRespawnMs: (r, kind) => rollRespawnMsFor(kind, r) };
    try {
      const am = await newMember('나무꾼');
      const a = await join(am.token);
      const b = await join((await newMember('구경나무')).token);
      const tree = trees[0];
      const before = await dbQty(am.userId, 'branch');
      await standAtTree(a, tree);
      a.room.send(MESSAGE.GATHER, { spotId: tree.id });
      await until(() => b.room.state.players.get(a.room.sessionId)?.action === 'chop');
      await until(() => gatherResults(a).length === 1);
      expect(gatherResults(a)[0]).toMatchObject({ ok: true, reward: { items: [{ itemId: 'branch', quantity: 10 }], currency: 0 } });
      expect(await dbQty(am.userId, 'branch')).toBe(before + 10);
      await until(() => depleted(a).includes(tree.id) && depleted(b).includes(tree.id));
      const at = serverRoom(a)['activities'].gatherNodes.respawnTimeOf(tree.id)!;
      expect(at - Date.now()).toBeGreaterThan(60_000 * 9);
      expect(at - Date.now()).toBeLessThanOrEqual(60_000 * 30);
      await leaveAll(a, b);
    } finally {
      VillageRoom.timing = saved;
    }
  });

  it('도끼질이 끝나기 전(서버 시계)에는 나뭇가지도 없고 나무도 모두에게 서 있다. 끝나면 받고 쓰러진다', async () => {
    const saved = VillageRoom.timing;
    VillageRoom.timing = { ...VillageRoom.timing, chopActionMs: 1500 };
    try {
      const am = await newMember('느린도끼');
      const a = await join(am.token);
      const b = await join((await newMember('나무구경')).token);
      const tree = trees[2];
      const before = await dbQty(am.userId, 'branch');
      await standAtTree(a, tree);
      a.room.send(MESSAGE.GATHER, { spotId: tree.id });
      await until(() => b.room.state.players.get(a.room.sessionId)?.action === 'chop');
      await sleep(700);
      expect(gatherResults(a)).toHaveLength(0);
      expect(await dbQty(am.userId, 'branch')).toBe(before);
      expect(depleted(a)).not.toContain(tree.id);
      expect(depleted(b)).not.toContain(tree.id);
      // 베는 중에는 다른 사람이 같은 나무를 벨 수 없다
      await standAtTree(b, tree);
      b.room.send(MESSAGE.GATHER, { spotId: tree.id });
      await until(() => gatherResults(b).length === 1);
      expect(gatherResults(b)[0].ok).toBe(false);
      expect(gatherResults(b)[0].message).toContain('베고 있거나');
      await until(() => gatherResults(a).length === 1, 4000);
      expect(gatherResults(a)[0].ok).toBe(true);
      expect(await dbQty(am.userId, 'branch')).toBe(before + 10);
      await until(() => depleted(a).includes(tree.id) && depleted(b).includes(tree.id));
      await leaveAll(a, b);
    } finally {
      VillageRoom.timing = saved;
    }
  });

  it('베는 도중에 걸으면 멈추고, 나뭇가지는 없으며 나무는 그대로 남는다', async () => {
    const saved = VillageRoom.timing;
    VillageRoom.timing = { ...VillageRoom.timing, chopActionMs: 1500 };
    try {
      const am = await newMember('멈춘도끼');
      const a = await join(am.token);
      const tree = trees[3];
      const before = await dbQty(am.userId, 'branch');
      await standAtTree(a, tree);
      a.room.send(MESSAGE.GATHER, { spotId: tree.id });
      await until(() => me(a).action === 'chop');
      // 나무에서 멀어지는 방향 (한 번만 계산 — 걷는 동안 위치가 바뀐다)
      const ox = me(a).x - tree.x;
      const oz = me(a).z - tree.z;
      const d = Math.hypot(ox, oz) || 1;
      const away = { dx: ox / d, dz: oz / d };
      for (let i = 1; i <= 4; i++) {
        a.room.send(MESSAGE.INPUT, { seq: i, ...away });
        await sleep(33);
      }
      await until(() => gatherResults(a).length === 1);
      expect(gatherResults(a)[0]).toMatchObject({ ok: false });
      expect(gatherResults(a)[0].message).toContain('나무 베기를 멈췄어요');
      await sleep(1600);
      expect(await dbQty(am.userId, 'branch')).toBe(before);
      expect(depleted(a)).not.toContain(tree.id);
      expect(serverRoom(a)['activities'].gatherNodes.availability(tree.id)).toBe('available');
      expect(me(a).action).toBe('');
      await leaveAll(a);
    } finally {
      VillageRoom.timing = saved;
    }
  });

  it('이미 베인 나무는 거절되고, 두 사람이 동시에 베면 한 명만 성공한다', async () => {
    const members = await Promise.all(['동시도끼1', '동시도끼2'].map((n) => newMember(n)));
    const js: Joined[] = [];
    for (const m of members) js.push(await join(m.token));
    const tree = trees[1];
    for (const j of js) await standAtTree(j, tree);
    for (const j of js) j.room.send(MESSAGE.GATHER, { spotId: tree.id });
    await until(() => js.every((j) => gatherResults(j).length >= 1));
    const oks = js.flatMap((j) => gatherResults(j).filter((r) => r.ok));
    expect(oks).toHaveLength(1);
    const got = await Promise.all(members.map((m) => dbQty(m.userId, 'branch')));
    expect(got.sort((x, y) => x - y)).toEqual([0, 10]);
    // 다시 시도해도 거절 (사라진 채)
    const loser = js.find((j) => !gatherResults(j)[0].ok)!;
    await sleep(2200);
    loser.room.send(MESSAGE.GATHER, { spotId: tree.id });
    await until(() => gatherResults(loser).length === 2);
    expect(gatherResults(loser)[1].ok).toBe(false);
    await leaveAll(...js);
  });
});

describe('은색 동전과 분수 (업데이트 1)', () => {
  const coins = GATHER_SPOTS.filter((s) => s.kind === 'silverCoin');
  const depleted = (j: Joined) => [...(j.room.state.gatherDepleted?.keys?.() ?? [])] as string[];
  const gatherResults = (j: Joined) => j.results.filter((r) => r.kind === 'gather');
  const wishResults = (j: Joined) => j.results.filter((r) => r.kind === 'wish');
  const wishRejects = (j: Joined) => j.rejected.filter((r) => r.action === 'wish');
  const giveCoins = (userId: string, n: number) =>
    pg.query(
      `insert into public.inventory_items (user_id, item_id, quantity) values ($1, 'silver_coin', $2)
       on conflict (user_id, item_id) do update set quantity = excluded.quantity`,
      [userId, n],
    );
  /** 서버에서 그 집 안으로 옮긴다 (입장 절차는 house.test 가 따로 확인) */
  async function putInside(j: Joined, space: string, x: number, z: number) {
    const p = serverRoom(j).state.players.get(j.room.sessionId)!;
    p.space = space;
    await teleport(j, x, z);
  }
  /** 분수 둘레의 설 수 있는 자리 */
  const byFountain = () => standableNear(PLAZA.x, PLAZA.z, WISH.minDist + 0.2, WISH.maxDist - 0.2);
  /** 업데이트 24-C: 1분 기다린 것과 같게 — 서버 메모리 대기를 지우고 DB 기록 시각을 2분 앞으로 */
  async function afterWishCooldown(j: Joined, userId: string) {
    serverRoom(j)['activities'].wish['lastThrowAt'].clear();
    await pg.query(`update public.wish_events set created_at = created_at - interval '2 minutes' where user_id = $1`, [userId]);
  }

  it('공용 집 안에서 주우면 가방에 은색 동전, 그 자리는 모두에게서 5~10분 동안 사라진다', async () => {
    const saved = VillageRoom.timing;
    VillageRoom.timing = { ...VillageRoom.timing, gatherRespawnMs: (r, kind) => rollRespawnMsFor(kind, r) };
    try {
      const am = await newMember('동전줍기');
      const a = await join(am.token);
      const b = await join((await newMember('동전구경')).token);
      const coin = coins[0];
      await putInside(a, coin.space!, coin.x + 0.3, coin.z);
      a.room.send(MESSAGE.GATHER, { spotId: coin.id });
      await until(() => gatherResults(a).length === 1);
      expect(gatherResults(a)[0]).toMatchObject({ ok: true, reward: { items: [{ itemId: 'silver_coin', quantity: 1 }], currency: 0 } });
      expect(await dbQty(am.userId, 'silver_coin')).toBe(1);
      await until(() => qty(a, 'silver_coin') === 1);
      await until(() => depleted(a).includes(coin.id) && depleted(b).includes(coin.id));
      const at = serverRoom(a)['activities'].gatherNodes.respawnTimeOf(coin.id)!;
      expect(at - Date.now()).toBeGreaterThan(60_000 * 4.9);
      expect(at - Date.now()).toBeLessThanOrEqual(60_000 * 10);
      await leaveAll(a, b);
    } finally {
      VillageRoom.timing = saved;
    }
  });

  it('집 밖(마을)·다른 집·개인 집에서 실내 동전 id 로 요청하면 거절, 집 안에서 마을 채집물도 거절', async () => {
    const am = await newMember('동전몰래');
    const a = await join(am.token);
    const coin = coins.find((c) => c.space === 'house-peach')!;
    const tries: [string, number, number][] = [
      ['', coin.x, coin.z], // 마을이지만 좌표만 동전 자리 (서버 위치는 실내 좌표)
      ['', 0, 8],
      ['house-sky', coin.x - 0, coin.z - 30], // 다른 집의 같은 자리
      ['home:00000000-0000-4000-8000-000000000000', coin.x, coin.z],
    ];
    for (const [space, x, z] of tries) {
      const p = serverRoom(a).state.players.get(a.room.sessionId)!;
      p.space = space;
      p.x = x;
      p.z = z;
      const before = a.rejected.length;
      a.room.send(MESSAGE.GATHER, { spotId: coin.id });
      await until(() => a.rejected.length > before);
      expect(a.rejected.at(-1)!.action).toBe('gather');
    }
    // 집 안에서 마을 꽃 id
    const flower = GATHER_SPOTS.find((s) => s.kind === 'flower')!;
    await putInside(a, 'house-sky', 100, 0);
    const before = a.rejected.length;
    a.room.send(MESSAGE.GATHER, { spotId: flower.id });
    await until(() => a.rejected.length > before);
    expect(a.rejected.at(-1)!.reason).toContain('집 안에서는');
    expect(gatherResults(a)).toHaveLength(0);
    expect(await dbQty(am.userId, 'silver_coin')).toBe(0);
    expect(serverRoom(a)['activities'].gatherNodes.availability(coin.id)).toBe('available');
    await leaveAll(a);
  });

  it('분수 둘레에서 던지면 동전이 1개 줄고 멘트가 나온다. 던지는 동작이 다른 사람에게도 보인다', async () => {
    const am = await newMember('소원');
    const a = await join(am.token);
    const b = await join((await newMember('소원구경')).token);
    await giveCoins(am.userId, 2);
    const spot = byFountain();
    await teleport(a, spot.x, spot.z);
    a.room.send(MESSAGE.THROW_COIN, {});
    await until(() => b.room.state.players.get(a.room.sessionId)?.action === 'throwCoin');
    await until(() => wishResults(a).length === 1);
    const r = wishResults(a)[0];
    expect(r.ok).toBe(true);
    const lines: readonly string[] = WISH_LINES;
    expect(lines.includes(r.message) || r.message.startsWith('어? 분수 바닥에서 무언가 반짝여요!')).toBe(true);
    expect(await dbQty(am.userId, 'silver_coin')).toBe(1);
    await until(() => qty(a, 'silver_coin') === 1);
    // 분수를 바라본다
    const p = serverRoom(a).state.players.get(a.room.sessionId)!;
    expect(p.rotY).toBeCloseTo(Math.atan2(PLAZA.x - p.x, PLAZA.z - p.z), 5);
    await leaveAll(a, b);
  });

  it('업데이트 2: 모모의 소원 퀘스트를 진행 중이면, 던진 동전이 진행도로 세진다 (동전이 없어 실패하면 세지 않음)', async () => {
    const am = await newMember('소원셋');
    await pg.query(`insert into public.player_quests (user_id, quest_id, status) values ($1, 'momo_fountain_wish', 'active')`, [am.userId]);
    const a = await join(am.token);
    await giveCoins(am.userId, 1);
    const spot = byFountain();
    await teleport(a, spot.x, spot.z);
    a.room.send(MESSAGE.THROW_COIN, {});
    await until(() => a.quests.some((q) => q.state.current?.progress.wish === 1));
    // 대기 시간이 지난 뒤 동전 없이 던지면 실패, 진행도는 그대로
    await afterWishCooldown(a, am.userId);
    a.room.send(MESSAGE.THROW_COIN, {});
    await until(() => wishResults(a).length === 2);
    expect(wishResults(a)[1].ok).toBe(false);
    const row = await pg.query<{ progress: Record<string, number> }>(`select progress from public.player_quests where user_id = $1`, [am.userId]);
    expect(row.rows[0].progress).toEqual({ wish: 1 });
    await leaveAll(a);
  });

  it('1분 안에 다시 던지면 거절(남은 시간), 동전이 0개면 거절 (안내 멘트), 분수에서 멀거나 집 안이면 거절', async () => {
    const am = await newMember('연속소원');
    const a = await join(am.token);
    await giveCoins(am.userId, 1);
    const spot = byFountain();
    await teleport(a, spot.x, spot.z);
    a.room.send(MESSAGE.THROW_COIN, {});
    await until(() => wishResults(a).length === 1);
    expect(wishResults(a)[0].ok).toBe(true);
    // 곧바로 다시: 대기 시간
    a.room.send(MESSAGE.THROW_COIN, {});
    await until(() => wishRejects(a).length === 1);
    expect(wishRejects(a)[0].retryInMs).toBeGreaterThan(55_000);
    expect(wishRejects(a)[0].retryInMs).toBeLessThanOrEqual(WISH.cooldownMs);
    // 대기 시간이 지나도 동전이 없으면
    await afterWishCooldown(a, am.userId);
    a.room.send(MESSAGE.THROW_COIN, {});
    await until(() => wishResults(a).length === 2);
    expect(wishResults(a)[1]).toMatchObject({ ok: false, message: NO_COIN_MESSAGE });
    expect(await dbQty(am.userId, 'silver_coin')).toBe(0);
    // 동전이 있어도 멀면 / 집 안이면 거절 (동전은 그대로)
    await giveCoins(am.userId, 3);
    const far = standableNear(PLAZA.x, PLAZA.z, WISH.maxDist + 1, WISH.maxDist + 3);
    await teleport(a, far.x, far.z);
    a.room.send(MESSAGE.THROW_COIN, {});
    await until(() => wishRejects(a).length === 2);
    expect(wishRejects(a)[1].reason).toContain('분수 가까이');
    await putInside(a, 'house-sky', 100, 0);
    a.room.send(MESSAGE.THROW_COIN, {});
    await until(() => wishRejects(a).length === 3);
    expect(wishRejects(a)[2].reason).toContain('집 안에서는');
    expect(await dbQty(am.userId, 'silver_coin')).toBe(3);
    expect(wishResults(a)).toHaveLength(2);
    await leaveAll(a);
  });

  it('업데이트 24-C: 서버를 다시 켜서 메모리 기록이 없어도 DB 가 1분 쿨타임을 지킨다 (동전 그대로, 남은 시간 알려 줌)', async () => {
    const am = await newMember('재시작소원');
    const a = await join(am.token);
    await giveCoins(am.userId, 2);
    const spot = byFountain();
    await teleport(a, spot.x, spot.z);
    a.room.send(MESSAGE.THROW_COIN, {});
    await until(() => wishResults(a).length === 1);
    // 서버 재시작 흉내: 메모리 대기만 지운다 (DB 기록은 방금 것)
    serverRoom(a)['activities'].wish['lastThrowAt'].clear();
    a.room.send(MESSAGE.THROW_COIN, {});
    await until(() => wishRejects(a).length === 1);
    expect(wishRejects(a)[0].reason).toContain('기다려');
    expect(wishRejects(a)[0].retryInMs).toBeGreaterThan(50_000);
    expect(await dbQty(am.userId, 'silver_coin')).toBe(1);
    // 메모리도 DB 시각에 맞춰져서, 곧바로 다시 보내면 DB 까지 가지 않고 거절
    a.room.send(MESSAGE.THROW_COIN, {});
    await until(() => wishRejects(a).length === 2);
    expect(wishRejects(a)[1].retryInMs).toBeGreaterThan(50_000);
    expect(await dbQty(am.userId, 'silver_coin')).toBe(1);
    await leaveAll(a);
  });

  it('업데이트 24-C: 다이아가 나오면 💎 1개가 가방에 들어오고 특별 멘트 (서버 굴림 고정)', async () => {
    const am = await newMember('다이아소원');
    const a = await join(am.token);
    await giveCoins(am.userId, 1);
    const spot = byFountain();
    await teleport(a, spot.x, spot.z);
    const roll = vi.spyOn(Math, 'random').mockReturnValue(0.01);
    try {
      a.room.send(MESSAGE.THROW_COIN, {});
      await until(() => wishResults(a).length === 1);
    } finally {
      roll.mockRestore();
    }
    expect(wishResults(a)[0]).toMatchObject({
      ok: true,
      message: '✨💎 분수가 다이아몬드를 돌려줬어요!',
      reward: { items: [{ itemId: 'diamond', quantity: 1 }], currency: 0 },
    });
    expect(await dbQty(am.userId, 'diamond')).toBe(1);
    expect(await dbQty(am.userId, 'silver_coin')).toBe(0);
    await leaveAll(a);
  });
});

describe('땅 채집물 (Stage 5-2: 들꽃·버섯·나뭇가지)', () => {
  const ground = (kind: string) => GATHER_SPOTS.filter((s) => s.kind === kind);
  const depleted = (j: Joined) => [...(j.room.state.gatherDepleted?.keys?.() ?? [])] as string[];
  const gatherResults = (j: Joined) => j.results.filter((r) => r.kind === 'gather');
  async function standAt(j: Joined, spot: (typeof GATHER_SPOTS)[number]) {
    const p = standableNear(spot.x, spot.z, 0, Math.min(0.8, spot.reach));
    await teleport(j, p.x, p.z);
  }

  it('세 종류 모두 딸 수 있고, 아이템 1개는 딴 사람 가방에만 들어간다', async () => {
    const am = await newMember('줍줍이');
    const bm = await newMember('옆사람');
    const a = await join(am.token);
    const b = await join(bm.token);
    const kinds = ['wildflower', 'mushroom', 'branch'] as const;
    for (const [i, kind] of kinds.entries()) {
      const spot = ground(kind)[0];
      await standAt(a, spot);
      a.room.send(MESSAGE.GATHER, { spotId: spot.id });
      await until(() => gatherResults(a).length === i + 1);
      const r = gatherResults(a)[i];
      expect(r).toMatchObject({ ok: true, reward: { items: [{ itemId: kind, quantity: 1 }], currency: 0 } });
      await until(() => qty(a, kind) === 1);
      expect(await dbQty(am.userId, kind)).toBe(1);
      expect(await dbQty(bm.userId, kind)).toBe(0);
      await until(() => depleted(b).includes(spot.id));
      await sleep(1300); // 앞 동작이 끝나야 다음 채집
    }
    await leaveAll(a, b);
  });

  it('딴 장소는 다른 사람에게서 사라지고 딸 수 없다. 서버가 정한 시간이 지나면 다시 나타나 딸 수 있다', async () => {
    VillageRoom.timing = { ...VillageRoom.timing, gatherRespawnMs: () => 900 };
    try {
      const a = await join((await newMember('버섯따기')).token);
      const bm = await newMember('버섯구경');
      const b = await join(bm.token);
      const spot = ground('mushroom')[1];
      await standAt(a, spot);
      await standAt(b, spot);
      a.room.send(MESSAGE.GATHER, { spotId: spot.id });
      await until(() => depleted(a).includes(spot.id) && depleted(b).includes(spot.id));
      b.room.send(MESSAGE.GATHER, { spotId: spot.id });
      await until(() => gatherResults(b).length === 1);
      expect(gatherResults(b)[0]).toMatchObject({ ok: false });
      expect(await dbQty(bm.userId, 'mushroom')).toBe(0);
      await until(() => !depleted(a).includes(spot.id) && !depleted(b).includes(spot.id), 3000);
      await sleep(1300);
      b.room.send(MESSAGE.GATHER, { spotId: spot.id });
      await until(() => gatherResults(b).length === 2);
      expect(gatherResults(b)[1]).toMatchObject({ ok: true, reward: { items: [{ itemId: 'mushroom', quantity: 1 }] } });
      expect(await dbQty(bm.userId, 'mushroom')).toBe(1);
      await leaveAll(a, b);
    } finally {
      VillageRoom.timing = { ...VillageRoom.timing, gatherRespawnMs: () => 60_000 };
    }
  });

  it('멀리서·집 안에서·없는 id 는 거절, 다른 마을에는 영향 없음', async () => {
    const j = await join((await newMember('규칙지킴')).token);
    const flowerSpot = ground('wildflower')[2];
    // 멀리서
    await teleport(j, 0, 3);
    j.room.send(MESSAGE.GATHER, { spotId: flowerSpot.id });
    await until(() => j.rejected.filter((x) => x.action === 'gather').length === 1);
    // 없는 id (비슷한 이름)
    j.room.send(MESSAGE.GATHER, { spotId: 'wildflower-99' });
    await until(() => j.rejected.filter((x) => x.action === 'gather').length === 2);
    // 집 안
    await standAt(j, flowerSpot);
    const p = serverRoom(j).state.players.get(j.room.sessionId)!;
    p.space = 'house-sky';
    j.room.send(MESSAGE.GATHER, { spotId: flowerSpot.id });
    await until(() => j.rejected.filter((x) => x.action === 'gather').length === 3);
    p.space = '';
    expect(gatherResults(j)).toHaveLength(0);
    expect(serverRoom(j)['activities'].gatherNodes.availability(flowerSpot.id)).toBe('available');

    // 다른 마을
    const o2 = await auth.createUser('neighbor2-owner@test.local', 'password-1234', '둘째촌장');
    const created = await api('POST', '/villages', o2.accessToken, { name: '둘째 이웃 마을' });
    expect(created.status).toBe(201);
    expect((await api('PUT', '/me/character', o2.accessToken, { name: '둘째촌장', species: 'cat', colorId: 'cheese' })).status).toBe(200);
    const other = await join(o2.accessToken, created.body.villageId);
    expect(other.room.roomId).not.toBe(j.room.roomId);
    await sleep(1300);
    j.room.send(MESSAGE.GATHER, { spotId: flowerSpot.id });
    await until(() => depleted(j).includes(flowerSpot.id));
    expect(gatherResults(j)[0]).toMatchObject({ ok: true });
    await sleep(200);
    expect(depleted(other)).toEqual([]);
    expect(serverRoom(other)['activities'].gatherNodes.availability(flowerSpot.id)).toBe('available');
    await leaveAll(other, j);
  });
});

describe('새 주민 나루·보리 (Stage 5-2)', () => {
  it('방에 나루·보리가 있고, 가까이 가면 정해진 첫 대사(선물 없음)·친밀도 저장. 멀거나 없는 주민은 거절', async () => {
    const m = await newMember('새친구');
    const j = await join(m.token);
    for (const id of ['naru', 'bori']) expect(j.room.state.villagers.get(id)).toBeDefined();
    const before = { currency: latest(j).currency, items: latest(j).inventory.length };

    const naru = await talkTo(j, 'naru');
    expect(naru.lines).toHaveLength(4);
    expect(naru.lines[0]).toBe('안녕! 나는 나루야. 숲에는 신기한 것들이 정말 많아. 천천히 둘러봐!');
    expect(naru.lines.join(' ')).toContain('새친구');
    expect(naru.gift).toBeUndefined();
    await sleep(1300);
    const bori = await talkTo(j, 'bori');
    expect(bori.lines).toHaveLength(4);
    expect(bori.lines[0]).toBe('안녕! 나는 보리야. 숲을 돌아다니면서 이것저것 모아보는 걸 좋아해!');
    expect(bori.gift).toBeUndefined();
    await sleep(1300);
    const again = await talkTo(j, 'naru');
    expect(again.visits).toBe(2);
    expect(again.lines.join(' ')).toContain('새친구');
    expect(latest(j).currency).toBe(before.currency);
    expect(latest(j).inventory.length).toBe(before.items);

    // 멀리서
    await sleep(1300);
    await teleport(j, -20, 8);
    j.room.send(MESSAGE.TALK, { villagerId: 'bori', hour: 10 });
    await until(() => j.rejected.some((r) => r.action === 'talk'));
    const talks = j.talks.length;
    // 집 안에서는 대화할 수 없다
    const v = serverRoom(j).state.villagers.get('naru')!;
    const near = standableNear(v.x, v.z, 0.9, 2);
    await teleport(j, near.x, near.z);
    const p = serverRoom(j).state.players.get(j.room.sessionId)!;
    p.space = 'house-sky';
    const rej = j.rejected.length;
    j.room.send(MESSAGE.TALK, { villagerId: 'naru', hour: 10 });
    await until(() => j.rejected.length > rej);
    p.space = '';
    // 없는 주민 id 는 메시지 검사(VILLAGER_IDS 목록)에서 막힌다 → 대화도 저장도 없음 (잘못된 메시지라 연결도 끊긴다: 기존 동작)
    j.room.send(MESSAGE.TALK, { villagerId: 'neoguri', hour: 10 });
    await sleep(300);
    expect(j.talks.length).toBe(talks);
    const rows = await pg.query<{ villager_id: string; visits: number }>('select villager_id, visits from public.villager_friendship where user_id = $1 order by villager_id', [m.userId]);
    expect(rows.rows).toEqual([
      { villager_id: 'bori', visits: 1 },
      { villager_id: 'naru', visits: 2 },
    ]);
    await leaveAll(j);
  });
});

describe('텃밭', () => {
  const plot = GARDEN_PLOTS[0];
  const nearPlot = () => standableNear(plot.x, plot.z, 1.2, GARDEN_REACH - 0.1);
  const gardenSend = (j: Joined, action: 'plant' | 'water' | 'harvest') => {
    const n = j.results.length;
    j.room.send(MESSAGE.GARDEN, { plotId: plot.id, action });
    return until(() => j.results.length > n).then(() => j.results[j.results.length - 1]);
  };

  it('심기 → 물 → (자라기) → 물 → (꽃) → 심은 사람이 거두기. 친구도 물을 줄 수 있고, 거두기는 못 한다', async () => {
    const m = await newMember('정원사');
    const friendM = await newMember('이웃집');
    const j = await join(m.token);
    const f = await join(friendM.token);
    await talkTo(j, 'gomdol'); // 꽃씨 3알
    const spot = nearPlot();
    await teleport(j, spot.x, spot.z);
    await teleport(f, spot.x, spot.z);

    expect((await gardenSend(j, 'plant')).ok).toBe(true);
    await until(() => f.room.state.garden.get(plot.id)?.waterCount === 0);
    expect(f.room.state.garden.get(plot.id).plantedByName).toBe('정원사');
    expect(await dbQty(m.userId, 'flower_seed')).toBe(2);
    expect((await gardenSend(f, 'plant')).message).toContain('이미');

    expect((await gardenSend(f, 'water')).ok).toBe(true); // 친구가 물 주기
    await until(() => j.room.state.garden.get(plot.id)?.waterCount === 1);
    expect((await gardenSend(j, 'water')).message).toContain('충분');
    expect((await gardenSend(j, 'harvest')).message).toContain('아직');

    await sleep(GROW_MS + 100);
    expect((await gardenSend(j, 'water')).ok).toBe(true);
    await sleep(GROW_MS + 100);
    expect((await gardenSend(f, 'harvest')).message).toContain('심은 친구');
    const h = await gardenSend(j, 'harvest');
    expect(h.ok).toBe(true);
    expect(h.newEntries).toContain('sunflower');
    await until(() => !f.room.state.garden.has(plot.id));
    expect(await dbQty(m.userId, 'sunflower')).toBe(2);
    await leaveAll(j, f);
  });

  it('텃밭은 DB 에 저장되어 방이 새로 열려도 그대로 (마을 공유)', async () => {
    const m = await newMember('씨앗지기');
    const j = await join(m.token);
    await pg.query(`insert into public.inventory_items (user_id, item_id, quantity) values ($1, 'flower_seed', 1)`, [m.userId]);
    await teleport(j, nearPlot().x, nearPlot().z);
    expect((await gardenSend(j, 'plant')).ok).toBe(true);
    expect((await gardenSend(j, 'plant')).ok).toBe(false);
    await leaveAll(j);
    const o = await join(owner.token);
    expect(o.room.state.garden.get(plot.id)?.plantedByName).toBe('씨앗지기');
    // 꽃씨가 없으면 심을 수 없다
    const plot2 = GARDEN_PLOTS[1];
    await teleport(o, nearPlot().x, nearPlot().z);
    o.room.send(MESSAGE.GARDEN, { plotId: plot2.id, action: 'plant' });
    await until(() => o.results.length === 1);
    expect(o.results[0].message).toContain('꽃씨가 없어요');
    await leaveAll(o);
    await pg.exec('delete from public.garden_plots');
  });
  it('업데이트 22-B: 새 밭(12번째 칸)에 제철 채소를 심으면 절반 시간에 자라고 하나 더 거둔다. 친구가 물을 주면 🌰, 거둘 때 친구 이름', async () => {
    const last = GARDEN_PLOTS[11];
    expect(last.id).toBe('plot-11');
    const near = standableNear(last.x, last.z, 1.2, GARDEN_REACH - 0.1);
    // 지금 서버 시각의 계절이 제철인 씨앗 (서버가 정하는 계절과 같은 계산)
    const season = gameTimeAt(Date.now()).season;
    const seed = (Object.keys(CROP_SEASON) as (keyof typeof CROP_SEASON)[]).find((k) => CROP_SEASON[k] === season)!;
    const crop = seed.replace('_seed', '');
    const m = await newMember('채소지기');
    const fm = await newMember('물뿌리개');
    const j = await join(m.token);
    const f = await join(fm.token);
    await pg.query(`insert into public.inventory_items (user_id, item_id, quantity) values ($1, $2, 1)`, [m.userId, seed]);
    await teleport(j, near.x, near.z);
    await teleport(f, near.x, near.z);
    const send = (who: Joined, action: 'plant' | 'water' | 'harvest', seedId?: string) => {
      const n = who.results.length + who.rejected.length;
      who.room.send(MESSAGE.GARDEN, seedId ? { plotId: last.id, action, seedId } : { plotId: last.id, action });
      return until(() => who.results.length + who.rejected.length > n).then(() => who.results.at(-1)!);
    };
    const planted = await send(j, 'plant', seed);
    expect(planted.ok).toBe(true);
    expect(planted.message).toContain('제철');
    await until(() => f.room.state.garden.get(last.id)?.inSeason === true);
    const before = await (async () => (await pg.query<{ c: number }>('select currency as c from public.player_progress where user_id = $1', [fm.userId])).rows[0].c)();
    const helped = await send(f, 'water');
    expect(helped.ok).toBe(true);
    expect(helped.message).toContain(`🌰 ${GARDEN_HELP_REWARD}`);
    const after = (await pg.query<{ c: number }>('select currency as c from public.player_progress where user_id = $1', [fm.userId])).rows[0].c;
    expect(after - before).toBe(GARDEN_HELP_REWARD);
    // 제철이라 절반 시간이면 다음 물
    await sleep(GROW_MS / 2 + 100);
    const own = await send(j, 'water');
    expect(own.ok).toBe(true);
    expect(own.message).not.toContain('🌰');
    await sleep(GROW_MS / 2 + 100);
    const h = await send(j, 'harvest');
    expect(h.ok).toBe(true);
    expect(h.reward).toEqual({ items: [{ itemId: crop, quantity: 2 }], currency: 0 });
    expect(h.message).toContain('물뿌리개 님이 물을 줬어요');
    expect(await dbQty(m.userId, crop)).toBe(2);
    await leaveAll(j, f);
  });

  it('업데이트 8-4: 복숭아 씨앗을 골라 심고 물 두 번 → 거두면 복숭아. 모르는 씨앗·없는 씨앗은 거절', async () => {
    const tree = GARDEN_PLOTS[2];
    const near = standableNear(tree.x, tree.z, 1.2, GARDEN_REACH - 0.1);
    const m = await newMember('과수원지기');
    const j = await join(m.token);
    await pg.query(`insert into public.inventory_items (user_id, item_id, quantity) values ($1, 'peach_seed', 1), ($1, 'apple', 2)`, [m.userId]);
    await teleport(j, near.x, near.z);
    const send = (msg: Record<string, unknown>) => {
      const n = j.results.length + j.rejected.length;
      j.room.send(MESSAGE.GARDEN, { plotId: tree.id, ...msg });
      return until(() => j.results.length + j.rejected.length > n);
    };
    // 텃밭 작물이 아닌 것(사과)·없는 씨앗(레몬 씨앗)은 심을 수 없다
    await send({ action: 'plant', seedId: 'apple' });
    expect(j.rejected.at(-1)?.reason).toContain('심을 수 없는');
    await send({ action: 'plant', seedId: 'lemon_seed' });
    expect(j.results.at(-1)).toMatchObject({ ok: false });
    expect(j.results.at(-1)!.message).toContain('씨앗이 가방에 없어요');
    expect(j.room.state.garden.has(tree.id)).toBe(false);

    await send({ action: 'plant', seedId: 'peach_seed' });
    expect(j.results.at(-1)).toMatchObject({ ok: true });
    expect(j.results.at(-1)!.message).toContain('복숭아 씨앗을 심었어요');
    await until(() => j.room.state.garden.get(tree.id)?.flowerId === 'peach');
    expect(await dbQty(m.userId, 'peach_seed')).toBe(0);
    await send({ action: 'water' });
    await sleep(GROW_MS + 100);
    await send({ action: 'water' });
    expect(j.results.at(-1)!.message).toContain('열매');
    await sleep(GROW_MS + 100);
    await send({ action: 'harvest' });
    const h = j.results.at(-1)!;
    expect(h).toMatchObject({ ok: true });
    expect(h.message).toContain('복숭아');
    expect(h.reward?.items[0]).toMatchObject({ itemId: 'peach' });
    expect(await dbQty(m.userId, 'peach')).toBeGreaterThanOrEqual(2);
    expect(await dbQty(m.userId, 'sunflower')).toBe(0);
    await leaveAll(j);
    await pg.exec('delete from public.garden_plots');
  });
});

describe('보안 (RLS)', () => {
  it('친밀도·쿨타임은 내 것만, 텃밭은 같은 마을 구성원만 읽을 수 있고, 브라우저는 아무것도 쓸 수 없다', async () => {
    const a = await newMember('가');
    const b = await newMember('나');
    await repo.gather(a.userId, villageId, 'flower-1', { items: [], currency: 0 }, 300);
    await pg.query(`insert into public.garden_plots (village_id, plot_id, planted_by, flower_id) values ($1, 'plot-5', $2, 'sunflower')`, [villageId, a.userId]);
    const outsider = await auth.createUser('outsider8@test.local', 'password-1234', '외부인');
    for (const u of [a, b]) await pg.query('insert into public.player_progress (user_id) values ($1) on conflict do nothing', [u.userId]);
    expect((await repo.talkVillager(a.userId, villageId, 'momo', null, null)).ok).toBe(true);

    expect(await asUser(b.userId, 'select * from public.villager_friendship')).toHaveLength(0);
    expect(await asUser(b.userId, 'select * from public.gather_cooldowns')).toHaveLength(0);
    expect(await asUser(a.userId, 'select * from public.villager_friendship')).toHaveLength(1);
    expect(await asUser(b.userId, 'select * from public.garden_plots')).toHaveLength(1);
    expect(await asUser(outsider.userId, 'select * from public.garden_plots')).toHaveLength(0);

    await expect(asUser(a.userId, `insert into public.inventory_items (user_id, item_id, quantity) values ('${a.userId}', 'koi', 99)`)).rejects.toThrow();
    await expect(asUser(a.userId, `update public.garden_plots set water_count = 2`)).rejects.toThrow();
    await expect(asUser(a.userId, `delete from public.gather_cooldowns`)).rejects.toThrow();
    await expect(asUser(a.userId, `select public.lf_grant_catch('${a.userId}', '${villageId}', '{"items":[{"itemId":"koi","quantity":9}],"currency":0}'::jsonb)`)).rejects.toThrow();
    await expect(asUser(a.userId, `select public.lf_grant_reward('${a.userId}', '{"items":[],"currency":999}'::jsonb)`)).rejects.toThrow();
    // 구성원이 아니면 서버 함수도 거절
    expect((await repo.gather(outsider.userId, villageId, 'flower-2', { items: [], currency: 1 }, 60)).ok).toBe(false);
    await pg.exec('delete from public.garden_plots');
  });
});

describe('구리·철 도구 효과 (업데이트 25-B, 서버가 가진 도구로 정한다)', () => {
  const giveTool = (userId: string, tool: string) => pg.query('insert into public.player_tools (user_id, tool_id) values ($1, $2)', [userId, tool]);
  const pondSpot = () => standableNear(POND.x, POND.z, (FISHING.minDistance + FISHING.maxDistance) / 2, FISHING.maxDistance);

  it('업데이트 26-A 구리 물뿌리개: 마을 텃밭에서 옆 칸에도 물이 가고 보상은 한 번. 없는 사람은 한 칸만', async () => {
    const canM = await newMember('두칸물주기');
    await giveTool(canM.userId, 'copper_watering_can');
    const plainM = await newMember('한칸물주기');
    const farmerM = await newMember('밭주인');
    await pg.exec('delete from public.garden_plots');
    for (const plot of ['plot-0', 'plot-1', 'plot-2']) {
      await pg.query(`insert into public.garden_plots (village_id, plot_id, planted_by, flower_id) values ($1, $2, $3, 'sunflower')`, [villageId, plot, farmerM.userId]);
    }
    const p = await join(plainM.token);
    const c = await join(canM.token);
    // 방 상태의 밭은 방이 열릴 때 읽으므로 테스트에서는 직접 맞춘다
    const state = serverRoom(c).state;
    state.garden.clear();
    for (const plotId of ['plot-0', 'plot-1', 'plot-2']) {
      state.garden.set(plotId, new GardenPlotState({ plotId, plantedBy: farmerM.userId, plantedByName: '밭주인', flowerId: 'sunflower', waterCount: 0, wateredAt: 0, plantedAt: 0, inSeason: false }));
    }
    const water = async (j: Joined, plotId: string) => {
      const def = GARDEN_PLOTS.find((g) => g.id === plotId)!;
      const near = standableNear(def.x, def.z, 1.2, GARDEN_REACH - 0.1);
      await teleport(j, near.x, near.z);
      const n = j.results.length + j.rejected.length;
      j.room.send(MESSAGE.GARDEN, { plotId, action: 'water' });
      await until(() => j.results.length + j.rejected.length > n);
      return j.results.at(-1)!;
    };
    const counts = () => ['plot-0', 'plot-1', 'plot-2'].map((id) => state.garden.get(id)!.waterCount);
    const one = await water(p, 'plot-2');
    expect(one.ok).toBe(true);
    expect(one.message).not.toContain('🪣');
    expect(counts()).toEqual([0, 0, 1]);
    const acornsOf = async () => (await pg.query<{ c: number }>('select currency as c from public.player_progress where user_id = $1', [canM.userId])).rows[0].c;
    const before = await acornsOf();
    const two = await water(c, 'plot-0');
    expect(two.ok).toBe(true);
    expect(two.message).toContain('🪣 옆 칸에도 물을 줬어요!');
    expect(two.message).toContain(`🌰 ${GARDEN_HELP_REWARD}`);
    expect(counts()).toEqual([1, 1, 1]);
    // 다른 사람 화면에도 두 칸 모두 보인다
    await until(() => p.room.state.garden.get('plot-1')?.waterCount === 1);
    expect((await acornsOf()) - before).toBe(GARDEN_HELP_REWARD);
    await leaveAll(p, c);
    await pg.exec('delete from public.garden_plots');
  });

  it('튼튼한 낚싯대: 입질 창이 +0.3초. 없는 사람이 놓칠 만큼 늦게 당겨도 낚인다', async () => {
    const rodM = await newMember('낚싯대');
    await giveTool(rodM.userId, 'sturdy_rod');
    const plainM = await newMember('맨손낚시');
    const r = await join(rodM.token);
    const p = await join(plainM.token);
    expect(serverRoom(r).state.players.get(r.room.sessionId)!.tools).toBeGreaterThan(0);
    const spot = pondSpot();
    await teleport(r, spot.x, spot.z);
    await teleport(p, spot.x, spot.z);
    r.room.send(MESSAGE.FISH_CAST, {});
    p.room.send(MESSAGE.FISH_CAST, {});
    await until(() => r.bites > 0 && p.bites > 0);
    expect(r.biteWindows[0]).toBe(700 + 300);
    expect(p.biteWindows[0]).toBe(700);
    // 700 + 여유 450 = 1150ms 가 지나면 맨손은 도망, 낚싯대는 1450ms 까지
    await sleep(1200);
    r.room.send(MESSAGE.FISH_REEL, {});
    await until(() => r.results.length > 0 && p.results.length > 0);
    expect(r.results[0]).toMatchObject({ kind: 'fish', ok: true });
    expect(p.results[0].message).toContain('도망');
    await leaveAll(r, p);
  });
});

