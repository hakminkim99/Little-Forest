/**
 * 업데이트 21-B 마을 이벤트 서버 연결 — 실제 서버 + 실제 WebSocket 클라이언트, DB 는 로컬 PGlite.
 * 이벤트 시각은 서버 시계(VillageRoom.eventClock)를 테스트에서 바꿔 정한다.
 *
 * 확인하는 것
 *  - 이벤트가 아닐 때: 상태 null, 점수가 오르지 않고, 보상 받기는 거절된다
 *  - 이벤트 중: 낚시·꽃 채집 점수가 오르고 나에게만 알려진다 (다른 사람 화면에는 안 간다)
 *  - 하루 점수 한도, 단계 보상(도토리·한정 장식)·한 번만·차례대로, 클라가 점수·보상을 넣어 보내도 무시
 *  - 이벤트가 열리고 닫히는 순간 알림, 접속을 끊으면 점수가 저장됨
 *  - 기존 낚시·채집 보상이 그대로
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { boot, type ColyseusTestServer } from '@colyseus/testing';
import type { Room as ClientRoom } from '@colyseus/sdk';
import type { PGlite } from '@electric-sql/pglite';
import {
  EVENT,
  EVENT_DAILY_POINT_MAX,
  FISHING,
  FISH_DEFS,
  GATHER_SPOTS,
  MESSAGE,
  POND,
  ROOM_NAME,
  dailyKey,
  isCircleBlocked,
  type ActivityResultEvent,
  type EventResultEvent,
  type PlayerDataEvent,
  type VillageEventEvent,
} from '@little-forest/shared';
import { createGameServer } from '../app';
import { createTokenVerifier } from '../auth/tokenVerifier';
import { loadEnv } from '../config/env';
import { openLocalDatabase } from '../db/pgliteDb';
import { eventRepo } from '../db/eventRepo';
import { createLocalAuth, type LocalAuth } from '../dev/localAuth';
import { withDb } from '../services';
import { VillageRoom } from './VillageRoom';
import { DEFAULT_TIMING } from './systems/activities';

/** 연못에서 나올 수 있는 물고기 (업데이트 22-C: 계절에 따라 금붕어·개구리밥 새우도 나온다) */
const POND_FISH_IDS: readonly string[] = FISH_DEFS.filter((f) => f.water === 'pond').map((f) => f.itemId);

const BASE = 'http://localhost:2568';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let colyseus: ColyseusTestServer;
let pg: PGlite;
let auth: LocalAuth;
let ev: ReturnType<typeof eventRepo>;
let villageId = '';
let userCount = 0;

/** 한국 시간 → epoch ms */
const kst = (date: string, time = '12:00') => Date.parse(`${date}T${time}:00+09:00`);
const WEEKDAY = kst('2026-12-17'); // 목요일: 이벤트 없음
const SATURDAY = kst('2026-12-19'); // 주말 낚시 대회 (회차 2026-12-19)
const MONDAY = kst('2026-12-21'); // 닫힘
const FESTIVAL = kst('2027-01-04'); // 월요일이지만 1~7일: 꽃 축제 (회차 2027-01)
let clock = WEEKDAY;
/** 다른 테스트가 쓰는 평일 고정 시계 (끝나면 되돌린다) */
const savedClock = VillageRoom.eventClock;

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
    await sleep(15);
  }
}

async function newMember(name = '주민') {
  const u = await auth.createUser(`ev${++userCount}@test.local`, 'password-1234', name);
  await pg.query('insert into public.village_members (village_id, user_id) values ($1, $2)', [villageId, u.userId]);
  expect((await api('PUT', '/me/character', u.accessToken, { name, species: 'cat', colorId: 'cheese' })).status).toBe(200);
  return { token: u.accessToken, userId: u.userId };
}

interface Joined {
  userId: string;
  room: ClientRoom<any, any>;
  data: PlayerDataEvent[];
  states: VillageEventEvent[];
  results: EventResultEvent[];
  activity: ActivityResultEvent[];
}

