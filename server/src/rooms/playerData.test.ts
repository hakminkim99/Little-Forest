/**
 * 7단계 저장·불러오기 통합 테스트 — 실제 서버 + 실제 마이그레이션 SQL(PGlite) + 실제 WebSocket 클라이언트.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { boot, type ColyseusTestServer } from '@colyseus/testing';
import type { Room as ClientRoom } from '@colyseus/sdk';
import type { PGlite } from '@electric-sql/pglite';
import {
  EVENT,
  MESSAGE,
  ROOM_NAME,
  STARTER_KIT,
  PLAYER_RADIUS,
  checkDecorationSpot,
  type PlayerDataEvent,
  type RejectedEvent,
  type SaveStatusEvent,
  type VillageInfoEvent,
} from '@little-forest/shared';
import { createGameServer } from '../app';
import { createTokenVerifier } from '../auth/tokenVerifier';
import { loadEnv } from '../config/env';
import { openLocalDatabase } from '../db/pgliteDb';
import type { PositionRow } from '../db/playerRepo';
import { createLocalAuth, type LocalAuth } from '../dev/localAuth';
import { withDb } from '../services';
import { VillageRoom } from './VillageRoom';
import { PositionSaver } from './systems/positionSaver';

const BASE = 'http://localhost:2568';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let colyseus: ColyseusTestServer;
let pg: PGlite;
let auth: LocalAuth;
let villageId = '';
let owner = { token: '', userId: '' };
let userCount = 0;

async function api(method: string, path: string, token?: string, body?: unknown) {
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, any> };
}

async function until(check: () => boolean, timeout = 3000) {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeout) throw new Error('시간 초과');
    await sleep(20);
  }
}

/** 새 구성원 (초대 링크로 가입한 것과 같은 상태) + 캐릭터 저장 */
async function newMember(name = '주민') {
  const u = await auth.createUser(`p${++userCount}@test.local`, 'password-1234', name);
  await pg.query('insert into public.village_members (village_id, user_id) values ($1, $2)', [villageId, u.userId]);
  expect((await api('PUT', '/me/character', u.accessToken, { name, species: 'rabbit', colorId: 'snow' })).status).toBe(200);
  return { token: u.accessToken, userId: u.userId };
}

interface Joined {
  room: ClientRoom<any, any>;
  data: PlayerDataEvent[];
  info: VillageInfoEvent[];
  rejected: RejectedEvent[];
  saves: SaveStatusEvent[];
}

async function join(token: string): Promise<Joined> {
  colyseus.sdk.auth.token = token;
  const room = (await colyseus.sdk.joinOrCreate(ROOM_NAME, { villageId })) as ClientRoom<any, any>;
  const j: Joined = { room, data: [], info: [], rejected: [], saves: [] };
  room.onMessage(EVENT.PLAYER_DATA, (e: PlayerDataEvent) => j.data.push(e));
  room.onMessage(EVENT.VILLAGE_INFO, (e: VillageInfoEvent) => j.info.push(e));
  room.onMessage(EVENT.REJECTED, (e: RejectedEvent) => j.rejected.push(e));
  room.onMessage(EVENT.SAVE_STATUS, (e: SaveStatusEvent) => j.saves.push(e));
  room.onMessage(EVENT.SOCIAL_HISTORY, () => undefined);
  room.onMessage(EVENT.SOCIAL, () => undefined);
  await until(() => room.state?.players !== undefined && j.data.length > 0);
  return j;
}

const me = (j: Joined) => j.room.state.players.get(j.room.sessionId);
/**
 * 내 캐릭터 근처에서 장식물을 놓을 수 있는 자리 (서버와 같은 규칙으로 찾음).
 * 업데이트 9: 길·문 앞을 피하고, 사람·주민이 서 있는 자리도 피한다 (주민은 움직이므로 여유를 둔다)
 */
function spotNear(j: Joined, itemId = 'wood_crate') {
  const p = me(j);
  const placed = [...j.room.state.decorations.values()] as { x: number; z: number }[];
  const occupants: { x: number; z: number; radius?: number }[] = [];
  j.room.state.players.forEach((o: { x: number; z: number; space: string }) => {
    if (!o.space) occupants.push({ x: o.x, z: o.z, radius: PLAYER_RADIUS + 0.1 });
  });
  j.room.state.villagers.forEach((v: { x: number; z: number }) => occupants.push({ x: v.x, z: v.z, radius: 1.2 }));
  for (const d of [1.2, 1.8, 2.4]) {
    for (let a = 0; a < 16; a++) {
      const x = p.x + Math.cos((a / 16) * Math.PI * 2) * d;
      const z = p.z + Math.sin((a / 16) * Math.PI * 2) * d;
      if (checkDecorationSpot(x, z, p, placed, { itemId, occupants }).ok) return { x, z };
    }
  }
  throw new Error('놓을 자리가 없음');
}
const latest = (j: Joined) => j.data[j.data.length - 1].progress;
const decorationCount = (j: Joined) => j.room.state.decorations.size as number;

