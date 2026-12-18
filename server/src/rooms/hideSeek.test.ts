/**
 * 업데이트 20-C: 숨바꼭질 통합 테스트 (실제 서버 + 실제 WebSocket 클라이언트 여러 명 + 로컬 DB).
 * 가장 중요한 것: 숨은 사람의 위치·자리가 술래(와 다른 사람)에게 어떤 경로로도 가지 않는다.
 * (테스트에서 서버 쪽 위치를 직접 옮기는 것은 "그 자리까지 걸어간 상태"를 빨리 만들기 위해서다)
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

vi.setConfig({ testTimeout: 60_000 });
import { boot, type ColyseusTestServer } from '@colyseus/testing';
import type { Room as ClientRoom } from '@colyseus/sdk';
import type { PGlite } from '@electric-sql/pglite';
import {
  EVENT,
  GATHER_SPOTS,
  HIDE_FIELD_DEF,
  HIDE_SPACE,
  HIDE_SPOTS,
  HOUSE_TRANSITION_COOLDOWN_MS,
  MESSAGE,
  ROOM_NAME,
  getHideSpot,
  hideDoorstep,
  hidePavilionGatePoint,
  hideSpotHidePoint,
  hideSpotSearchPoint,
  isInHideLobby,
  type HideResultEvent,
  type HideStateEvent,
  type HideTimings,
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
import { hideRewardRequestId } from './systems/hideSeekSystem';
import { VillageRoom } from './VillageRoom';

const BASE = 'http://localhost:2568';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** 긴 판(한 판 전체를 차근차근 확인하는 테스트) / 짧은 판(시간 끝·반복) */
const LONG: HideTimings = { countMs: 1500, seekMs: 14000, doneMs: 900, minSeekMs: 100 };
const SHORT: HideTimings = { countMs: 1200, seekMs: 2500, doneMs: 700, minSeekMs: 100 };

let colyseus: ColyseusTestServer;
let pg: PGlite;
let auth: LocalAuth;
let villageId = '';
let userCount = 0;
let rewardCalls: { userId: string; requestId: string; acorns: number }[] = [];
const everyone: ClientRoom<any, any>[] = [];

async function api(method: string, path: string, token?: string, body?: unknown) {
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, any> };
}

async function until(check: () => boolean, timeout = 6000) {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeout) throw new Error('시간 초과');
    await sleep(15);
  }
}

interface Member {
  userId: string;
  token: string;
  name: string;
}

async function newMember(name: string): Promise<Member> {
  const u = await auth.createUser(`hs${++userCount}@test.local`, 'password-1234', name);
  await pg.query('insert into public.village_members (village_id, user_id) values ($1, $2)', [villageId, u.userId]);
  expect((await api('PUT', '/me/character', u.accessToken, { name, species: 'rabbit', colorId: 'snow' })).status).toBe(200);
  return { userId: u.userId, token: u.accessToken, name };
}

interface Logged {
  type: string;
  payload: any;
}
interface Joined {
  m: Member;
  room: ClientRoom<any, any>;
  /** 이 사람이 받은 모든 메시지 (받은 순서) */
  log: Logged[];
  rejected: RejectedEvent[];
  results: SpaceResultEvent[];
}

async function join(m: Member): Promise<Joined> {
  colyseus.sdk.auth.token = m.token;
  const room = (await colyseus.sdk.joinOrCreate(ROOM_NAME, { villageId })) as ClientRoom<any, any>;
  const j: Joined = { m, room, log: [], rejected: [], results: [] };
  everyone.push(room);
  let gotData = false;
  for (const t of Object.values(EVENT)) room.onMessage(t, (payload: unknown) => j.log.push({ type: t, payload }));
  room.onMessage(EVENT.PLAYER_DATA, (_: PlayerDataEvent) => (gotData = true));
  room.onMessage(EVENT.REJECTED, (e: RejectedEvent) => j.rejected.push(e));
  room.onMessage(EVENT.SPACE_RESULT, (e: SpaceResultEvent) => j.results.push(e));
  await until(() => room.state?.players !== undefined && gotData);
  return j;
}