const opened: Joined[] = [];

async function join(m: { token: string; userId: string }): Promise<Joined> {
  colyseus.sdk.auth.token = m.token;
  const room = (await colyseus.sdk.joinOrCreate(ROOM_NAME, { villageId })) as ClientRoom<any, any>;
  const j: Joined = { userId: m.userId, room, data: [], states: [], results: [], activity: [] };
  room.onMessage(EVENT.PLAYER_DATA, (e: PlayerDataEvent) => j.data.push(e));
  room.onMessage(EVENT.VILLAGE_EVENT, (e: VillageEventEvent) => j.states.push(e));
  room.onMessage(EVENT.EVENT_RESULT, (e: EventResultEvent) => j.results.push(e));
  room.onMessage(EVENT.ACTIVITY_RESULT, (e: ActivityResultEvent) => j.activity.push(e));
  for (const t of [EVENT.VILLAGE_INFO, EVENT.SOCIAL_HISTORY, EVENT.SOCIAL, EVENT.GATHER_STATE, EVENT.REJECTED, EVENT.FISH_BITE]) room.onMessage(t, () => undefined);
  await until(() => room.state?.players !== undefined && j.data.length > 0 && j.states.length > 0);
  opened.push(j);
  return j;
}

const me = (j: Joined) => j.room.state.players.get(j.room.sessionId);
const serverRoom = (j: Joined) => colyseus.getRoomById(j.room.roomId) as unknown as VillageRoom;
const lastState = (j: Joined) => j.states[j.states.length - 1]!.event;
const acornsOf = (j: Joined) => j.data[j.data.length - 1]!.progress.currency;
const dbAcorns = async (userId: string) => (await pg.query<{ c: number }>('select currency as c from public.player_progress where user_id = $1', [userId])).rows[0]!.c;

async function teleport(j: Joined, x: number, z: number) {
  const p = serverRoom(j).state.players.get(j.room.sessionId)!;
  p.x = x;
  p.z = z;
  await until(() => Math.abs(me(j).x - x) < 0.01 && Math.abs(me(j).z - z) < 0.01);
}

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

/** 연못에서 낚시 한 번 (입질 → 당기기) 하고 결과가 올 때까지 기다린다 */
async function fishOnce(j: Joined) {
  const before = j.activity.length;
  const spot = standableNear(POND.x, POND.z, (FISHING.minDistance + FISHING.maxDistance) / 2, FISHING.maxDistance);
  await teleport(j, spot.x, spot.z);
  // 앞 낚시의 동작(거두는 모습)이 끝나기를 기다린다
  await until(() => !me(j).action);
  j.room.send(MESSAGE.FISH_CAST, {});
  await until(() => me(j).action === 'fishBite');
  j.room.send(MESSAGE.FISH_REEL, {});
  await until(() => j.activity.length > before);
  expect(j.activity[j.activity.length - 1]).toMatchObject({ kind: 'fish', ok: true });
}

const lastResult = (j: Joined) => j.results[j.results.length - 1]!;
const claim = async (j: Joined, body: Record<string, unknown>) => {
  const before = j.results.length;
  j.room.send(MESSAGE.EVENT_CLAIM, body);
  await until(() => j.results.length > before);
  return lastResult(j);
};

beforeAll(async () => {
  VillageRoom.timing = { fishBiteDelayMs: () => 200, reelWindowMs: 800, gardenGrowMs: 500, gatherRespawnMs: () => 60_000, chopActionMs: 300 };
  VillageRoom.eventClock = () => clock;
  const local = await openLocalDatabase();
  pg = local.pg;
  ev = eventRepo(local.db);
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  const services = withDb(createTokenVerifier({ issuer: auth.issuer, keys: auth.keys }), local.db, 'local', auth);
  colyseus = await boot(createGameServer(loadEnv({ NODE_ENV: 'test', LOCAL_SUPABASE: 'true', INVITE_RATE_LIMIT_PER_MINUTE: '1000', VILLAGE_CREATOR_EMAILS: 'event-owner@test.local' }), services));
  const o = await auth.createUser('event-owner@test.local', 'password-1234', '촌장');
  villageId = (await api('POST', '/villages', o.accessToken, { name: '이벤트 마을' })).body.villageId;
  await api('PUT', '/me/character', o.accessToken, { name: '촌장', species: 'bear', colorId: 'honey' });
});
afterEach(async () => {
  clock = WEEKDAY;
  await Promise.all(opened.splice(0).map((j) => j.room.leave().catch(() => undefined)));
  await sleep(150);
});
afterAll(async () => {
  VillageRoom.timing = DEFAULT_TIMING;
  VillageRoom.eventClock = savedClock;
  await colyseus.shutdown();
});