async function leaveAll(...rooms: Joined[]) {
  await Promise.all(rooms.map((j) => j.room.leave().catch(() => undefined)));
  await sleep(150);
}

/** 실제 Supabase 처럼 authenticated 역할 + JWT 의 sub 로 쿼리 */
async function asUser<T>(userId: string, sql: string) {
  return pg.transaction(async (tx) => {
    await tx.exec('set local role authenticated');
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: userId, role: 'authenticated' })]);
    return (await tx.query<T>(sql)).rows;
  });
}

beforeAll(async () => {
  const local = await openLocalDatabase();
  pg = local.pg;
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  const services = withDb(createTokenVerifier({ issuer: auth.issuer, keys: auth.keys }), local.db, 'local', auth);
  colyseus = await boot(createGameServer(loadEnv({ NODE_ENV: 'test', LOCAL_SUPABASE: 'true', INVITE_RATE_LIMIT_PER_MINUTE: '1000' }), services));
  const o = await auth.createUser('owner@test.local', 'password-1234', '촌장');
  owner = { token: o.accessToken, userId: o.userId };
  const created = await api('POST', '/villages', owner.token, { name: '저장 마을' });
  villageId = created.body.villageId;
  await api('PUT', '/me/character', owner.token, { name: '촌장', species: 'bear', colorId: 'honey' });
});
afterAll(async () => {
  await colyseus.shutdown();
});

describe('캐릭터 (사용자 데이터)', () => {
  it('캐릭터는 서버가 검사해 저장하고, 입장하면 DB 값으로 보인다 (클라가 보낸 값은 무시)', async () => {
    const m = await newMember('토순');
    expect((await api('PUT', '/me/character', m.token, { name: '<b>', species: 'rabbit', colorId: 'snow' })).status).toBe(400);
    expect((await api('PUT', '/me/character', m.token, { name: '토순', species: 'dragon', colorId: 'snow' })).status).toBe(400);
    expect((await api('PUT', '/me/character', m.token, { name: '토순', species: 'cat', colorId: 'nope' })).status).toBe(400);
    expect((await api('PUT', '/me/character', undefined, { name: '토순', species: 'cat', colorId: 'calico' })).status).toBe(401);
    expect((await api('PUT', '/me/character', m.token, { name: '토순이', species: 'cat', colorId: 'calico' })).status).toBe(200);

    colyseus.sdk.auth.token = m.token;
    const room = (await colyseus.sdk.joinOrCreate(ROOM_NAME, { villageId, appearance: { name: '가짜', species: 'bear', colorId: 'honey' } } as never)) as ClientRoom<any, any>;
    await until(() => room.state?.players?.size > 0);
    const p = room.state.players.get(room.sessionId);
    expect([p.name, p.species, p.colorId]).toEqual(['토순이', 'cat', 'calico']);
    const meRes = await api('GET', '/me', m.token);
    expect(meRes.body.character).toEqual({ name: '토순이', species: 'cat', colorId: 'calico' });
    expect(meRes.body.lastSeenAt).toBeTruthy();
    await room.leave();
    await sleep(100);
  });
});

