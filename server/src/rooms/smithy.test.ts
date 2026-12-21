/**
 * 업데이트 8-3C: 대장간 통합 테스트 (실제 서버 + 실제 WebSocket 클라이언트 + 로컬 DB).
 * (테스트에서 서버 쪽 위치를 직접 바꾸는 것은 "뚝딱 앞까지 걸어간 상태"를 빨리 만들기 위해서다)
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { boot, type ColyseusTestServer } from '@colyseus/testing';
import type { Room as ClientRoom } from '@colyseus/sdk';
import type { PGlite } from '@electric-sql/pglite';
import {
  EVENT,
  MESSAGE,
  ROOM_NAME,
  SMITH_ID,
  type SmithResultEvent,
  type EnhanceResultEvent,
  type SocialEvent,
  type SmithStateEvent,
  type ActivityResultEvent,
  type CombatHitEvent,
  type MonsterRewardEvent,
  type PlayerHurtEvent,
  type PlayerDataEvent,
  type RejectedEvent,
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
  const u = await auth.createUser(`smithy${++userCount}@test.local`, 'password-1234', name);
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
  smithState: SmithStateEvent[];
  smithResults: SmithResultEvent[];
}

async function join(m: Member): Promise<Joined> {
  colyseus.sdk.auth.token = m.token;
  const room = (await colyseus.sdk.joinOrCreate(ROOM_NAME, { villageId })) as ClientRoom<any, any>;
  const j: Joined = { room, rejected: [], results: [], activity: [], hits: [], hurts: [], rewards: [], faints: [], smithState: [], smithResults: [] };
  room.onMessage(EVENT.SMITH_STATE, (e: SmithStateEvent) => j.smithState.push(e));
  room.onMessage(EVENT.SMITH_RESULT, (e: SmithResultEvent) => j.smithResults.push(e));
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
  const o = await auth.createUser('smithyowner@test.local', 'password-1234', '숲촌장');
  villageId = (await api('POST', '/villages', o.accessToken, { name: '대장간 마을' })).body.villageId;
});
afterAll(async () => {
  await colyseus.shutdown();
});



const give = async (userId: string, item: string, q: number) =>
  pg.query(
    'insert into public.inventory_items (user_id, item_id, quantity) values ($1, $2, $3) on conflict (user_id, item_id) do update set quantity = excluded.quantity',
    [userId, item, q],
  );

/** 뚝딱 바로 옆으로 (서버가 아는 뚝딱의 지금 위치) */
function placeBySmith(j: Joined) {
  const at = (serverRoom(j) as unknown as { villagers: { position(id: string): { x: number; z: number } | null } }).villagers.position(SMITH_ID)!;
  placeAt(j, at.x + 0.8, at.z);
}

async function craft(j: Joined, slot: 'weapon' | 'armor', toTier: number): Promise<SmithResultEvent> {
  const n = j.smithResults.length;
  j.room.send(MESSAGE.SMITH_CRAFT, { requestId: crypto.randomUUID(), slot, toTier });
  await until(() => j.smithResults.length > n);
  return j.smithResults[j.smithResults.length - 1];
}

describe('뚝딱의 대장간 (업데이트 8-3C)', () => {
  it('멀리서는 열리지 않고, 가까이 가면 지금 장비를 알려 준다', async () => {
    const a = await join(await newMember('멀리'));
    a.room.send(MESSAGE.SMITH_OPEN, {});
    await until(() => a.smithState.length > 0);
    expect(a.smithState[0]).toMatchObject({ ok: false });
    placeBySmith(a);
    a.room.send(MESSAGE.SMITH_OPEN, {});
    await until(() => a.smithState.length > 1);
    expect(a.smithState[1]).toEqual({ ok: true, equipment: { weapon: 0, armor: 0, weaponPlus: 0, tools: [] } });
    await a.room.leave();
  });

  it('나무 칼·갑옷을 만들면 다른 사람 화면에도 보이고, 최대 HP 가 늘고, 다시 들어와도 그대로', async () => {
    const ma = await newMember('대장');
    await give(ma.userId, 'branch', 30);
    await give(ma.userId, 'silver_coin', 20);
    const a = await join(ma);
    const b = await join(await newMember('구경'));
    placeBySmith(a);

    // 등급 건너뛰기는 거절
    expect(await craft(a, 'weapon', 2)).toMatchObject({ ok: false, code: 'wrong_tier' });
    const w = await craft(a, 'weapon', 1);
    expect(w).toMatchObject({ ok: true, slot: 'weapon', tier: 1, equipment: { weapon: 1, armor: 0 } });
    const r = await craft(a, 'armor', 1);
    expect(r).toMatchObject({ ok: true, tier: 1, equipment: { weapon: 1, armor: 1 } });
    // 재료: 나뭇가지 30 - 10 - 15 = 5, 동전 20 - 5 - 8 = 7
    const left = await pg.query<{ item_id: string; quantity: number }>(
      "select item_id, quantity from public.inventory_items where user_id = $1 and item_id in ('branch', 'silver_coin') order by item_id",
      [ma.userId],
    );
    expect(left.rows).toEqual([
      { item_id: 'branch', quantity: 5 },
      { item_id: 'silver_coin', quantity: 7 },
    ]);
    // 다음 단계는 재료가 모자라 거절 (구리 광석 없음)
    expect(await craft(a, 'weapon', 2)).toMatchObject({ ok: false, code: 'not_enough_items' });

    await until(() => seen(b, a)?.weaponTier === 1 && seen(b, a)?.armorTier === 1);
    expect(serverPlayer(a).maxHp).toBe(120);
    expect(serverPlayer(a).hp).toBe(120);

    await a.room.leave();
    await sleep(100);
    const again = await join(ma);
    await until(() => seen(b, again)?.weaponTier === 1);
    expect(seen(again, again)).toMatchObject({ weaponTier: 1, armorTier: 1, maxHp: 120, hp: 120 });
    await again.room.leave();
    await b.room.leave();
  });

  it('모험의 숲·집 안에서는 대장간을 쓸 수 없다', async () => {
    const m = await newMember('숲속');
    await give(m.userId, 'branch', 30);
    await give(m.userId, 'silver_coin', 20);
    const a = await join(m);
    placeBySmith(a);
    serverPlayer(a).space = 'adventure';
    expect(await craft(a, 'weapon', 1)).toMatchObject({ ok: false, code: 'not_allowed' });
    serverPlayer(a).space = '';
    await a.room.leave();
  });
});