describe('이벤트가 아닐 때', () => {
  it('상태는 null 이고, 낚시를 해도 점수가 오르지 않으며, 보상 받기는 거절된다', async () => {
    clock = WEEKDAY;
    const m = await newMember('평일손님');
    const j = await join(m);
    expect(lastState(j)).toBeNull();
    await fishOnce(j);
    await sleep(200);
    expect(j.states.every((s) => s.event === null)).toBe(true);
    const r = await claim(j, { stage: 1 });
    expect(r).toMatchObject({ ok: false, code: 'not_open' });
    const rows = await pg.query('select 1 from public.event_progress where user_id = $1', [m.userId]);
    expect(rows.rows).toHaveLength(0);
  });
});

describe('주말 낚시 대회', () => {
  it('들어올 때 열린 이벤트와 내 진행(0점)을 나에게 받는다', async () => {
    clock = SATURDAY;
    const j = await join(await newMember('낚시꾼0'));
    expect(lastState(j)).toMatchObject({ id: 'weekend_fishing', period: '2026-12-19', points: 0, dayPoints: 0, claimedStage: 0 });
    expect(lastState(j)!.endsAt).toBe(kst('2026-12-21', '00:00'));
  });

  it('물고기를 낚으면 점수가 1 오르고 나에게만 알려진다 (기존 낚시 보상은 그대로)', async () => {
    clock = SATURDAY;
    const a = await join(await newMember('낚시꾼1'));
    const b = await join(await newMember('구경꾼1'));
    const bStates = b.states.length;
    await fishOnce(a);
    await until(() => lastState(a)?.points === 1);
    expect(lastState(a)).toMatchObject({ points: 1, dayPoints: 1 });
    expect(POND_FISH_IDS).toContain(a.activity[0]!.reward!.items[0]!.itemId);
    await sleep(150);
    expect(b.states.length).toBe(bStates); // 다른 사람에게는 가지 않는다
  });

  it('접속을 끊으면 점수가 저장되고, 다시 들어오면 이어진다', async () => {
    clock = SATURDAY;
    const m = await newMember('낚시꾼2');
    const a = await join(m);
    await fishOnce(a);
    await until(() => lastState(a)?.points === 1);
    await a.room.leave();
    await until(() => false || true);
    await sleep(300);
    expect(await ev.get(m.userId, 'weekend_fishing', '2026-12-19')).toMatchObject({ points: 1, dayPoints: 1 });
    const again = await join(m);
    expect(lastState(again)).toMatchObject({ points: 1, dayPoints: 1 });
  });

  it('하루 점수 한도를 넘으면 더 오르지 않는다', async () => {
    clock = SATURDAY;
    const m = await newMember('낚시꾼3');
    const today = dailyKey(clock);
    await ev.save(m.userId, 'weekend_fishing', '2026-12-19', EVENT_DAILY_POINT_MAX - 1, today, EVENT_DAILY_POINT_MAX - 1);
    const j = await join(m);
    expect(lastState(j)).toMatchObject({ points: EVENT_DAILY_POINT_MAX - 1, dayPoints: EVENT_DAILY_POINT_MAX - 1 });
    await fishOnce(j);
    await until(() => lastState(j)?.points === EVENT_DAILY_POINT_MAX);
    await fishOnce(j);
    await sleep(200);
    expect(lastState(j)).toMatchObject({ points: EVENT_DAILY_POINT_MAX, dayPoints: EVENT_DAILY_POINT_MAX });
  });

  it('날짜가 바뀌면(일요일) 오늘 점수는 0 부터 다시 오른다 (회차 점수는 이어짐)', async () => {
    clock = SATURDAY;
    const m = await newMember('낚시꾼4');
    await ev.save(m.userId, 'weekend_fishing', '2026-12-19', EVENT_DAILY_POINT_MAX, dailyKey(SATURDAY), EVENT_DAILY_POINT_MAX);
    clock = kst('2026-12-20');
    const j = await join(m);
    expect(lastState(j)).toMatchObject({ period: '2026-12-19', points: EVENT_DAILY_POINT_MAX, dayPoints: 0 });
    await fishOnce(j);
    await until(() => lastState(j)?.points === EVENT_DAILY_POINT_MAX + 1);
    expect(lastState(j)!.dayPoints).toBe(1);
  });
});