describe('처음 접속 / 다시 접속', () => {
  it('처음 들어오면 새 진행 데이터 + 선물, 다시 들어오면 같은 데이터 (선물은 한 번만)', async () => {
    const m = await newMember('새싹');
    const first = await join(m.token);
    expect(first.data[0].isNew).toBe(true);
    const p = first.data[0].progress;
    expect(p.currency).toBe(STARTER_KIT.currency);
    expect(p.inventory).toEqual([...STARTER_KIT.items].sort((a, b) => a.itemId.localeCompare(b.itemId)));
    expect(p.collection.map((c) => c.itemId).sort()).toEqual(STARTER_KIT.items.map((i) => i.itemId).sort());
    expect(p.decorations).toEqual([...STARTER_KIT.decorations].sort((a, b) => a.itemId.localeCompare(b.itemId)));
    expect(p.settings).toEqual({ mutedUserIds: [], chatOpen: true });
    expect(first.info[0]).toMatchObject({ name: '저장 마을', ownerId: owner.userId, settings: { membersCanDecorate: true } });
    await leaveAll(first);

    const again = await join(m.token);
    expect(again.data[0].isNew).toBe(false);
    expect(again.data[0].progress).toEqual(p);
    await leaveAll(again);
  });

  it('같은 계정으로 두 창에서 동시에 처음 들어와도 선물은 한 번만', async () => {
    const m = await newMember('쌍둥이');
    const [a, b] = await Promise.allSettled([join(m.token), join(m.token)]);
    await sleep(200);
    const r = await pg.query<{ currency: number }>('select currency from public.player_progress where user_id = $1', [m.userId]);
    expect(r.rows[0].currency).toBe(STARTER_KIT.currency);
    const q = await pg.query<{ quantity: number }>(`select quantity from public.owned_decorations where user_id = $1 and item_id = 'flower_pot'`, [m.userId]);
    expect(q.rows[0].quantity).toBe(2);
    for (const x of [a, b]) if (x.status === 'fulfilled') await leaveAll(x.value);
  });

  it('떠날 때 위치가 DB 에 저장되고, 방이 사라진 뒤(서버 재시작과 같음) 다시 들어오면 그 자리에서 시작', async () => {
    const m = await newMember('산책');
    const j = await join(m.token);
    let seq = 0;
    for (let i = 0; i < 15; i++) {
      j.room.send(MESSAGE.INPUT, { seq: ++seq, dx: 1, dz: 0 });
      await sleep(33);
    }
    await sleep(150);
    const last = { x: me(j).x, z: me(j).z };
    await leaveAll(j);
    // 마지막 사람이 나가면 방이 닫힌다 → 다시 들어오면 새 방이 DB 에서 읽는다 (서버 재시작과 같은 상황)
    const rows = await pg.query<{ x: number; z: number }>('select x, z from public.player_positions where user_id = $1', [m.userId]);
    expect(rows.rows[0].x).toBeCloseTo(last.x, 2);
    const back = await join(m.token);
    expect(me(back).x).toBeCloseTo(last.x, 2);
    expect(me(back).z).toBeCloseTo(last.z, 2);
    const seen = await pg.query<{ last_seen_at: string }>('select last_seen_at from public.profiles where id = $1', [m.userId]);
    expect(seen.rows[0].last_seen_at).toBeTruthy();
    await leaveAll(back);
  });
});

describe('위치 저장 빈도 (PositionSaver)', () => {
  const p = (userId: string, x: number) => ({ userId, x, z: 0, rotY: 0 });

  it('조금 움직인 사람은 저장하지 않고, 많이 움직인 사람만 모아서 한 번에 저장', async () => {
    const calls: PositionRow[][] = [];
    const saver = new PositionSaver(async (rows) => (calls.push(rows), { ok: true }), () => undefined);
    saver.markSaved('a', 0, 0);
    saver.markSaved('b', 0, 0);
    await saver.flush([p('a', 0.1), p('b', 0.2)]);
    expect(calls).toHaveLength(0); // 아무도 충분히 안 움직임 → DB 호출 없음
    await saver.flush([p('a', 3), p('b', 0.2)]);
    expect(calls).toHaveLength(1);
    expect(calls[0].map((r) => r.userId)).toEqual(['a']);
    await saver.flush([p('a', 3), p('b', 0.2)]);
    expect(calls).toHaveLength(1); // 이미 저장한 위치는 다시 저장하지 않음
  });

  it('저장 실패 시 그 사람에게 알리고, 값을 버리지 않고 다음에 다시 시도 → 성공하면 복구 알림', async () => {
    let fail = true;
    const notices: [string, boolean][] = [];
    const saver = new PositionSaver(
      async () => {
        if (fail) throw new Error('DB 연결 끊김');
        return { ok: true };
      },
      (userId, ok) => notices.push([userId, ok]),
    );
    await saver.leave(p('a', 5));
    expect(saver.pendingLeaves).toBe(1);
    expect(notices).toEqual([['a', false]]);
    await saver.flush([]);
    expect(notices).toEqual([['a', false]]); // 같은 실패는 한 번만 알림
    fail = false;
    await saver.flush([]);
    expect(saver.pendingLeaves).toBe(0);
    expect(notices).toEqual([['a', false], ['a', true]]);
  });

  it('DB 는 늦게 도착한 오래된 위치로 새 위치를 덮어쓰지 않는다', async () => {
    const m = await newMember('시간');
    const save = (x: number, at: number) =>
      pg.transaction(async (tx) => {
        await tx.exec('set local role service_role');
        return (await tx.query<{ r: any }>('select public.lf_save_positions($1, $2) as r', [villageId, JSON.stringify([{ userId: m.userId, x, z: 0, rotY: 0, at }])])).rows[0].r;
      });
    const now = Date.now();
    expect((await save(5, now)).saved).toBe(1);
    expect((await save(1, now - 5000)).saved).toBe(0);
    const r = await pg.query<{ x: number }>('select x from public.player_positions where user_id = $1', [m.userId]);
    expect(r.rows[0].x).toBe(5);
  });
});

