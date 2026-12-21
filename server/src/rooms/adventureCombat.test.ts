/**
 * 업데이트 8-3B: 모험의 숲 전투 통합 테스트 (실제 서버 + 실제 WebSocket 클라이언트 + 로컬 DB).
 * (테스트에서 서버 쪽 위치·체력을 직접 바꾸는 것은 "몬스터 앞까지 걸어가 싸우던 상태"를 빨리 만들기 위해서다)
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { boot, type ColyseusTestServer } from '@colyseus/testing';
import type { Room as ClientRoom } from '@colyseus/sdk';
import type { PGlite } from '@electric-sql/pglite';
import {
  EVENT,
  MESSAGE,
  ADVENTURE_GATE,
  ADVENTURE_SPACE,
  ROOM_NAME,
  adventureDoorstep,
  FAINT,
  FOUNTAIN,
  WISH,
  type ActivityResultEvent,
  type CombatHitEvent,
  type MonsterRewardEvent,
  type PlayerHurtEvent,
  type PlayerDataEvent,
  type RejectedEvent,
  type SpaceResultEvent,
  type ShopResultEvent,
  type UseItemResultEvent,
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
  const u = await auth.createUser(`fight${++userCount}@test.local`, 'password-1234', name);
  await pg.query('insert into public.village_members (village_id, user_id) values ($1, $2)', [villageId, u.userId]);
  expect((await api('PUT', '/me/character', u.accessToken, { name, species: 'rabbit', colorId: 'snow' })).status).toBe(200);
  return { userId: u.userId, token: u.accessToken };
}

interface Joined {
  room: ClientRoom<any, any>;
  rejected: RejectedEvent[];
  results: SpaceResultEvent[];
  activity: ActivityResultEvent[];
  hits: CombatHitEvent[];
  hurts: PlayerHurtEvent[];
  rewards: MonsterRewardEvent[];
  faints: { phase: string }[];
}

async function join(m: Member): Promise<Joined> {
  colyseus.sdk.auth.token = m.token;
  const room = (await colyseus.sdk.joinOrCreate(ROOM_NAME, { villageId })) as ClientRoom<any, any>;
  const j: Joined = { room, rejected: [], results: [], activity: [], hits: [], hurts: [], rewards: [], faints: [] };
  room.onMessage(EVENT.COMBAT_HIT, (e: CombatHitEvent) => j.hits.push(e));
  room.onMessage(EVENT.PLAYER_HURT, (e: PlayerHurtEvent) => j.hurts.push(e));
  room.onMessage(EVENT.MONSTER_REWARD, (e: MonsterRewardEvent) => j.rewards.push(e));
  room.onMessage(EVENT.FAINT, (e: { phase: string }) => j.faints.push(e));
  let gotData = false;
  room.onMessage(EVENT.PLAYER_DATA, (_: PlayerDataEvent) => (gotData = true));
  room.onMessage(EVENT.REJECTED, (e: RejectedEvent) => j.rejected.push(e));
  room.onMessage(EVENT.SPACE_RESULT, (e: SpaceResultEvent) => j.results.push(e));
  room.onMessage(EVENT.ACTIVITY_RESULT, (e: ActivityResultEvent) => j.activity.push(e));
  for (const t of [EVENT.VILLAGE_INFO, EVENT.SOCIAL_HISTORY, EVENT.SOCIAL, EVENT.GATHER_STATE, EVENT.SAVE_STATUS, EVENT.QUEST_STATE]) room.onMessage(t, () => undefined);
  await until(() => room.state?.players !== undefined && gotData);
  return j;
}

const serverRoom = (j: Joined) => colyseus.getRoomById(j.room.roomId) as unknown as VillageRoom;
const serverPlayer = (j: Joined) => serverRoom(j).state.players.get(j.room.sessionId)!;
/** viewer 화면(받은 방 상태)에 보이는 who 의 상태 */
const seen = (viewer: Joined, who: Joined) => viewer.room.state.players.get(who.room.sessionId);

/** 서버 쪽 위치를 옮긴다 (걸어서 간 것과 같은 상태) */
function placeAt(j: Joined, x: number, z: number, rotY = 0) {
  const p = serverPlayer(j);
  p.x = x;
  p.z = z;
  p.rotY = rotY;
}

beforeAll(async () => {
  const local = await openLocalDatabase();
  pg = local.pg;
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  const services = withDb(createTokenVerifier({ issuer: auth.issuer, keys: auth.keys }), local.db, 'local', auth);
  colyseus = await boot(createGameServer(loadEnv({ NODE_ENV: 'test', LOCAL_SUPABASE: 'true', INVITE_RATE_LIMIT_PER_MINUTE: '1000' }), services));
  const o = await auth.createUser('fightowner@test.local', 'password-1234', '숲촌장');
  villageId = (await api('POST', '/villages', o.accessToken, { name: '모험 마을' })).body.villageId;
});
afterAll(async () => {
  await colyseus.shutdown();
});