describe('단계 보상', () => {
  it('점수가 모자라면 거절하고, 클라가 점수·보상 값을 넣어 보내도 무시한다', async () => {
    clock = SATURDAY;
    const m = await newMember('욕심쟁이');
    const j = await join(m);
    const before = await dbAcorns(m.userId);
    const r = await claim(j, { stage: 1, points: 999, acorns: 99999, decoration: 'flower_arch', eventId: 'flower_festival' });
    expect(r).toMatchObject({ ok: false, stage: 1, code: 'not_enough_points' });
    expect(await dbAcorns(m.userId)).toBe(before);
  });

  it('말이 안 되는 단계(0·4)는 서버가 메시지 검사에서 버린다 (아무 일도 안 일어남)', async () => {
    clock = SATURDAY;
    const m = await newMember('장난꾸러기');
    const j = await join(m);
    const before = j.results.length;
    j.room.send(MESSAGE.EVENT_CLAIM, { stage: 0 });
    j.room.send(MESSAGE.EVENT_CLAIM, { stage: 4 });
    j.room.send(MESSAGE.EVENT_CLAIM, { stage: '1' });
    await sleep(250);
    expect(j.results.length).toBe(before);
  });

  it('점수를 채우면 1단계부터 차례로 받고, 한 번만 받는다. 3단계에는 한정 장식도 들어온다', async () => {
    clock = SATURDAY;
    const m = await newMember('낚시왕');
    await ev.save(m.userId, 'weekend_fishing', '2026-12-19', 20, '2026-12-18', 5);
    const j = await join(m);
    const base = await dbAcorns(m.userId);
    expect(lastState(j)).toMatchObject({ points: 20, claimedStage: 0 });

    // 건너뛰기는 안 된다
    expect(await claim(j, { stage: 2 })).toMatchObject({ ok: false, code: 'wrong_stage' });
    expect(await dbAcorns(m.userId)).toBe(base);

    const r1 = await claim(j, { stage: 1 });
    expect(r1).toMatchObject({ ok: true, stage: 1, acorns: 15, decoration: null });
    await until(() => acornsOf(j) === base + 15);
    expect(lastState(j)!.claimedStage).toBe(1);
    // 같은 단계 다시
    expect(await claim(j, { stage: 1 })).toMatchObject({ ok: false, code: 'already_claimed' });

    expect(await claim(j, { stage: 2 })).toMatchObject({ ok: true, acorns: 25 });
    const r3 = await claim(j, { stage: 3 });
    expect(r3).toMatchObject({ ok: true, stage: 3, acorns: 40, decoration: 'fishing_flag', duplicate: false });
    await until(() => acornsOf(j) === base + 15 + 25 + 40);
    expect(await dbAcorns(m.userId)).toBe(base + 80);
    expect(j.data[j.data.length - 1]!.progress.decorations.find((d) => d.itemId === 'fishing_flag')?.quantity).toBe(1);
    expect(lastState(j)!.claimedStage).toBe(3);
    expect(await claim(j, { stage: 3 })).toMatchObject({ ok: false, code: 'already_claimed' });
  });

  it('이미 낚시 깃발이 있으면 장식 대신 도토리를 더 받는다', async () => {
    clock = SATURDAY;
    const m = await newMember('깃발수집가');
    await pg.query(`insert into public.owned_decorations (user_id, item_id, quantity) values ($1, 'fishing_flag', 1)`, [m.userId]);
    await ev.save(m.userId, 'weekend_fishing', '2026-12-19', 20, '2026-12-18', 5);
    await pg.query(`update public.event_progress set claimed_stage = 2 where user_id = $1`, [m.userId]);
    const j = await join(m);
    const base = await dbAcorns(m.userId);
    const r = await claim(j, { stage: 3 });
    expect(r).toMatchObject({ ok: true, acorns: 70, decoration: null, duplicate: true });
    expect(await dbAcorns(m.userId)).toBe(base + 70);
  });

  it('두 번 연달아 눌러도 한 번만 받는다', async () => {
    clock = SATURDAY;
    const m = await newMember('더블클릭');
    await ev.save(m.userId, 'weekend_fishing', '2026-12-19', 5, '2026-12-18', 5);
    const j = await join(m);
    const base = await dbAcorns(m.userId);
    j.room.send(MESSAGE.EVENT_CLAIM, { stage: 1 });
    j.room.send(MESSAGE.EVENT_CLAIM, { stage: 1 });
    await until(() => j.results.length >= 2);
    expect(j.results.filter((r) => r.ok)).toHaveLength(1);
    expect(await dbAcorns(m.userId)).toBe(base + 15);
  });

  it('이벤트가 끝난 뒤에는 받지 못한다', async () => {
    clock = SATURDAY;
    const m = await newMember('늦둥이');
    await ev.save(m.userId, 'weekend_fishing', '2026-12-19', 5, '2026-12-18', 5);
    const j = await join(m);
    clock = MONDAY;
    expect(await claim(j, { stage: 1 })).toMatchObject({ ok: false, code: 'not_open' });
  });
});

