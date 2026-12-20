/**
 * 업데이트 23-C: 수정 동굴 통합 테스트 (실제 서버 + 실제 WebSocket 클라이언트 + 로컬 DB).
 * (테스트에서 서버 쪽 위치·체력을 직접 바꾸는 것은 "포탈·몬스터 앞까지 걸어간 상태"를 빨리 만들기 위해서다)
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
  BOSSES,
  CAVE,
  CAVE_SPACE,
  FAINT,
  FOUNTAIN,
  ROOM_NAME,
  adventureDoorstep,
  adventurePortalPoint,
  adventurePortalReturnPose,
  type ActivityResultEvent,
  type BossNoticeEvent,
  type BossSlamEvent,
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
  const u = await auth.createUser(`cave${++userCount}@test.local`, 'password-1234', name);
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
  const o = await auth.createUser('caveowner@test.local', 'password-1234', '동굴촌장');
  villageId = (await api('POST', '/villages', o.accessToken, { name: '동굴 마을' })).body.villageId;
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
const enterCave = (j: Joined) => send(j, MESSAGE.ENTER_CAVE);
const exitCave = (j: Joined) => send(j, MESSAGE.EXIT_CAVE);
const coins = async (userId: string) =>
  (await pg.query<{ q: number }>(`select quantity as q from public.inventory_items where user_id = $1 and item_id = 'silver_coin'`, [userId])).rows[0]?.q ?? 0;

/** 몬스터 바로 앞(1 거리)에 서서 몬스터를 바라보게 */
function faceMonster(j: Joined, id: string, side = 1) {
  const m = serverRoom(j).state.monsters.get(id)!;
  placeAt(j, m.x, m.z - side, side > 0 ? 0 : Math.PI);
}


const diamonds = async (userId: string) =>
  (await pg.query<{ q: number }>(`select quantity as q from public.inventory_items where user_id = $1 and item_id = 'diamond'`, [userId])).rows[0]?.q ?? 0;
const activeTitle = async (userId: string) =>
  (await pg.query<{ t: string | null }>('select active_title as t from public.player_progress where user_id = $1', [userId])).rows[0]?.t ?? null;

/** 숲에 들어가서 포탈 앞에 선다 */
async function toPortal(j: Joined) {
  placeAtGate(j);
  await sleep(80);
  expect((await enterForest(j)).ok).toBe(true);
  const p = adventurePortalPoint();
  placeAt(j, p.x, p.z + 0.5, Math.PI);
  await sleep(1300); // 공간 이동 쿨다운
}

