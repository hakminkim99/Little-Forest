/**
 * Stage 5-6 통합 테스트 — 채집 저장 결과를 모를 때 (응답 유실·시간 초과·확인 실패).
 * 실제 서버 + 실제 마이그레이션 SQL(PGlite) + 실제 WebSocket 클라이언트.
 * DB 응답·네트워크 오류는 저장소 함수를 감싸서 흉내 낸다 (운영 DB 에 오류를 내지 않는다).
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { boot, type ColyseusTestServer } from '@colyseus/testing';
import type { Room as ClientRoom } from '@colyseus/sdk';
import type { PGlite } from '@electric-sql/pglite';
import {
  EVENT,
  GATHER_SPOTS,
  MESSAGE,
  ROOM_NAME,
  isCircleBlocked,
  type ActivityResultEvent,
  type QuestState,
  type QuestStateEvent,
  type SaveStatusEvent,
} from '@little-forest/shared';
import { createGameServer } from '../app';
import { createTokenVerifier } from '../auth/tokenVerifier';
import { loadEnv } from '../config/env';
import { openLocalDatabase } from '../db/pgliteDb';
import { createLocalAuth, type LocalAuth } from '../dev/localAuth';
import { withDb } from '../services';
import { VillageRoom } from './VillageRoom';
import { DEFAULT_TIMING } from './systems/activities';

const BASE = 'http://localhost:2568';
const RESPAWN_MS = 60_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let colyseus: ColyseusTestServer;
let pg: PGlite;
let auth: LocalAuth;
let villageA = '';
let villageB = '';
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

async function newMember(name: string, villageId = villageA) {
  const u = await auth.createUser(`gr${++userCount}@test.local`, 'password-1234', name);
  await pg.query('insert into public.village_members (village_id, user_id) values ($1, $2)', [villageId, u.userId]);
  expect((await api('PUT', '/me/character', u.accessToken, { name, species: 'cat', colorId: 'cheese' })).status).toBe(200);
  await pg.query('insert into public.player_progress (user_id, currency) values ($1, 0) on conflict (user_id) do nothing', [u.userId]);
  return { token: u.accessToken, userId: u.userId };
}

interface Joined {
  room: ClientRoom<any, any>;
  acts: ActivityResultEvent[];
  saves: SaveStatusEvent[];
  quest: QuestState[];
}

async function join(token: string, villageId = villageA): Promise<Joined> {
  colyseus.sdk.auth.token = token;
  const room = (await colyseus.sdk.joinOrCreate(ROOM_NAME, { villageId })) as ClientRoom<any, any>;
  const j: Joined = { room, acts: [], saves: [], quest: [] };
  room.onMessage(EVENT.ACTIVITY_RESULT, (e: ActivityResultEvent) => j.acts.push(e));
  room.onMessage(EVENT.SAVE_STATUS, (e: SaveStatusEvent) => j.saves.push(e));
  room.onMessage(EVENT.QUEST_STATE, (e: QuestStateEvent) => j.quest.push(e.state));
  room.onMessage('*', () => undefined);
  await until(() => room.state?.players !== undefined && room.state?.gatherDepleted !== undefined && j.quest.length > 0);
  return j;
}

const serverRoom = (j: Joined) => colyseus.getRoomById(j.room.roomId) as unknown as VillageRoom;
const acts = (j: Joined) => serverRoom(j)['activities'];
const nodes = (j: Joined) => acts(j).gatherNodes;
const depleted = (j: Joined) => [...(j.room.state.gatherDepleted?.keys?.() ?? [])] as string[];
const flowers = GATHER_SPOTS.filter((s) => s.kind === 'wildflower');
const qty = async (u: string, item = 'wildflower') =>
  (await pg.query<{ q: number }>('select quantity as q from public.inventory_items where user_id = $1 and item_id = $2', [u, item])).rows[0]?.q ?? 0;
const gatherEvents = async (u: string) =>
  (await pg.query<{ status: string }>('select status from public.gather_events where user_id = $1 order by created_at', [u])).rows.map((r) => r.status);

function standAt(j: Joined, spot: (typeof GATHER_SPOTS)[number]) {
  const p = serverRoom(j).state.players.get(j.room.sessionId)!;
  for (let r = 0; r <= Math.min(0.8, spot.reach); r += 0.1) {
    for (let a = 0; a < 16; a++) {
      const x = spot.x + Math.cos((a / 16) * Math.PI * 2) * r;
      const z = spot.z + Math.sin((a / 16) * Math.PI * 2) * r;
      if (!isCircleBlocked(x, z)) {
        p.x = x;
        p.z = z;
        return;
      }
    }
  }
  throw new Error('설 자리가 없음');
}

/** 채집을 보내고 첫 반응(결과 또는 저장 문제 알림)을 기다린다 */
async function gather(j: Joined, spot: (typeof GATHER_SPOTS)[number]) {
  standAt(j, spot);
  const before = { acts: j.acts.length, saves: j.saves.length };
  j.room.send(MESSAGE.GATHER, { spotId: spot.id });
  await until(() => j.acts.length > before.acts || j.saves.length > before.saves);
}