describe('열림·닫힘 알림', () => {
  it('이벤트가 열리면 접속해 있는 사람에게 알리고, 닫히면 null 을 보낸다', async () => {
    clock = WEEKDAY;
    const j = await join(await newMember('지켜보는이'));
    expect(lastState(j)).toBeNull();
    // 방이 남아 있을 수 있어서 "마지막으로 본 이벤트"를 지금 시계에 먼저 맞춘다 (실제 방은 30초마다 이 일을 한다)
    (serverRoom(j) as any).events.tick();
    await sleep(50);
    clock = SATURDAY;
    (serverRoom(j) as any).events.tick();
    await until(() => lastState(j)?.id === 'weekend_fishing');
    expect(lastState(j)).toMatchObject({ points: 0, claimedStage: 0 });
    clock = MONDAY;
    (serverRoom(j) as any).events.tick();
    await until(() => lastState(j) === null);
  });
});

describe('꽃 축제', () => {
  it('꽃을 따면 점수가 오르고, 낚시는 점수가 아니다', async () => {
    clock = FESTIVAL;
    const m = await newMember('꽃지기');
    const j = await join(m);
    expect(lastState(j)).toMatchObject({ id: 'flower_festival', period: '2027-01', points: 0 });
    await fishOnce(j);
    await sleep(200);
    expect(lastState(j)!.points).toBe(0);

    const flower = GATHER_SPOTS.find((s) => s.kind === 'flower')!;
    const p = standableNear(flower.x, flower.z, 0, Math.min(0.8, flower.reach));
    await teleport(j, p.x, p.z);
    const before = j.activity.length;
    j.room.send(MESSAGE.GATHER, { spotId: flower.id });
    await until(() => j.activity.length > before);
    expect(j.activity[j.activity.length - 1]).toMatchObject({ kind: 'gather', ok: true });
    await until(() => lastState(j)?.points === 1);
  });
});
