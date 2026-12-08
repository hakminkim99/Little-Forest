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
  GARDEN_PLOTS,
  GARDEN_REACH,
  GATHER_SPOTS,
  MESSAGE,
  POND,
  ROOM_NAME,
  VILLAGERS,
  isCircleBlocked,
  type ActivityResultEvent,
  type GatherStateEvent,
  type PlayerDataEvent,
  type RejectedEvent,
  type SaveStatusEvent,
  type VillagerTalkEvent,
} from '@little-forest/shared';
import { createGameServer } from '../app';
import { createTokenVerifier } from '../auth/tokenVerifier';
import { loadEnv } from '../config/env';
import { activityRepo } from '../db/activityRepo';
import { openLocalDatabase } from '../db/pgliteDb';
import { createLocalAuth, type LocalAuth } from '../dev/localAuth';
import { withDb } from '../services';
import { VillageRoom } from './VillageRoom';
import { VillagerState } from './schema/VillageState';
import { DEFAULT_TIMING } from './systems/activities';
import { VillagerSystem } from './systems/villagerSystem';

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
  gather: GatherStateEvent[];
  rejected: RejectedEvent[];
  saves: SaveStatusEvent[];
}

async function join(token: string): Promise<Joined> {
  colyseus.sdk.auth.token = token;
  const room = (await colyseus.sdk.joinOrCreate(ROOM_NAME, { villageId })) as ClientRoom<any, any>;
  const j: Joined = { room, data: [], talks: [], results: [], bites: 0, gather: [], rejected: [], saves: [] };
  room.onMessage(EVENT.PLAYER_DATA, (e: PlayerDataEvent) => j.data.push(e));
  room.onMessage(EVENT.VILLAGER_TALK, (e: VillagerTalkEvent) => j.talks.push(e));
  room.onMessage(EVENT.ACTIVITY_RESULT, (e: ActivityResultEvent) => j.results.push(e));
  room.onMessage(EVENT.FISH_BITE, () => j.bites++);
  room.onMessage(EVENT.GATHER_STATE, (e: GatherStateEvent) => j.gather.push(e));
  room.onMessage(EVENT.REJECTED, (e: RejectedEvent) => j.rejected.push(e));
  room.onMessage(EVENT.SAVE_STATUS, (e: SaveStatusEvent) => j.saves.push(e));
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
  VillageRoom.timing = { fishBiteDelayMs: () => 300, reelWindowMs: 700, gardenGrowMs: GROW_MS };
  const local = await openLocalDatabase();
  pg = local.pg;
  repo = activityRepo(local.db);
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  const services = withDb(createTokenVerifier({ issuer: auth.issuer, keys: auth.keys }), local.db, 'local', auth);
  colyseus = await boot(createGameServer(loadEnv({ NODE_ENV: 'test', LOCAL_SUPABASE: 'true', INVITE_RATE_LIMIT_PER_MINUTE: '1000' }), services));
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
  it('주민 셋이 방에 있고, 모두에게 같은 자리로 보인다', async () => {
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
        expect(isCircleBlocked(v.x, v.z, 0.39), `${id} ${v.x},${v.z}`).toBe(false);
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
      { villager_id: 'momo', visits: 2 },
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
    expect(['minnow', 'crucian', 'koi']).toContain(fish);
    expect(r.newEntries).toEqual([fish]);
    await until(() => qty(j, fish) === 1);
    expect(await dbQty(m.userId, fish)).toBe(1);
    const col = await pg.query('select 1 from public.collection_entries where user_id = $1 and item_id = $2', [m.userId, fish]);
    expect(col.rows).toHaveLength(1);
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
    const rows = await pg.query(`select 1 from public.inventory_items where user_id = $1 and item_id in ('minnow','crucian','koi')`, [m.userId]);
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

describe('채집', () => {
  const flower = GATHER_SPOTS.find((s) => s.kind === 'flower')!;
  const oak = GATHER_SPOTS.find((s) => s.kind === 'oakTree')!;

  it('꽃을 따면 저장되고, 다시 자랄 때까지는 못 딴다 (다시 접속해도 유지)', async () => {
    const m = await newMember('꽃순이');
    const j = await join(m.token);
    const spot = standableNear(flower.x, flower.z, 0, 0.8);
    await teleport(j, spot.x, spot.z);
    j.room.send(MESSAGE.GATHER, { spotId: flower.id });
    await until(() => j.results.length === 1);
    const r = j.results[0];
    expect(r).toMatchObject({ kind: 'gather', ok: true });
    expect(r.cooldown?.spotId).toBe(flower.id);
    expect(r.cooldown!.readyAt - r.cooldown!.serverNow).toBeGreaterThan(2 * 60_000);
    const item = r.reward!.items[0].itemId;
    await until(() => qty(j, item) >= 1);

    await sleep(1300); // 동작 시간
    j.room.send(MESSAGE.GATHER, { spotId: flower.id });
    await until(() => j.results.length === 2);
    expect(j.results[1]).toMatchObject({ ok: false });
    expect(j.results[1].message).toContain('자라는 중');
    await leaveAll(j);

    const back = await join(m.token);
    expect(Object.keys(back.gather[0].cooldowns)).toContain(flower.id);
    expect(await dbQty(m.userId, item)).toBeGreaterThanOrEqual(1);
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

  it('저장에 실패하면 얻었다고 알리지 않고 저장 실패를 알린다', async () => {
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