const realRepo = () => VillageRoom.activityRepo!;

beforeAll(async () => {
  VillageRoom.timing = {
    ...DEFAULT_TIMING,
    gatherRespawnMs: () => RESPAWN_MS,
    gatherSaveTimeoutMs: 400,
    gatherRecheckMs: (attempt) => Math.min(250 * 2 ** attempt, 1000),
  };
  const local = await openLocalDatabase();
  pg = local.pg;
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  const services = withDb(createTokenVerifier({ issuer: auth.issuer, keys: auth.keys }), local.db, 'local', auth);
  colyseus = await boot(createGameServer(loadEnv({ NODE_ENV: 'test', LOCAL_SUPABASE: 'true', INVITE_RATE_LIMIT_PER_MINUTE: '1000' }), services));
  for (const [name, set] of [['꽃밭 마을', (id: string) => (villageA = id)], ['옆 마을', (id: string) => (villageB = id)]] as const) {
    const o = await auth.createUser(`gr-owner-${name}@test.local`, 'password-1234', '촌장');
    await api('PUT', '/me/character', o.accessToken, { name: '촌장', species: 'bear', colorId: 'honey' });
    set((await api('POST', '/villages', o.accessToken, { name })).body.villageId);
  }
});
afterEach(() => {
  vi.restoreAllMocks();
});
afterAll(async () => {
  VillageRoom.timing = DEFAULT_TIMING;
  await colyseus.shutdown();
});