const serverRoom = (j: Joined) => colyseus.getRoomById(j.room.roomId) as unknown as VillageRoom;
const serverPlayer = (j: Joined) => serverRoom(j).state.players.get(j.room.sessionId)!;
/** viewer 화면(받은 방 상태)에 보이는 who */
const seen = (viewer: Joined, who: Joined) => viewer.room.state.players.get(who.room.sessionId);
const events = <T>(j: Joined, type: string) => j.log.filter((l) => l.type === type).map((l) => l.payload as T);
const lastState = (j: Joined) => events<HideStateEvent>(j, EVENT.HIDE_STATE).at(-1)!;

function placeAt(j: Joined, x: number, z: number, rotY = 0) {
  const p = serverPlayer(j);
  p.x = x;
  p.z = z;
  p.rotY = rotY;
}

async function send(j: Joined, type: string, body: object = {}): Promise<SpaceResultEvent> {
  const n = j.results.length;
  j.room.send(type, body);
  await until(() => j.results.length > n);
  return j.results[j.results.length - 1];
}

/** 정자 문 앞으로 걸어가 숲에 들어간다 */
async function enterForest(j: Joined) {
  const g = hidePavilionGatePoint();
  placeAt(j, g.x, g.z);
  const r = await send(j, MESSAGE.HIDE_ENTER);
  expect(r.ok, JSON.stringify(r)).toBe(true);
  await until(() => events(j, EVENT.HIDE_STATE).length > 0);
}

const nextPhase = (j: Joined, phase: string, timeout = 8000) => until(() => lastState(j)?.phase === phase, timeout);
const spotSearchPlace = (j: Joined, spotId: string) => {
  const p = hideSpotSearchPoint(getHideSpot(spotId)!);
  placeAt(j, p.x, p.z);
};

/** 숲에 모두 들어가 시작할 준비를 한다 */
async function party(names: string[]): Promise<Joined[]> {
  const js: Joined[] = [];
  for (const n of names) js.push(await join(await newMember(n)));
  for (const j of js) await enterForest(j);
  await until(() => js.every((j) => lastState(j).participants.length === js.length));
  return js;
}

/** 모두 같은 숲에서 나와 마을로 (다음 테스트를 깨끗하게) */
async function leaveAll(js: Joined[]) {
  for (const j of js) j.room.leave();
  await sleep(150);
}

const acorns = async (userId: string) => (await pg.query<{ c: number }>('select currency as c from public.player_progress where user_id = $1', [userId])).rows[0].c;
const title = async (userId: string) => (await pg.query<{ t: string | null }>('select active_title as t from public.player_progress where user_id = $1', [userId])).rows[0].t;

beforeAll(async () => {
  const local = await openLocalDatabase();
  pg = local.pg;
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  const services = withDb(createTokenVerifier({ issuer: auth.issuer, keys: auth.keys }), local.db, 'local', auth);
  colyseus = await boot(createGameServer(loadEnv({ NODE_ENV: 'test', LOCAL_SUPABASE: 'true', INVITE_RATE_LIMIT_PER_MINUTE: '1000' }), services));
  // 보상 요청을 센다 (진짜 DB 로 그대로 보낸다) · 단계 시간을 짧게
  const real = services.hideSeek;
  VillageRoom.hideSeekRepo = {
    reward: async (userId, requestId, a, cap) => {
      rewardCalls.push({ userId, requestId, acorns: a });
      return real.reward(userId, requestId, a, cap);
    },
  };
  VillageRoom.hideSeekTimings = LONG;
  const o = await auth.createUser('hsowner@test.local', 'password-1234', '숲촌장');
  villageId = (await api('POST', '/villages', o.accessToken, { name: '숨바꼭질 마을' })).body.villageId;
});
afterEach(async () => {
  // 테스트가 중간에 실패해도 다음 테스트에 사람이 남지 않게 모두 내보낸다
  for (const r of everyone.splice(0)) {
    try {
      await r.leave();
    } catch {
      /* 이미 나감 */
    }
  }
  await sleep(250);
});
afterAll(async () => {
  VillageRoom.hideSeekTimings = undefined;
  await colyseus.shutdown();
});