describe('장식물 (마을 공유 데이터)', () => {
  it('놓으면 DB 에 저장된 뒤 모두에게 보이고 가방에서 줄어든다, 방을 다시 열어도 그대로', async () => {
    const a = await newMember('꾸미기');
    const b = await newMember('구경');
    const ja = await join(a.token);
    const jb = await join(b.token);
    const pos = me(ja);
    ja.room.send(MESSAGE.PLACE_DECORATION, { itemId: 'flower_pot', ...spotNear(ja), rotY: 0.5 });
    await until(() => decorationCount(jb) === 1);
    await until(() => ja.data.length >= 2);
    expect(latest(ja).decorations.find((d) => d.itemId === 'flower_pot')?.quantity).toBe(1);
    const shown = [...jb.room.state.decorations.values()][0] as any;
    expect(shown).toMatchObject({ itemId: 'flower_pot', placedBy: a.userId, placedByName: '꾸미기' });
    await leaveAll(ja, jb);

    const again = await join(b.token);
    expect(decorationCount(again)).toBe(1);
    await leaveAll(again);
    await pg.exec('delete from public.placed_decorations');
  });

  it('없는 장식물·먼 곳·건물 위·모르는 이름은 서버가 거부', async () => {
    const a = await newMember('규칙');
    const j = await join(a.token);
    const pos = me(j);
    const ok = spotNear(j); // 길·사람을 피한 빈 자리 (그래도 가방에 없으면 거부)
    j.room.send(MESSAGE.PLACE_DECORATION, { itemId: 'wood_crate', ...ok, rotY: 0 }); // 가진 적 없음
    j.room.send(MESSAGE.PLACE_DECORATION, { itemId: 'flower_pot', x: pos.x + 9, z: pos.z, rotY: 0 }); // 너무 멂
    j.room.send(MESSAGE.PLACE_DECORATION, { itemId: 'golden_throne', ...ok, rotY: 0 });
    j.room.send(MESSAGE.PLACE_DECORATION, { itemId: 'flower_pot', x: 0, z: 0, rotY: 0 }); // 분수 한가운데 (멀기도 함)
    await until(() => j.rejected.length >= 4);
    expect(j.rejected.map((r) => r.reason).join('|')).toMatch(/가방에 그 장식물이 없어요/);
    expect(j.rejected.map((r) => r.reason).join('|')).toMatch(/가까운 곳/);
    expect(j.rejected.map((r) => r.reason).join('|')).toMatch(/모르는 장식물/);
    expect(decorationCount(j)).toBe(0);
    await leaveAll(j);
  });

  it('주민은 자기 것만 치울 수 있고, 관리자는 모두 치울 수 있다. 치우면 놓은 사람 가방으로 돌아간다', async () => {
    const a = await newMember('놓는이');
    const b = await newMember('남의것');
    const ja = await join(a.token);
    const jb = await join(b.token);
    const jo = await join(owner.token);
    ja.room.send(MESSAGE.PLACE_DECORATION, { itemId: 'pinwheel', ...spotNear(ja), rotY: 0 });
    await until(() => decorationCount(jb) === 1);
    const [id, deco] = [...jb.room.state.decorations.entries()][0] as [string, { x: number; z: number }];
    expect(latest(ja).decorations.find((d) => d.itemId === 'pinwheel')).toBeUndefined();

    // 다른 주민: 바로 옆에 있어도 권한이 없어 거부
    await VillageRoomTestHook.teleport(jb, deco.x + 0.8, deco.z);
    jb.room.send(MESSAGE.REMOVE_DECORATION, { id });
    await until(() => jb.rejected.length > 0);
    expect(jb.rejected[0].reason).toMatch(/내가 놓은 장식물만/);
    expect(decorationCount(ja)).toBe(1);

    // 관리자가 옆으로 가서 치움 → 놓은 사람(a) 가방으로 돌아감
    await VillageRoomTestHook.teleport(jo, deco.x - 0.8, deco.z);
    const before = ja.data.length;
    jo.room.send(MESSAGE.REMOVE_DECORATION, { id });
    await until(() => decorationCount(ja) === 0);
    await until(() => ja.data.length > before);
    expect(latest(ja).decorations.find((d) => d.itemId === 'pinwheel')?.quantity).toBe(1);
    await leaveAll(ja, jb, jo);
  });

  it('관리자가 "주민도 꾸미기"를 끄면 주민은 못 놓고 관리자는 놓을 수 있다. 주민은 마을 설정을 못 바꾼다', async () => {
    const m = await newMember('설정');
    const jm = await join(m.token);
    const jo = await join(owner.token);
    expect((await api('PATCH', `/villages/${villageId}`, m.token, { name: '해킹', settings: { welcomeMessage: '', membersCanDecorate: true } })).status).toBe(403);
    const r = await api('PATCH', `/villages/${villageId}`, owner.token, { name: '저장 마을', settings: { welcomeMessage: '어서 와요!', membersCanDecorate: false } });
    expect(r.status).toBe(200);
    // 지금 접속한 사람들에게도 바로 전달
    await until(() => jm.info.some((i) => i.settings.welcomeMessage === '어서 와요!'));

    const pm = me(jm);
    jm.room.send(MESSAGE.PLACE_DECORATION, { itemId: 'flower_pot', ...spotNear(jm), rotY: 0 });
    await until(() => jm.rejected.length > 0);
    expect(jm.rejected[0].reason).toMatch(/관리자만/);
    const po = me(jo);
    jo.room.send(MESSAGE.PLACE_DECORATION, { itemId: 'flower_pot', ...spotNear(jo), rotY: 0 });
    await until(() => decorationCount(jm) === 1);

    expect((await api('PATCH', `/villages/${villageId}`, owner.token, { name: '저장 마을', settings: { welcomeMessage: 'x'.repeat(61), membersCanDecorate: true } })).status).toBe(400);
    await api('PATCH', `/villages/${villageId}`, owner.token, { name: '저장 마을', settings: { welcomeMessage: '', membersCanDecorate: true } });
    await leaveAll(jm, jo);
    await pg.exec('delete from public.placed_decorations');
  });

  it('DB 저장이 실패하면 장식물은 놓이지 않고 저장 실패 알림이 온다', async () => {
    const m = await newMember('실패');
    const j = await join(m.token);
    const spy = vi.spyOn(VillageRoom.playerRepo!, 'placeDecoration').mockRejectedValueOnce(new Error('DB 연결 끊김'));
    const pos = me(j);
    j.room.send(MESSAGE.PLACE_DECORATION, { itemId: 'flower_pot', ...spotNear(j), rotY: 0 });
    await until(() => j.saves.length > 0);
    spy.mockRestore();
    expect(j.saves[0]).toMatchObject({ ok: false, what: 'decoration' });
    expect(decorationCount(j)).toBe(0);
    const q = await pg.query<{ quantity: number }>(`select quantity from public.owned_decorations where user_id = $1 and item_id = 'flower_pot'`, [m.userId]);
    expect(q.rows[0].quantity).toBe(2); // 가방도 그대로
    await leaveAll(j);
  });
});