describe('채집 저장 결과 (Stage 5-6)', () => {
  it('정상 채집: 바로 확정되고 정상 재생성 시각이 정해진다. 확인 대기는 없다', async () => {
    const m = await newMember('평범');
    const j = await join(m.token);
    const spy = vi.spyOn(realRepo(), 'resolveGather');
    const t0 = Date.now();
    await gather(j, flowers[0]);
    expect(j.acts.at(-1)).toMatchObject({ ok: true, reward: { items: [{ itemId: 'wildflower', quantity: 1 }] } });
    expect(nodes(j).respawnTimeOf(flowers[0].id)).toBeGreaterThanOrEqual(t0 + RESPAWN_MS);
    expect(acts(j).unresolvedGatherCount).toBe(0);
    expect(await gatherEvents(m.userId)).toEqual(['saved']);
    await sleep(600);
    expect(spy).not.toHaveBeenCalled();
    await j.room.leave();
  });

  it('DB 가 분명히 거절하면(쿨타임) 장소를 바로 되돌린다', async () => {
    const m = await newMember('거절');
    const j = await join(m.token);
    vi.spyOn(realRepo(), 'gather').mockResolvedValueOnce({ ok: false, code: 'cooldown', readyAt: Date.now() + 1000 });
    const resolve = vi.spyOn(realRepo(), 'resolveGather');
    await gather(j, flowers[1]);
    expect(j.acts.at(-1)).toMatchObject({ ok: false });
    await until(() => !depleted(j).includes(flowers[1].id));
    expect(nodes(j).availability(flowers[1].id)).toBe('available');
    expect(acts(j).unresolvedGatherCount).toBe(0);
    expect(resolve).not.toHaveBeenCalled();
    await j.room.leave();
  });

  it('저장은 됐는데 응답이 유실되면: 다른 사람 화면에서도 사라진 채로 → 확인 결과 "저장됨" → 그때부터 정상 재생성. 아이템·퀘스트는 한 번만', async () => {
    const am = await newMember('유실');
    const bm = await newMember('구경');
    await VillageRoom.questRepo!.start(am.userId, villageA, 'bori');
    const a = await join(am.token);
    const b = await join(bm.token);
    const real = realRepo().gather;
    vi.spyOn(realRepo(), 'gather').mockImplementationOnce(async (...args) => {
      await real(...args); // DB 에는 저장됨
      throw new Error('응답 유실 (테스트)');
    });
    const spot = flowers[2];
    await gather(a, spot);
    expect(a.saves.at(-1)).toMatchObject({ ok: false, what: 'activity' });
    expect(a.acts.filter((e) => e.kind === 'gather' && e.ok)).toHaveLength(0); // 확인 전에는 "얻었어요" 없음
    expect(acts(a).unresolvedGatherCount).toBe(1);
    expect(nodes(a).availability(spot.id)).toBe('depleted');
    await until(() => depleted(b).includes(spot.id));
    // 확인 → 저장됨 → 확정
    await until(() => acts(a).unresolvedGatherCount === 0, 4000);
    const confirmedAt = Date.now();
    expect(nodes(a).respawnTimeOf(spot.id)).toBeGreaterThanOrEqual(confirmedAt - 200 + RESPAWN_MS);
    await until(() => a.acts.some((e) => e.kind === 'gather' && e.ok));
    expect(a.acts.filter((e) => e.kind === 'gather' && e.ok)).toHaveLength(1);
    await until(() => a.quest.at(-1)?.current?.progress.wildflower === 1);
    // 다른 사람 화면에서도 계속 사라져 있다 (조기 재등장 없음)
    await sleep(500);
    expect(depleted(b)).toContain(spot.id);
    expect(await qty(am.userId)).toBe(1);
    expect((await VillageRoom.questRepo!.getState(am.userId)).current?.progress).toEqual({ wildflower: 1 });
    expect(await gatherEvents(am.userId)).toEqual(['saved']);
    await Promise.all([a.room.leave(), b.room.leave()]);
  });

  it('DB 응답 시간 초과: 확인하는 동안 사라진 채로 → "저장 안 됨" 확정 → 다시 나타남. 늦게 도착한 원래 요청은 지급하지 않는다', async () => {
    const am = await newMember('느림');
    const bm = await newMember('기다림');
    await VillageRoom.questRepo!.start(am.userId, villageA, 'bori');
    const a = await join(am.token);
    const b = await join(bm.token);
    const real = realRepo().gather;
    let late: Promise<unknown> = Promise.resolve();
    vi.spyOn(realRepo(), 'gather').mockImplementationOnce((...args) => {
      // 요청이 DB 에 아주 늦게 도착한다 (서버는 400ms 만 기다린다)
      late = sleep(1500).then(() => real(...args));
      return late as ReturnType<typeof real>;
    });
    const spot = flowers[3];
    await gather(a, spot);
    expect(a.saves.at(-1)).toMatchObject({ ok: false });
    expect(acts(a).unresolvedGatherCount).toBe(1);
    await until(() => depleted(b).includes(spot.id));
    // 확인 → 아직 DB 에 없음 → "지급 안 함" 확정 → 모두에게 다시 나타남
    await until(() => !depleted(b).includes(spot.id), 4000);
    expect(nodes(a).availability(spot.id)).toBe('available');
    expect(acts(a).unresolvedGatherCount).toBe(0);
    await expect(late).resolves.toEqual({ ok: false, code: 'void' });
    expect(await qty(am.userId)).toBe(0);
    expect((await VillageRoom.questRepo!.getState(am.userId)).current?.progress).toEqual({ wildflower: 0 });
    expect(a.acts.filter((e) => e.kind === 'gather' && e.ok)).toHaveLength(0);
    await Promise.all([a.room.leave(), b.room.leave()]);
  });

  it('확인 요청 자체가 실패하면 계속 사라진 채로 점점 길게 기다려 다시 확인하고, 결과가 나오면 처리한다. 다른 장소·다른 마을은 영향 없음', async () => {
    const am = await newMember('끈질김');
    const a = await join(am.token);
    const om = await newMember('옆마을', villageB);
    const other = await join(om.token, villageB);
    vi.spyOn(realRepo(), 'gather').mockRejectedValueOnce(new Error('연결 끊김 (테스트)'));
    const calls: number[] = [];
    const real = realRepo().resolveGather;
    vi.spyOn(realRepo(), 'resolveGather').mockImplementation(async (...args) => {
      calls.push(Date.now());
      if (calls.length <= 3) throw new Error('확인 실패 (테스트)');
      return real(...args);
    });
    const spot = flowers[4];
    await gather(a, spot);
    await until(() => calls.length >= 3, 4000);
    expect(nodes(a).availability(spot.id)).toBe('depleted');
    expect(depleted(a)).toContain(spot.id);
    // 간격이 점점 길어진다 (250 → 500 → …)
    expect(calls[2] - calls[1]).toBeGreaterThan(calls[1] - calls[0] - 50);
    // 그동안 다른 장소는 평소대로
    await sleep(1300);
    await gather(a, flowers[5]);
    expect(a.acts.at(-1)).toMatchObject({ ok: true });
    // 다른 마을의 같은 장소는 그대로 나와 있다
    expect(nodes(other).availability(spot.id)).toBe('available');
    expect(depleted(other)).not.toContain(spot.id);
    expect(acts(other).unresolvedGatherCount).toBe(0);
    // 네 번째 확인 → 저장된 적 없음 → 되돌림
    await until(() => nodes(a).availability(spot.id) === 'available', 5000);
    expect(acts(a).unresolvedGatherCount).toBe(0);
    expect(await qty(am.userId)).toBe(1); // flowers[5] 하나만
    await Promise.all([a.room.leave(), other.room.leave()]);
  });

  it('확인 대기 중에 방이 닫히면 메모리 상태는 사라지고, 새로 열린 방에서는 모든 장소가 나와 있다 (서버 재시작 규칙 그대로)', async () => {
    const m = await newMember('문닫기');
    const j = await join(m.token);
    vi.spyOn(realRepo(), 'gather').mockRejectedValueOnce(new Error('연결 끊김 (테스트)'));
    vi.spyOn(realRepo(), 'resolveGather').mockRejectedValue(new Error('확인 실패 (테스트)'));
    const spot = flowers[6];
    await gather(j, spot);
    expect(acts(j).unresolvedGatherCount).toBe(1);
    const oldRoomId = j.room.roomId;
    await j.room.leave();
    await until(() => !colyseus.getRoomById(oldRoomId));
    vi.restoreAllMocks();
    const again = await join(m.token);
    expect(again.room.roomId).not.toBe(oldRoomId);
    expect(depleted(again)).toEqual([]);
    expect(nodes(again).availability(spot.id)).toBe('available');
    await again.room.leave();
  });
});