function placeAtGate(j: Joined, offsetX = 0) {
  const s = adventureDoorstep(0.6);
  placeAt(j, s.x + offsetX, s.z, ADVENTURE_GATE.rotY + Math.PI);
  return { x: s.x + offsetX, z: s.z };
}

async function send(j: Joined, type: string, body: object = {}): Promise<SpaceResultEvent> {
  const n = j.results.length;
  j.room.send(type, body);
  await until(() => j.results.length > n);
  return j.results[j.results.length - 1];
}
const enterForest = (j: Joined) => send(j, MESSAGE.ENTER_ADVENTURE);
const coins = async (userId: string) =>
  (await pg.query<{ q: number }>(`select quantity as q from public.inventory_items where user_id = $1 and item_id = 'silver_coin'`, [userId])).rows[0]?.q ?? 0;

/** 몬스터 바로 앞(1 거리)에 서서 몬스터를 바라보게 */
function faceMonster(j: Joined, id: string, side = 1) {
  const m = serverRoom(j).state.monsters.get(id)!;
  placeAt(j, m.x, m.z - side, side > 0 ? 0 : Math.PI);
}

describe('모험의 숲 전투 (실제 서버, 업데이트 8-3B)', () => {
  it('들어오면 HP 100 · MP 40 이 보이고, 마을에서 공격하면 거절된다', async () => {
    const a = await join(await newMember('마을검사'));
    await until(() => seen(a, a)?.hp === 100);
    expect(seen(a, a)).toMatchObject({ hp: 100, maxHp: 100, mp: 40, maxMp: 40 });
    a.room.send(MESSAGE.ATTACK, {});
    a.room.send(MESSAGE.SKILL, { skillId: 'whirl' });
    await until(() => a.rejected.filter((r) => r.action === 'attack').length >= 2);
    expect(a.rejected[0].reason).toContain('모험의 숲');
    expect(a.hits).toHaveLength(0);
    expect(serverPlayer(a).mp).toBe(40);
    await a.room.leave();
  });

  it('둘이 같이 때려 잡으면 둘 다 은색 동전을 받고, 공격은 숲의 모두에게 보인다', async () => {
    const ma = await newMember('사냥꾼1');
    const mb = await newMember('사냥꾼2');
    const a = await join(ma);
    const b = await join(mb);
    placeAtGate(a);
    placeAtGate(b, 0.4);
    await sleep(80);
    expect((await enterForest(a)).ok).toBe(true);
    expect((await enterForest(b)).ok).toBe(true);
    const room = serverRoom(a);
    const id = 'monster-0';
    room.state.monsters.get(id)!.hp = 3;

    faceMonster(a, id, 1);
    await sleep(50);
    a.room.send(MESSAGE.ATTACK, {});
    await until(() => a.hits.length >= 1 && b.hits.length >= 1);
    expect(b.hits[0]).toMatchObject({ attacker: a.room.sessionId, move: 'attack', targets: [{ monsterId: id, killed: false }] });

    faceMonster(b, id, -1);
    await sleep(50);
    b.room.send(MESSAGE.ATTACK, {});
    await until(() => a.hits.length >= 2);
    expect(a.hits[1].targets[0]).toMatchObject({ monsterId: id, killed: true });
    await until(() => room.state.monsters.get(id)!.state === 'dead');
    await until(() => a.rewards.length === 1 && b.rewards.length === 1);
    expect(a.rewards[0]).toMatchObject({ monsterId: id, kind: 'jelly', coins: 1 });
    expect(a.rewards[0].message).toContain('퐁!');
    expect(await coins(ma.userId)).toBe(1);
    expect(await coins(mb.userId)).toBe(1);
    // 사라진 몬스터는 클라 화면에서도 dead
    await until(() => a.room.state.monsters.get(id)?.state === 'dead');
    await a.room.leave();
    await b.room.leave();
  });

  it('몬스터에게 맞아 HP 가 0 이 되면 기절했다가 분수 옆에서 HP 50% 로 깨어난다', async () => {
    const a = await join(await newMember('기절이'));
    placeAtGate(a);
    await sleep(80);
    expect((await enterForest(a)).ok).toBe(true);
    const room = serverRoom(a);
    const m = room.state.monsters.get('monster-2')!;
    serverPlayer(a).hp = 1;
    placeAt(a, m.x + 1, m.z);
    await until(() => a.hurts.length >= 1, 6000);
    expect(a.hurts[0]).toMatchObject({ sessionId: a.room.sessionId, hp: 0 });
    await until(() => a.faints.some((f) => f.phase === 'faint'));
    // 기절 중에는 공격·숲 나가기가 안 된다
    a.room.send(MESSAGE.ATTACK, {});
    await until(() => a.rejected.some((r) => r.action === 'attack'));
    await until(() => a.faints.some((f) => f.phase === 'revive'), FAINT.reviveDelayMs + 2000);
    const p = serverPlayer(a);
    expect(p.space).toBe('');
    expect(p.hp).toBe(50);
    const d = Math.hypot(p.x - FOUNTAIN.x, p.z - FOUNTAIN.z);
    expect(d).toBeGreaterThan(WISH.maxDist);
    expect(d).toBeLessThan(WISH.maxDist + 1.5);
    await until(() => a.results.some((r) => r.ok && r.space === ''));
    await a.room.leave();
  });

  it('업데이트 8-4: 포근이 잡화점에서 은색 동전으로 복숭아를 사고, 숲에서 먹으면 HP 가 찬다 (마을에서는 거절)', async () => {
    const m = await newMember('복숭아손님');
    await pg.query(`insert into public.inventory_items (user_id, item_id, quantity) values ($1, 'silver_coin', 10)`, [m.userId]);
    const a = await join(m);
    const shopResults: ShopResultEvent[] = [];
    const eats: UseItemResultEvent[] = [];
    a.room.onMessage(EVENT.SHOP_RESULT, (e: ShopResultEvent) => shopResults.push(e));
    a.room.onMessage(EVENT.USE_ITEM_RESULT, (e: UseItemResultEvent) => eats.push(e));
    const qty = async (item: string) =>
      (await pg.query<{ q: number }>('select quantity as q from public.inventory_items where user_id = $1 and item_id = $2', [m.userId, item])).rows[0]?.q ?? 0;

    // 포근이 옆에서 복숭아 2개 (🪙 3 × 2)
    const keeper = (serverRoom(a) as unknown as { villagers: { position(id: string): { x: number; z: number } } }).villagers.position('pogeun');
    // 업데이트 25-C: 포근이는 상점 안
    serverPlayer(a).space = 'shop';
    placeAt(a, keeper.x, keeper.z + 1.2);
    const buyId = crypto.randomUUID();
    a.room.send(MESSAGE.COIN_SHOP_BUY, { requestId: buyId, itemId: 'peach', quantity: 2 });
    await until(() => shopResults.length >= 1);
    expect(shopResults[0]).toMatchObject({ ok: true, type: 'coin', productId: 'peach', quantity: 2, total: 6 });
    // 같은 요청을 다시 보내도 한 번만
    a.room.send(MESSAGE.COIN_SHOP_BUY, { requestId: buyId, itemId: 'peach', quantity: 2 });
    await until(() => shopResults.length >= 2);
    expect(shopResults[1]).toMatchObject({ ok: true, duplicate: true });
    expect(await qty('peach')).toBe(2);
    expect(await coins(m.userId)).toBe(4);
    // 동전이 모자라면 서버가 거절
    a.room.send(MESSAGE.COIN_SHOP_BUY, { requestId: crypto.randomUUID(), itemId: 'lemon', quantity: 2 });
    await until(() => shopResults.length >= 3);
    expect(shopResults[2]).toMatchObject({ ok: false, code: 'not_enough_coins' });

    // 마을에서는 먹을 수 없다
    serverPlayer(a).space = '';
    serverPlayer(a).hp = 40;
    a.room.send(MESSAGE.USE_ITEM, { requestId: crypto.randomUUID(), itemId: 'peach' });
    await until(() => eats.length >= 1);
    expect(eats[0]).toMatchObject({ ok: false, code: 'outside' });
    expect(await qty('peach')).toBe(2);

    // 숲에 들어가 먹으면 HP +40 (최대치까지), 1개 줄고, 먹는 동작이 보인다
    placeAtGate(a);
    await sleep(80);
    expect((await enterForest(a)).ok).toBe(true);
    serverPlayer(a).hp = 40;
    a.room.send(MESSAGE.USE_ITEM, { requestId: crypto.randomUUID(), itemId: 'peach' });
    await until(() => eats.length >= 2);
    expect(eats[1]).toMatchObject({ ok: true, itemId: 'peach', gainedHp: 40 });
    expect(serverPlayer(a).hp).toBeGreaterThan(40); // 그 사이 몬스터에게 살짝 맞았을 수 있다
    await until(() => seen(a, a)?.action === 'eat');
    expect(await qty('peach')).toBe(1);
    await a.room.leave();
  });
});