describe('개인 설정', () => {
  it('저장 번호가 최신일 때만 저장, 다른 창에서 먼저 바꿨으면 409 + 최신 값. 게임 중인 창에도 전달', async () => {
    const m = await newMember('설정이');
    const j = await join(m.token);
    const v = latest(j).settingsVersion;
    const ok = await api('PUT', '/me/settings', m.token, { settings: { mutedUserIds: [owner.userId], chatOpen: false }, version: v });
    expect(ok.status).toBe(200);
    expect(ok.body.settingsVersion).toBe(v + 1);
    await until(() => latest(j).settingsVersion === v + 1);
    expect(latest(j).settings).toEqual({ mutedUserIds: [owner.userId], chatOpen: false, soundOn: true });

    const stale = await api('PUT', '/me/settings', m.token, { settings: { mutedUserIds: [], chatOpen: true }, version: v });
    expect(stale.status).toBe(409);
    expect(stale.body.settings).toEqual({ mutedUserIds: [owner.userId], chatOpen: false, soundOn: true });
    expect(stale.body.settingsVersion).toBe(v + 1);

    expect((await api('PUT', '/me/settings', m.token, { settings: { mutedUserIds: ['not-a-uuid'], chatOpen: true }, version: v + 1 })).status).toBe(400);
    expect((await api('PUT', '/me/settings', m.token, { settings: { chatOpen: 'yes' }, version: v + 1 })).status).toBe(400);
    await leaveAll(j);
  });
});