describe('숨바꼭질 한 판 (실제 서버)', () => {
  it('정자에서 들어가 → 술래 정하고 시작 → 숨기 → 찾기 → 결과·보상 → 대기로 돌아온다. 숨은 사람 정보는 술래에게 가지 않는다', async () => {
    rewardCalls = [];
    const [a, b, c] = await party(['술래', '숨은이', '숨은이둘']);
    expect(serverPlayer(a).space).toBe(HIDE_SPACE);
    // 대기 중에는 모두 서로 보인다
    expect(seen(a, b)).toBeDefined();
    expect(seen(b, c)).toBeDefined();
    expect(lastState(a)).toMatchObject({ phase: 'lobby', canStart: true, canSolo: false });

    a.room.send(MESSAGE.HIDE_VOLUNTEER, {});
    await until(() => lastState(a).volunteer);
    const logStart = { a: a.log.length, b: b.log.length, c: c.log.length };
    a.room.send(MESSAGE.HIDE_START, {});
    await nextPhase(b, 'counting');
    expect(lastState(a)).toMatchObject({ role: 'seeker', seekerName: '술래' });
    expect(lastState(b)).toMatchObject({ role: 'hider', seekerName: '술래', hiding: false });
    expect(lastState(c).role).toBe('hider');

    // 세는 동안: 술래 화면에는 숨을 사람이 없다. 숨는 사람끼리도 서로 안 보인다. 숨는 사람 화면에는 술래가 보인다
    await until(() => seen(a, b) === undefined && seen(a, c) === undefined && seen(b, c) === undefined && seen(c, b) === undefined);
    expect(seen(b, a)).toBeDefined();
    // 세는 동안 술래는 움직이지 않는다
    const before = { x: serverPlayer(a).x, z: serverPlayer(a).z };
    a.room.send(MESSAGE.INPUT, { seq: 1, dx: 1, dz: 0 });
    await sleep(200);
    expect(serverPlayer(a).x).toBeCloseTo(before.x, 5);

    // 숨기: 자리에서 멀면 거절, 가까이 가서 숨으면 그 자리 뒤로 옮겨진다
    b.room.send(MESSAGE.HIDE_HIDE, { spotId: 'spot-0' });
    await until(() => b.rejected.some((r) => r.action === 'hide' && r.reason.includes('가까이')));
    spotSearchPlace(b, 'spot-0');
    b.room.send(MESSAGE.HIDE_HIDE, { spotId: 'spot-0' });
    await until(() => lastState(b).hiding);
    const hp = hideSpotHidePoint(getHideSpot('spot-0')!);
    expect(serverPlayer(b).x).toBeCloseTo(hp.x, 3);
    expect(events(b, EVENT.HIDE_POSE).length).toBeGreaterThan(0);
    // c 는 아무것도 안 하고 시간이 끝나기를 기다린다 (자동으로 가장 가까운 자리에 숨는다)
    const cSpot = HIDE_SPOTS[7];
    spotSearchPlace(c, cSpot.id);

    await nextPhase(a, 'seeking');
    await until(() => lastState(c).hiding);
    expect(lastState(a)).toMatchObject({ role: 'seeker', hiddenLeft: 2 });
    expect(seen(a, b)).toBeUndefined();
    expect(seen(a, c)).toBeUndefined();

    // ── 정보가 새지 않는다: 시작부터 지금까지 술래가 받은 모든 메시지에 숨은 사람의 id·자리가 없다 ──
    const aSince = JSON.stringify(a.log.slice(logStart.a));
    for (const hider of [b, c]) {
      expect(aSince.includes(hider.room.sessionId), '술래가 받은 메시지에 숨은 사람 id').toBe(false);
      expect(aSince.includes(hider.m.userId), '술래가 받은 메시지에 숨은 사람 userId').toBe(false);
    }
    expect(aSince.includes('spot-0')).toBe(false);
    expect(aSince.includes(cSpot.id)).toBe(false);
    // 숨은 사람 서로의 id 도 안 간다
    expect(JSON.stringify(b.log.slice(logStart.b)).includes(c.room.sessionId)).toBe(false);
    expect(JSON.stringify(c.log.slice(logStart.c)).includes(b.room.sessionId)).toBe(false);
    // 술래 화면의 상태에는 술래 자신 말고 사람이 없다 (숲 밖 마을 사람은 없다)
    const inA = [...a.room.state.players.keys()];
    expect(inA).toEqual([a.room.sessionId]);

    // ── 대상을 지정해 위치를 캐는 시도: 가까이서도 멀리서도, 없는 사람과 똑같이 답한다 ──
    const greetReason = async (j: Joined, target: string) => {
      const n = j.rejected.length;
      j.room.send(MESSAGE.GREET, { targetSessionId: target });
      await until(() => j.rejected.length > n);
      return j.rejected[j.rejected.length - 1];
    };
    const petReason = async (j: Joined, target: string) => {
      const n = j.rejected.length;
      j.room.send(MESSAGE.PET_INTERACT, { targetSessionId: target });
      await until(() => j.rejected.length > n);
      return j.rejected[j.rejected.length - 1];
    };
    const none = await greetReason(a, 'no-such-session-id');
    spotSearchPlace(a, 'spot-0'); // b 의 바로 옆
    const nearB = await greetReason(a, b.room.sessionId);
    placeAt(a, HIDE_FIELD_DEF.spawn.x, HIDE_FIELD_DEF.spawn.z); // 먼 곳
    const farB = await greetReason(a, b.room.sessionId);
    const farC = await greetReason(a, c.room.sessionId);
    expect(nearB).toEqual(none);
    expect(farB).toEqual(none);
    expect(farC).toEqual(none);
    const petNone = await petReason(a, 'no-such-session-id');
    expect(await petReason(a, b.room.sessionId)).toEqual(petNone);
    // 숨은 사람은 말도 인사도 못 한다
    b.room.send(MESSAGE.CHAT, { text: '여기야' });
    await until(() => b.rejected.some((r) => r.action === 'chat'));
    expect(a.log.some((l) => l.type === EVENT.SOCIAL && JSON.stringify(l.payload).includes('여기야'))).toBe(false);

    // ── 찾기: 아무도 없는 자리 / 너무 먼 자리 / 연타 ──
    const missCount = () => events(a, EVENT.HIDE_MISS).length;
    spotSearchPlace(a, 'spot-3');
    a.room.send(MESSAGE.HIDE_SEARCH, { spotId: 'spot-3' });
    await until(() => missCount() === 1);
    a.room.send(MESSAGE.HIDE_SEARCH, { spotId: 'spot-3' }); // 연타: 조용히 무시
    await sleep(150);
    expect(missCount()).toBe(1);
    a.room.send(MESSAGE.HIDE_SEARCH, { spotId: 'spot-11' }); // 멀다: 거절 (내 위치만의 문제)
    await sleep(1700);
    spotSearchPlace(a, 'spot-0');
    a.room.send(MESSAGE.HIDE_SEARCH, { spotId: 'spot-99' }); // 없는 자리도 "여긴 없네"
    await until(() => missCount() === 2);
    expect(events<{ text: string }>(a, EVENT.HIDE_MISS).map((m) => m.text)).toEqual([events<{ text: string }>(a, EVENT.HIDE_MISS)[0].text, events<{ text: string }>(a, EVENT.HIDE_MISS)[0].text]);

    // 숨은 자리를 찾는다 → b 가 드러나 구경꾼이 된다
    await sleep(1600);
    a.room.send(MESSAGE.HIDE_SEARCH, { spotId: 'spot-0' });
    await until(() => events(a, EVENT.HIDE_FOUND).length === 1);
    expect(events<any>(a, EVENT.HIDE_FOUND)[0]).toMatchObject({ foundNames: ['숨은이'], seekerName: '술래' });
    await until(() => seen(a, b) !== undefined);
    expect(seen(a, c)).toBeUndefined(); // c 는 아직 안 보인다
    expect(lastState(b)).toMatchObject({ role: 'spectator', hiding: false });
    expect(lastState(a).hiddenLeft).toBe(1);
    await until(() => seen(c, b) !== undefined); // 구경꾼은 숨은 사람에게도 보인다

    // 마지막 자리를 찾으면 판이 끝난다: 결과·보상·칭호
    await sleep(1600);
    spotSearchPlace(a, cSpot.id);
    a.room.send(MESSAGE.HIDE_SEARCH, { spotId: cSpot.id });
    await nextPhase(a, 'done');
    await until(() => [a, b, c].every((j) => events(j, EVENT.HIDE_RESULT).length === 1));
    expect(events<HideResultEvent>(a, EVENT.HIDE_RESULT)[0]).toMatchObject({ outcome: 'allFound', seekerName: '술래', acorns: 13, first: true });
    expect(events<HideResultEvent>(b, EVENT.HIDE_RESULT)[0]).toMatchObject({ acorns: 5, first: true });
    expect(await acorns(a.m.userId)).toBe(113);
    expect(await acorns(b.m.userId)).toBe(105);
    expect(await title(a.m.userId)).toBe('hide_seek_dreamer');
    // 보상 요청은 사람마다 정확히 한 번, 요청 id 는 (판, 사용자)로 정해진다
    expect(rewardCalls.map((r) => r.userId).sort()).toEqual([a.m.userId, b.m.userId, c.m.userId].sort());
    expect(new Set(rewardCalls.map((r) => r.requestId)).size).toBe(3);
    for (const r of rewardCalls) expect(r.requestId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(hideRewardRequestId('r', 'u')).toBe(hideRewardRequestId('r', 'u'));
    expect(hideRewardRequestId('r', 'u')).not.toBe(hideRewardRequestId('r2', 'u'));
    // 끝나면 모두 서로 보인다
    await until(() => seen(a, c) !== undefined);

    // 잠시 뒤 대기로: 모두 정자 안, 서로 보임
    await nextPhase(a, 'lobby');
    await nextPhase(c, 'lobby');
    for (const j of [a, b, c]) {
      expect(isInHideLobby(serverPlayer(j).x, serverPlayer(j).z)).toBe(true);
    }
    expect(seen(a, b)).toBeDefined();
    expect(seen(a, c)).toBeDefined();
    await leaveAll([a, b, c]);
  });
});

/** 한 판을 시작해 숨을 때까지 (술래 = 첫 사람). hiders 는 spots[i] 에 숨는다 */
async function startRound(js: Joined[], spots: string[]) {
  const [seeker, ...hiders] = js;
  seeker.room.send(MESSAGE.HIDE_VOLUNTEER, {});
  await until(() => lastState(seeker).volunteer);
  seeker.room.send(MESSAGE.HIDE_START, {});
  await nextPhase(seeker, 'counting');
  for (let i = 0; i < hiders.length; i++) {
    spotSearchPlace(hiders[i], spots[i]);
    hiders[i].room.send(MESSAGE.HIDE_HIDE, { spotId: spots[i] });
    await until(() => lastState(hiders[i]).hiding);
  }
  await nextPhase(seeker, 'seeking');
  return { seeker, hiders };
}

describe('숨바꼭질 — 나오기·시간 끝·혼자 놀기·나가기·거절', () => {
  beforeAll(() => {
    VillageRoom.hideSeekTimings = SHORT;
  });
  it('찾는 중에 스스로 나오면 그 자리가 아니라 대기 정자에서 다시 보인다 (자리에서 나타나지 않는다)', async () => {
    const js = await party(['술래A', '숨은이A']);
    const { seeker, hiders } = await startRound(js, ['spot-2']);
    const [h] = hiders;
    expect(seen(seeker, h)).toBeUndefined();
    const spotPos = hideSpotHidePoint(getHideSpot('spot-2')!);
    h.room.send(MESSAGE.HIDE_UNHIDE, {});
    await until(() => seen(seeker, h) !== undefined);
    // 술래 화면에서 처음 보이는 순간부터 대기 정자 안이다 (그 자리 옆이 아니다)
    const s = seen(seeker, h);
    expect(isInHideLobby(s.x, s.z)).toBe(true);
    expect(Math.hypot(s.x - spotPos.x, s.z - spotPos.z)).toBeGreaterThan(3);
    expect(lastState(h)).toMatchObject({ role: 'spectator', hiding: false });
    // 숨은 사람이 하나도 안 남아 판이 끝난다 (찾은 사람이 없으므로 '중단'으로 친다)
    await nextPhase(seeker, 'done');
    expect(events<HideResultEvent>(seeker, EVENT.HIDE_RESULT)[0]).toMatchObject({ outcome: 'abandoned' });
    await leaveAll(js);
  });

  it('시간이 끝나면 끝까지 숨은 사람이 드러나고 도토리를 받는다. 오늘 한도를 채운 사람은 DB 를 부르지 않고도 놀 수 있다', async () => {
    rewardCalls = [];
    const js = await party(['술래B', '숨은이B']);
    const { seeker, hiders } = await startRound(js, ['spot-4']);
    const [h] = hiders;
    await nextPhase(seeker, 'done', 9000);
    await until(() => events(h, EVENT.HIDE_RESULT).length === 1);
    expect(events<HideResultEvent>(h, EVENT.HIDE_RESULT)[0]).toMatchObject({ outcome: 'timeUp', survivors: ['숨은이B'], acorns: 13, first: true });
    expect(events<HideResultEvent>(seeker, EVENT.HIDE_RESULT)[0]).toMatchObject({ acorns: 5 });
    await nextPhase(seeker, 'lobby');
    expect(rewardCalls).toHaveLength(2);
    // 오늘 한도(6판)를 DB 에서 다 채운 것으로 만들고 한 판 더: 놀 수는 있고 도토리는 없다
    await pg.query(
      `insert into public.hide_seek_daily (user_id, day, rewarded) values ($1, public.lf_daily_today(), 6)
       on conflict (user_id, day) do update set rewarded = 6`,
      [h.m.userId],
    );
    const before = await acorns(h.m.userId);
    const second = await startRound(js, ['spot-4']);
    await nextPhase(second.seeker, 'done', 9000);
    await until(() => events(h, EVENT.HIDE_RESULT).length === 2);
    expect(events<HideResultEvent>(h, EVENT.HIDE_RESULT)[1]).toMatchObject({ acorns: 0, capped: true });
    expect(await acorns(h.m.userId)).toBe(before);
    // 서버가 한도를 알게 됐으니 다음 판은 DB 를 부르지 않는다
    await nextPhase(second.seeker, 'lobby');
    const calls = rewardCalls.filter((r) => r.userId === h.m.userId).length;
    const third = await startRound(js, ['spot-4']);
    await nextPhase(third.seeker, 'done', 9000);
    await until(() => events(h, EVENT.HIDE_RESULT).length === 3);
    expect(events<HideResultEvent>(h, EVENT.HIDE_RESULT)[2]).toMatchObject({ acorns: 0, capped: true });
    expect(rewardCalls.filter((r) => r.userId === h.m.userId).length).toBe(calls);
    await leaveAll(js);
  });

  it('혼자 들어가면 "혼자 놀기"로 두리가 술래를 하고, 두리의 움직임이 오며, 판은 반드시 끝난다', async () => {
    const [solo] = await party(['외톨이']);
    solo.room.send(MESSAGE.HIDE_START, {});
    await until(() => solo.rejected.some((r) => r.action === 'hide' && r.reason.includes('혼자')));
    expect(lastState(solo).phase).toBe('lobby');
    expect(lastState(solo)).toMatchObject({ canStart: false, canSolo: true });
    solo.room.send(MESSAGE.HIDE_START, { solo: true });
    await nextPhase(solo, 'counting');
    expect(lastState(solo)).toMatchObject({ duriSeeker: true, seekerName: '두리', role: 'hider' });
    spotSearchPlace(solo, 'spot-1');
    solo.room.send(MESSAGE.HIDE_HIDE, { spotId: 'spot-1' });
    await until(() => lastState(solo).hiding);
    await nextPhase(solo, 'seeking');
    await until(() => events(solo, EVENT.HIDE_DURI).length > 5);
    const duri = events<any>(solo, EVENT.HIDE_DURI).at(-1);
    expect(Number.isFinite(duri.x) && Number.isFinite(duri.z)).toBe(true);
    await nextPhase(solo, 'done', 9000);
    expect(events<HideResultEvent>(solo, EVENT.HIDE_RESULT)[0]).toMatchObject({ seekerName: '두리' });
    await leaveAll([solo]);
  });

  it('술래가 나가면 남은 사람 중에서 새 술래가 정해지고 판은 이어진다. 한 명만 남으면 끝난다', async () => {
    const js = await party(['술래C', '숨은이C', '숨은이D']);
    const [a, b, c] = js;
    const { seeker } = await startRound(js, ['spot-5', 'spot-6']);
    // a 가 출구 앞에서 나간다
    await sleep(HOUSE_TRANSITION_COOLDOWN_MS + 100);
    placeAt(a, HIDE_FIELD_DEF.exit.x, HIDE_FIELD_DEF.exit.z - 0.6, 0);
    const r = await send(a, MESSAGE.HIDE_LEAVE);
    expect(r).toMatchObject({ ok: true, space: '' });
    // 새 술래: 숨어 있던 b 또는 c — 정자로 옮겨져 술래가 된다
    await until(() => lastState(b).seekerName !== '술래C' && lastState(b).seekerName !== '');
    const newSeeker = lastState(b).seekerName === '숨은이C' ? b : c;
    const other = newSeeker === b ? c : b;
    expect(lastState(newSeeker).role).toBe('seeker');
    expect(isInHideLobby(serverPlayer(newSeeker).x, serverPlayer(newSeeker).z)).toBe(true);
    // 남은 숨은 사람은 여전히 새 술래에게 안 보인다
    expect(seen(newSeeker, other)).toBeUndefined();
    // 한 명만 남으면 끝: 새 술래가 나간다
    await sleep(HOUSE_TRANSITION_COOLDOWN_MS + 100);
    placeAt(newSeeker, HIDE_FIELD_DEF.exit.x, HIDE_FIELD_DEF.exit.z - 0.6, 0);
    await send(newSeeker, MESSAGE.HIDE_LEAVE);
    await nextPhase(other, 'done');
    expect(events<HideResultEvent>(other, EVENT.HIDE_RESULT)[0]).toBeDefined();
    expect(seeker.room.sessionId).toBe(a.room.sessionId);
    await leaveAll(js);
  });

  it('판 중에 늦게 들어오면 구경꾼이고 숨은 사람은 보이지 않는다. 마을 사람 화면에는 숲 사람이 안 온다', async () => {
    const js = await party(['술래E', '숨은이E']);
    const { seeker, hiders } = await startRound(js, ['spot-8']);
    const late = await join(await newMember('늦은이'));
    await enterForest(late);
    expect(lastState(late)).toMatchObject({ phase: 'seeking', role: 'spectator' });
    expect(seen(late, hiders[0])).toBeUndefined();
    await until(() => seen(late, seeker) !== undefined);
    // 마을에 있는 사람은 숲 안 사람을 받지 않는다
    const villager = await join(await newMember('마을사람'));
    await sleep(100);
    for (const j of [seeker, hiders[0], late]) expect(seen(villager, j)).toBeUndefined();
    // 숨은 사람 전체가 늦은이의 메시지 기록에도 없다
    expect(JSON.stringify(late.log.filter((l) => l.type.startsWith('hide'))).includes(hiders[0].room.sessionId)).toBe(false);
    expect(hiders[0].room.sessionId in Object.fromEntries(late.room.state.players.entries())).toBe(false);
    await leaveAll([...js, late, villager]);
  });

  it('거절: 판 밖에서 숨기·찾기·나오기, 술래 아닌 사람의 찾기, 숲 밖 요청, 정자에서 먼 곳에서 들어가기, 숨어 있을 때 나가기', async () => {
    const js = await party(['술래F', '숨은이F']);
    const [a, b] = js;
    const reasons = (j: Joined) => j.rejected.filter((r) => r.action === 'hide').map((r) => r.reason);
    b.room.send(MESSAGE.HIDE_HIDE, { spotId: 'spot-0' });
    b.room.send(MESSAGE.HIDE_SEARCH, { spotId: 'spot-0' });
    b.room.send(MESSAGE.HIDE_UNHIDE, {});
    await until(() => reasons(b).length >= 3);
    const { hiders } = await startRound(js, ['spot-9']);
    // 술래가 아닌 사람은 찾을 수 없다
    const n = reasons(b).length;
    hiders[0].room.send(MESSAGE.HIDE_SEARCH, { spotId: 'spot-9' });
    await until(() => reasons(b).length > n);
    // 숨어 있는 동안 나갈 수 없다
    const r = await send(b, MESSAGE.HIDE_LEAVE);
    expect(r.ok).toBe(false);
    expect(serverPlayer(b).space).toBe(HIDE_SPACE);
    await nextPhase(a, 'done', 9000);
    await leaveAll(js);
    // 마을 밖에서 들어가려 하면 거절
    const far = await join(await newMember('먼곳'));
    placeAt(far, 0, 0);
    expect((await send(far, MESSAGE.HIDE_ENTER)).ok).toBe(false);
    // 숲 밖에서의 숨기·시작 요청은 조용히 무시된다 (서버 상태가 바뀌지 않는다)
    far.room.send(MESSAGE.HIDE_START, {});
    far.room.send(MESSAGE.HIDE_HIDE, { spotId: 'spot-0' });
    await sleep(150);
    expect(serverPlayer(far).space).toBe('');
    // 두리 가까이에서는 들어갈 수 있다
    const duri = (serverRoom(far) as any).villagers.position('duri') as { x: number; z: number };
    placeAt(far, duri.x + 1, duri.z);
    expect((await send(far, MESSAGE.HIDE_ENTER)).ok).toBe(true);
    await leaveAll([far]);
  });

  it('숲 안 위치는 저장되지 않고 마을 위치가 저장된다. 숲에서는 낚시·채집·마을 활동이 막힌다', async () => {
    const j = await join(await newMember('저장확인'));
    await enterForest(j);
    const pose = (serverRoom(j) as any).savedVillagePose(serverPlayer(j)) as { x: number; z: number };
    // 들어가기 전 마을 위치(정자 문 앞)가 저장된다 — 숲 좌표(z≈140)가 아니다
    expect(Math.abs(pose.z)).toBeLessThan(80);
    const g = hidePavilionGatePoint();
    expect(Math.hypot(pose.x - g.x, pose.z - g.z)).toBeLessThan(1);
    for (const [type, body] of [[MESSAGE.FISH_CAST, {}], [MESSAGE.GATHER, { spotId: GATHER_SPOTS.find((g) => !g.space)!.id }], [MESSAGE.TALK, { villagerId: 'duri', hour: 12 }]] as const) {
      const n = j.rejected.length;
      j.room.send(type, body);
      await until(() => j.rejected.length > n);
      expect(j.rejected[j.rejected.length - 1].reason).toContain('숨바꼭질 숲');
    }
    // 정자 문 앞 위치 확인
    expect(hideDoorstep()).toBeDefined();
    await leaveAll([j]);
  });
});