describe('다이아 칼 강화 (업데이트 23-D)', () => {
  it('서버가 굴려 강화하고, 다른 사람 화면에도 수치가 보이고, +10 이 되면 마을에 한 번 알린다', async () => {
    const ma = await newMember('강화왕');
    await give(ma.userId, 'diamond', 30);
    await give(ma.userId, 'silver_coin', 500);
    await pg.query('insert into public.player_equipment (user_id, weapon_tier, armor_tier, weapon_plus) values ($1, 5, 0, 0)', [ma.userId]);
    const a = await join(ma);
    const b = await join(await newMember('구경꾼'));
    const results: EnhanceResultEvent[] = [];
    const social: SocialEvent[] = [];
    a.room.onMessage(EVENT.ENHANCE_RESULT, (e: EnhanceResultEvent) => results.push(e));
    b.room.onMessage(EVENT.SOCIAL, (e: SocialEvent) => social.push(e));
    const host = (serverRoom(a) as unknown as { smith: { host: { random: () => number } } }).smith.host;
    const enhance = async (extra: Record<string, unknown> = {}) => {
      const n = results.length;
      a.room.send(MESSAGE.SWORD_ENHANCE, { requestId: crypto.randomUUID(), ...extra });
      await until(() => results.length > n);
      return results[results.length - 1];
    };

    // 멀면 거절
    expect(await enhance()).toMatchObject({ ok: false, code: 'not_allowed' });
    placeBySmith(a);
    // 클라가 결과·수치를 보내도 무시 — 서버 굴림(성공)대로
    host.random = () => 0;
    expect(await enhance({ success: false, fromPlus: 9, toPlus: 10 })).toMatchObject({ ok: true, success: true, fromPlus: 0, toPlus: 1 });
    await until(() => seen(b, a)?.weaponPlus === 1);
    // 연타는 쿨다운
    expect(await enhance()).toMatchObject({ ok: false, code: 'cooldown' });
    await sleep(1600);
    // 실패 (+1 에서는 그대로)
    host.random = () => 0.99;
    expect(await enhance()).toMatchObject({ ok: true, success: false, fromPlus: 1, toPlus: 1 });

    // +9 에서 성공 → 마검, 마을 알림 한 번
    await pg.query('update public.player_equipment set weapon_plus = 9 where user_id = $1', [ma.userId]);
    serverPlayer(a).weaponPlus = 9;
    await sleep(1600);
    host.random = () => 0;
    expect(await enhance()).toMatchObject({ ok: true, success: true, toPlus: 10, magicSword: true });
    await until(() => social.some((e) => e.kind === 'magicsword'));
    await until(() => seen(b, a)?.weaponPlus === 10);
    await sleep(1600);
    expect(await enhance()).toMatchObject({ ok: false, code: 'max_plus' });
    expect(social.filter((e) => e.kind === 'magicsword')).toHaveLength(1);
    // 재료: 💎 30 - 1 - 2 - 10 = 17
    const left = await pg.query<{ q: number }>("select quantity as q from public.inventory_items where user_id = $1 and item_id = 'diamond'", [ma.userId]);
    expect(left.rows[0].q).toBe(17);
    await a.room.leave();
    await b.room.leave();
  });

  it('다이아 칼이 아니면 강화할 수 없다', async () => {
    const m = await newMember('금칼');
    await pg.query('insert into public.player_equipment (user_id, weapon_tier, armor_tier) values ($1, 4, 0)', [m.userId]);
    const a = await join(m);
    const results: EnhanceResultEvent[] = [];
    a.room.onMessage(EVENT.ENHANCE_RESULT, (e: EnhanceResultEvent) => results.push(e));
    placeBySmith(a);
    a.room.send(MESSAGE.SWORD_ENHANCE, { requestId: crypto.randomUUID() });
    await until(() => results.length > 0);
    expect(results[0]).toMatchObject({ ok: false, code: 'not_diamond' });
    await a.room.leave();
  });
});