describe('Supabase RLS — 플레이 데이터', () => {
  it('내 개인 데이터만 읽을 수 있고, 재화·가방·장식물은 직접 바꿀 수 없다', async () => {
    const a = await newMember('보안A');
    const b = await newMember('보안B');
    await leaveAll(await join(a.token), await join(b.token));

    const mine = await asUser<{ user_id: string }>(a.userId, 'select user_id from public.player_progress');
    expect(mine.map((r) => r.user_id)).toEqual([a.userId]);
    expect(await asUser(a.userId, `select * from public.inventory_items where user_id = '${b.userId}'`)).toEqual([]);
    expect(await asUser(a.userId, `select * from public.owned_decorations where user_id = '${b.userId}'`)).toEqual([]);
    expect(await asUser(a.userId, `select * from public.player_positions where user_id = '${b.userId}'`)).toEqual([]);

    await expect(asUser(a.userId, `update public.player_progress set currency = 999999 where user_id = '${a.userId}'`)).rejects.toThrow(/permission denied/);
    await expect(asUser(a.userId, `insert into public.inventory_items values ('${a.userId}', 'clover', 99)`)).rejects.toThrow(/permission denied/);
    await expect(asUser(a.userId, `insert into public.owned_decorations values ('${a.userId}', 'wood_crate', 9)`)).rejects.toThrow(/permission denied/);
    await expect(asUser(a.userId, `update public.player_progress set settings = '{}' where user_id = '${a.userId}'`)).rejects.toThrow(/permission denied/);
    await expect(asUser(a.userId, `update public.profiles set species = 'cat' where id = '${a.userId}'`)).rejects.toThrow(/permission denied/);
    await expect(asUser(a.userId, `select public.lf_place_decoration('${a.userId}', '${villageId}', 'flower_pot', 1, 1, 0, 60)`)).rejects.toThrow(/permission denied/);
    await expect(asUser(a.userId, `select public.lf_save_positions('${villageId}', '[]')`)).rejects.toThrow(/permission denied/);
  });

  it('마을 공유 데이터(놓인 장식물)는 같은 마을 구성원만 읽고, 아무도 직접 쓰지 못한다', async () => {
    const m = await newMember('공유');
    const j = await join(m.token);
    const pos = me(j);
    j.room.send(MESSAGE.PLACE_DECORATION, { itemId: 'mushroom_lamp', ...spotNear(j), rotY: 0 });
    await until(() => decorationCount(j) === 1);
    await leaveAll(j);

    const outsider = await auth.createUser('outsider-rls@test.local', 'password-1234');
    expect(await asUser(outsider.userId, 'select * from public.placed_decorations')).toEqual([]);
    expect((await asUser(m.userId, 'select * from public.placed_decorations')).length).toBe(1);
    await expect(asUser(owner.userId, `delete from public.placed_decorations`)).rejects.toThrow(/permission denied/);
    await expect(
      asUser(m.userId, `insert into public.placed_decorations (village_id, placed_by, item_id, x, z) values ('${villageId}', '${m.userId}', 'flower_pot', 1, 1)`),
    ).rejects.toThrow(/permission denied/);
    await expect(asUser(owner.userId, `update public.villages set settings = '{}' where id = '${villageId}'`)).rejects.toThrow(/permission denied/);
    await pg.exec('delete from public.placed_decorations');
  });
});

/** 테스트에서 캐릭터를 원하는 자리로 옮기기 (서버 방 인스턴스의 상태를 직접 바꿈) */
const VillageRoomTestHook = {
  async teleport(j: Joined, x: number, z: number) {
    const room = colyseus.getRoomById(j.room.roomId) as unknown as VillageRoom;
    const p = room.state.players.get(j.room.sessionId)!;
    p.x = x;
    p.z = z;
    await until(() => Math.abs(me(j).x - x) < 0.01);
  },
};