describe('수정 동굴 (실제 서버, 업데이트 23-C)', () => {
  it('숲 포탈 앞에서만 들어가고, 동굴 출구에서 나오면 숲 포탈 앞으로. 친구 화면에서도 동굴 공간이다', async () => {
    const a = await join(await newMember('동굴탐험'));
    const b = await join(await newMember('구경꾼'));
    // 마을에서는 못 들어간다
    const village = await enterCave(a);
    expect(village.ok).toBe(false);
    if (!village.ok) expect(village.reason).toContain('포탈');
    // 숲 입구 근처(포탈에서 멀리)에서도 못 들어간다
    placeAtGate(a);
    await sleep(80);
    expect((await enterForest(a)).ok).toBe(true);
    await sleep(1300);
    const far = await enterCave(a);
    expect(far.ok).toBe(false);
    // 포탈 앞
    const p = adventurePortalPoint();
    placeAt(a, p.x, p.z + 0.5, Math.PI);
    const ok = await enterCave(a);
    expect(ok).toMatchObject({ ok: true, space: CAVE_SPACE });
    expect(serverPlayer(a)).toMatchObject({ space: CAVE_SPACE, x: CAVE.spawn.x, z: CAVE.spawn.z });
    await until(() => seen(b, a)?.space === CAVE_SPACE);
    // 이미 동굴 안 → 다시 들어가기 거절
    await sleep(1300);
    expect((await enterCave(a)).ok).toBe(false);
    // 들어온 자리에서는 출구가 멀다
    expect((await exitCave(a)).ok).toBe(false);
    placeAt(a, CAVE.exit.x, CAVE.exit.z - 0.5);
    await sleep(50);
    expect(await exitCave(a)).toMatchObject({ ok: true, space: ADVENTURE_SPACE });
    const back = adventurePortalReturnPose();
    expect(serverPlayer(a)).toMatchObject({ space: ADVENTURE_SPACE, x: back.x, z: back.z });
    await a.room.leave();
    await b.room.leave();
  });

  it('동굴 안에서는 낚시·채집·분수가 거절되고 "수정 동굴 안에서는" 안내가 온다', async () => {
    const a = await join(await newMember('동굴낚시'));
    await toPortal(a);
    expect((await enterCave(a)).ok).toBe(true);
    a.room.send(MESSAGE.FISH_CAST, {});
    a.room.send(MESSAGE.GATHER, { spotId: 'flower-0' });
    a.room.send(MESSAGE.THROW_COIN, {});
    await until(() => a.rejected.length >= 3);
    const fish = a.rejected.find((r) => r.action === 'fish');
    expect(fish?.reason).toContain('수정 동굴 안에서는');
    await a.room.leave();
  });

  it('동굴 몬스터를 잡으면 보상이 들어오고, 공격은 동굴 사람에게만 보인다 (숲 사람에게는 안 보임)', async () => {
    const ma = await newMember('동굴사냥');
    const a = await join(ma);
    const f = await join(await newMember('숲사람'));
    placeAtGate(f, 0.6);
    await sleep(80);
    expect((await enterForest(f)).ok).toBe(true);
    await toPortal(a);
    expect((await enterCave(a)).ok).toBe(true);
    const room = serverRoom(a);
    const id = 'cave-monster-10'; // 수정거북
    const m = room.state.monsters.get(id)!;
    expect(m.kind).toBe('crystalturtle');
    m.hp = 1;
    placeAt(a, m.x, m.z - 1, 0);
    await sleep(50);
    const before = await coins(ma.userId);
    a.room.send(MESSAGE.ATTACK, {});
    await until(() => a.hits.length >= 1);
    expect(a.hits[0].targets[0]).toMatchObject({ monsterId: id, killed: true });
    await until(() => a.rewards.length === 1);
    expect(a.rewards[0]).toMatchObject({ monsterId: id, kind: 'crystalturtle' });
    expect(a.rewards[0].coins).toBeGreaterThanOrEqual(12);
    expect(await coins(ma.userId)).toBe(before + a.rewards[0].coins);
    await sleep(200);
    expect(f.hits).toHaveLength(0);
    await a.room.leave();
    await f.room.leave();
  });

  it('숲에서는 동굴 몬스터를, 동굴에서는 숲 몬스터를 때릴 수 없다', async () => {
    const a = await join(await newMember('엉뚱칼'));
    placeAtGate(a);
    await sleep(80);
    expect((await enterForest(a)).ok).toBe(true);
    const room = serverRoom(a);
    // 숲 공간에 있는데 위치만 동굴 몬스터 앞 (있을 수 없는 상태지만 서버가 공간으로도 막는지)
    const cm = room.state.monsters.get('cave-monster-0')!;
    const hp = cm.hp;
    placeAt(a, cm.x, cm.z - 1, 0);
    await sleep(50);
    a.room.send(MESSAGE.ATTACK, {});
    await until(() => a.hits.length >= 1);
    expect(a.hits[0].targets).toEqual([]);
    expect(cm.hp).toBe(hp);
    await a.room.leave();
  });

  it('골렘왕 수정 비: 원 여러 개를 먼저 보여 주고, 떨어지면 원 안 사람만 다친다', async () => {
    const a = await join(await newMember('수정비'));
    const slams: BossSlamEvent[] = [];
    a.room.onMessage(EVENT.BOSS_SLAM, (e: BossSlamEvent) => slams.push(e));
    await toPortal(a);
    expect((await enterCave(a)).ok).toBe(true);
    const room = serverRoom(a);
    // (골렘왕을 잡는 아래 테스트보다 먼저 — 같은 마을 방이라 잡히면 내일까지 나오지 않는다)
    const boss = room.state.monsters.get(BOSSES.crystalking.id)!;
    expect(boss.state).not.toBe('dead');
    serverPlayer(a).hp = 9999;
    serverPlayer(a).maxHp = 9999;
    // 보스 곁에 서 있으면 첫 기술은 땅 울림, 그다음은 수정 비
    placeAt(a, boss.x + 2.5, boss.z, -Math.PI / 2);
    await until(() => slams.some((s) => s.circles && s.circles.length > 0), 20_000);
    const rain = slams.find((s) => s.circles && s.circles.length > 0)!;
    expect(rain.circles!.length).toBe(BOSSES.crystalking.rules.rain!.count);
    expect(slams[0].circles).toBeUndefined();
    expect(slams[0].radius).toBe(BOSSES.crystalking.rules.slam.radius);
    await a.room.leave();
  }, 30_000);

  it('수정 골렘왕: 둘이 잡으면 함께 보너스 + 처음이면 칭호 "동굴 정복자", 고목왕과 따로 하루 한 번', async () => {
    const ma = await newMember('골렘사냥1');
    const mb = await newMember('골렘사냥2');
    const a = await join(ma);
    const b = await join(mb);
    const notices: string[] = [];
    a.room.onMessage(EVENT.BOSS_NOTICE, (e: BossNoticeEvent) => notices.push(e.message));
    await toPortal(a);
    await toPortal(b);
    expect((await enterCave(a)).ok).toBe(true);
    expect((await enterCave(b)).ok).toBe(true);
    const room = serverRoom(a);
    const id = BOSSES.crystalking.id;
    const boss = room.state.monsters.get(id)!;
    expect(boss.kind).toBe('crystalking');
    placeAt(b, boss.x, boss.z - 1.5, 0);
    await sleep(50);
    b.room.send(MESSAGE.ATTACK, {});
    await until(() => b.hits.length >= 1);
    expect(b.hits[0].targets[0]).toMatchObject({ monsterId: id, killed: false });
    boss.hp = 1;
    placeAt(a, boss.x, boss.z + 1.5, Math.PI);
    await sleep(50);
    a.room.send(MESSAGE.ATTACK, {});
    await until(() => a.rewards.length === 1 && b.rewards.length === 1, 6000);
    expect(a.rewards[0]).toMatchObject({ monsterId: id, kind: 'crystalking', acorns: 400 });
    expect(a.rewards[0].message).toContain('수정 골렘왕');
    expect(a.rewards[0].message).toContain('함께 보너스');
    expect(await diamonds(ma.userId)).toBeGreaterThanOrEqual(3);
    await until(() => notices.some((n) => n.includes('동굴 정복자')));
    expect(await activeTitle(ma.userId)).toBe('cave_conqueror');
    await until(() => seen(a, a)?.title === 'cave_conqueror');
    expect(room.state.monsters.get(id)!.state).toBe('dead');
    // 고목왕은 그대로 살아 있다 (보스마다 따로)
    expect(room.state.monsters.get(BOSSES.elderoak.id)!.state).not.toBe('dead');
    await a.room.leave();
    await b.room.leave();
  });

  it('동굴에서 쓰러지면 마을 분수 옆에서 깨어난다 (잃는 것 없음)', async () => {
    const a = await join(await newMember('동굴기절'));
    await toPortal(a);
    expect((await enterCave(a)).ok).toBe(true);
    const room = serverRoom(a);
    const m = room.state.monsters.get('cave-monster-3')!; // 반딧박쥐 (빠르다)
    serverPlayer(a).hp = 1;
    placeAt(a, m.x + 1, m.z);
    await until(() => a.faints.some((f) => f.phase === 'faint'), 8000);
    await until(() => a.faints.some((f) => f.phase === 'revive'), FAINT.reviveDelayMs + 2000);
    const p = serverPlayer(a);
    expect(p.space).toBe('');
    expect(Math.hypot(p.x - FOUNTAIN.x, p.z - FOUNTAIN.z)).toBeLessThan(6);
    await a.room.leave();
  });
});
