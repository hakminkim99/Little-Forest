/**
 * 6단계 핵심 시험: 초대받은 사람만 들어온다.
 * 실제 마이그레이션 SQL(PGlite) + 실제 REST API + 실제 Colyseus 방 + 실제 JWT 서명 검증을 함께 띄운다.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { boot, type ColyseusTestServer } from '@colyseus/testing';
import type { Room as ClientRoom } from '@colyseus/sdk';
import type { PGlite } from '@electric-sql/pglite';
import { CLOSE_CODES, ROOM_NAME } from '@little-forest/shared';
import express from 'express';
import { createGameServer } from '../app';
import { createApiRouter } from './api';
import { hashInviteToken } from '../auth/inviteToken';
import { InvalidTokenError, createTokenVerifier } from '../auth/tokenVerifier';
import { loadEnv } from '../config/env';
import { openLocalDatabase } from '../db/pgliteDb';
import { villageRepo } from '../db/villageRepo';
import { createLocalAuth, type LocalAuth } from '../dev/localAuth';
import { withDb } from '../services';

const PORT = 2568; // @colyseus/testing 이 Server 객체를 띄우는 고정 포트
const BASE = `http://localhost:${PORT}`;
let colyseus: ColyseusTestServer;
let pg: PGlite;
let auth: LocalAuth;
let villageId = '';
let ownerToken = '';
let memberToken = '';
let memberId = '';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function api(method: string, path: string, token?: string, body?: unknown) {
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, any>;
  return { status: res.status, body: json };
}

let userCount = 0;
async function newUser(name = '친구') {
  return auth.createUser(`user${++userCount}@test.local`, 'password-1234', name);
}

async function makeInvite(opts: { maxUses?: number; expiresInHours?: number; label?: string } = {}) {
  const r = await api('POST', `/villages/${villageId}/invites`, ownerToken, {
    label: opts.label ?? '',
    expiresInHours: opts.expiresInHours ?? 24,
    maxUses: opts.maxUses ?? 1,
  });
  expect(r.status).toBe(201);
  const token = String(r.body.url).split('/invite/')[1];
  return { ...r.body, token } as { inviteId: string; url: string; token: string };
}

async function joinRoom(token: string) {
  // 화면처럼 캐릭터를 먼저 저장하고 들어간다 (저장 자체는 누구나 자기 것만 가능 — 입장 권한과는 별개)
  await api('PUT', '/me/character', token, { species: 'cat', colorId: 'calico', name: '시험' });
  colyseus.sdk.auth.token = token;
  return (await colyseus.sdk.joinOrCreate(ROOM_NAME, { villageId })) as ClientRoom<any, any>;
}

beforeAll(async () => {
  const local = await openLocalDatabase();
  pg = local.pg;
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  const services = withDb(createTokenVerifier({ issuer: auth.issuer, keys: auth.keys }), local.db, 'local', auth);
  const env = loadEnv({
    NODE_ENV: 'test',
    LOCAL_SUPABASE: 'true',
    PUBLIC_CLIENT_URL: 'https://forest.example',
    INVITE_RATE_LIMIT_PER_MINUTE: '1000', // 요청 제한 자체는 아래 별도 테스트에서 확인
  });
  colyseus = await boot(createGameServer(env, services));

  const owner = await newUser('촌장');
  ownerToken = owner.accessToken;
  // 최초 사용자 → 마을을 만들 수 있고 소유자(관리자)가 된다
  const me = await api('GET', '/me', ownerToken);
  expect(me.body.canCreateVillage).toBe(true);
  const created = await api('POST', '/villages', ownerToken, { name: '작은 숲' });
  expect(created.status).toBe(201);
  villageId = created.body.villageId;

  const member = await newUser('주민');
  memberToken = member.accessToken;
  memberId = member.userId;
  const inv = await makeInvite();
  expect((await api('POST', '/invites/redeem', memberToken, { token: inv.token })).status).toBe(200);
});

afterAll(async () => {
  await colyseus.shutdown();
});

describe('마을 소유자(관리자)', () => {
  it('최초 마을을 만든 사람이 관리자, 그 뒤 다른 사람은 마을을 만들 수 없다', async () => {
    const me = await api('GET', '/me', ownerToken);
    expect(me.body.villages).toEqual([{ id: villageId, name: '작은 숲', role: 'owner' }]);
    const stranger = await newUser();
    expect((await api('GET', '/me', stranger.accessToken)).body.canCreateVillage).toBe(false);
    const r = await api('POST', '/villages', stranger.accessToken, { name: '내 마을' });
    expect(r.status).toBe(403);
  });

  it('초대 링크: 긴 무작위 토큰, 정해진 주소 형식, DB 에는 해시만', async () => {
    const inv = await makeInvite({ label: '단짝' });
    expect(inv.url).toMatch(/^https:\/\/forest\.example\/invite\/[A-Za-z0-9_-]{43}$/);
    const rows = (await pg.query<{ token_hash: string }>('select token_hash from public.invites')).rows.map((r) => r.token_hash);
    expect(rows).toContain(hashInviteToken(inv.token));
    expect(rows.some((h) => h.includes(inv.token))).toBe(false);
    // 목록에는 상태·남은 횟수·기간이 나오고, 토큰이나 해시는 나오지 않는다
    const list = await api('GET', `/villages/${villageId}/invites`, ownerToken);
    const row = list.body.invites.find((i: any) => i.id === inv.inviteId);
    expect(row).toMatchObject({ label: '단짝', status: 'active', maxUses: 1, useCount: 0 });
    expect(JSON.stringify(list.body)).not.toMatch(/token|hash/i);
  });

  it('유효 기간·횟수 범위를 벗어나면 서버가 거부', async () => {
    const bad = [
      { label: '', expiresInHours: 0, maxUses: 1 },
      { label: '', expiresInHours: 24 * 31, maxUses: 1 },
      { label: '', expiresInHours: 1, maxUses: 0 },
      { label: '', expiresInHours: 1, maxUses: 101 },
    ];
    for (const b of bad) expect((await api('POST', `/villages/${villageId}/invites`, ownerToken, b)).status).toBe(400);
  });
});

describe('초대 링크로 가입·입장', () => {
  it('초대받은 사용자: 링크 확인 → 로그인 → 서버 검증 → 구성원 등록 → 마을 입장', async () => {
    const inv = await makeInvite({ maxUses: 3 });
    const peek = await api('POST', '/invites/peek', undefined, { token: inv.token });
    expect(peek.body).toMatchObject({ villageName: '작은 숲', status: 'active', remainingUses: 3 });

    const friend = await newUser('새친구');
    // 초대 전에는 방에 못 들어온다
    await expect(joinRoom(friend.accessToken)).rejects.toThrow(/초대받지 않았어요/);
    // 로그인 없이 redeem 불가
    expect((await api('POST', '/invites/redeem', undefined, { token: inv.token })).status).toBe(401);
    const r = await api('POST', '/invites/redeem', friend.accessToken, { token: inv.token });
    expect(r).toMatchObject({ status: 200, body: { villageId, villageName: '작은 숲', alreadyMember: false } });
    const room = await joinRoom(friend.accessToken);
    expect(room.roomId).toBeTruthy();
    await room.leave();

    // 같은 사람이 링크를 다시 열어도 횟수를 쓰지 않는다
    expect((await api('POST', '/invites/redeem', friend.accessToken, { token: inv.token })).body.alreadyMember).toBe(true);
    expect((await api('POST', '/invites/peek', undefined, { token: inv.token })).body.remainingUses).toBe(2);
  });

  it('초대받지 않은 사용자: 가짜·변조 토큰으로는 가입할 수 없고 방에도 못 들어온다', async () => {
    const outsider = await newUser();
    const fake = 'A'.repeat(43);
    expect((await api('POST', '/invites/redeem', outsider.accessToken, { token: fake })).status).toBe(404);
    expect((await api('POST', '/invites/redeem', outsider.accessToken, { token: 'short' })).status).toBe(404);
    expect((await api('POST', '/invites/peek', undefined, { token: fake })).status).toBe(404);
    await expect(joinRoom(outsider.accessToken)).rejects.toThrow(/초대받지 않았어요/);
  });

  it('만료된 링크는 거부', async () => {
    const inv = await makeInvite();
    await pg.query(`update public.invites set expires_at = now() - interval '1 minute' where id = $1`, [inv.inviteId]);
    const u = await newUser();
    const r = await api('POST', '/invites/redeem', u.accessToken, { token: inv.token });
    expect(r).toMatchObject({ status: 410, body: { code: 'expired' } });
    expect((await api('POST', '/invites/peek', undefined, { token: inv.token })).body.status).toBe('expired');
    await expect(joinRoom(u.accessToken)).rejects.toThrow(/초대받지 않았어요/);
  });

  it('취소한 링크는 거부', async () => {
    const inv = await makeInvite({ maxUses: 5 });
    expect((await api('DELETE', `/villages/${villageId}/invites/${inv.inviteId}`, ownerToken)).status).toBe(200);
    const u = await newUser();
    expect(await api('POST', '/invites/redeem', u.accessToken, { token: inv.token })).toMatchObject({
      status: 410,
      body: { code: 'revoked' },
    });
    const list = await api('GET', `/villages/${villageId}/invites`, ownerToken);
    expect(list.body.invites.find((i: any) => i.id === inv.inviteId).status).toBe('revoked');
  });

  it('사용 횟수를 넘으면 거부 (1회용 링크) — 동시에 눌러도 횟수를 넘지 않는다', async () => {
    const once = await makeInvite({ maxUses: 1 });
    const a = await newUser();
    const b = await newUser();
    expect((await api('POST', '/invites/redeem', a.accessToken, { token: once.token })).status).toBe(200);
    expect(await api('POST', '/invites/redeem', b.accessToken, { token: once.token })).toMatchObject({
      status: 410,
      body: { code: 'used_up' },
    });

    const twice = await makeInvite({ maxUses: 2 });
    const users = await Promise.all([1, 2, 3, 4, 5].map(() => newUser()));
    const results = await Promise.all(users.map((u) => api('POST', '/invites/redeem', u.accessToken, { token: twice.token })));
    expect(results.filter((r) => r.status === 200)).toHaveLength(2);
    expect(results.filter((r) => r.body.code === 'used_up')).toHaveLength(3);
    const row = (await pg.query<{ use_count: number }>('select use_count from public.invites where id = $1', [twice.inviteId])).rows[0];
    expect(row.use_count).toBe(2);
  });
});

describe('일반 사용자·로그인 안 한 사용자는 관리 기능을 쓸 수 없다', () => {
  it('일반 구성원: 초대 만들기·목록·취소·구성원 관리 모두 403', async () => {
    const inv = await makeInvite();
    const calls = [
      api('POST', `/villages/${villageId}/invites`, memberToken, { label: '', expiresInHours: 1, maxUses: 1 }),
      api('GET', `/villages/${villageId}/invites`, memberToken),
      api('DELETE', `/villages/${villageId}/invites/${inv.inviteId}`, memberToken),
      api('GET', `/villages/${villageId}/members`, memberToken),
      api('DELETE', `/villages/${villageId}/members/${memberId}`, memberToken),
    ];
    for (const r of await Promise.all(calls)) expect(r).toMatchObject({ status: 403, body: { code: 'forbidden' } });
    // 링크는 그대로 살아 있다
    expect((await api('POST', '/invites/peek', undefined, { token: inv.token })).body.status).toBe('active');
  });

  it('로그인 안 함·위조 토큰: 401', async () => {
    const forgedAuth = await createLocalAuth({ pg: (await openLocalDatabase()).pg, publicUrl: 'http://test.local' });
    const forged = await forgedAuth.signAccessToken(memberId, 'x@test.local');
    for (const token of [undefined, 'garbage', forged]) {
      expect((await api('GET', `/villages/${villageId}/invites`, token)).status).toBe(401);
      expect((await api('GET', '/me', token)).status).toBe(401);
    }
  });

  it('관리자는 다른 사람을 관리자로 만들 수 없고(그런 API 자체가 없음), 자기 자신을 내보낼 수도 없다', async () => {
    const me = await api('GET', '/me', ownerToken);
    expect((await api('DELETE', `/villages/${villageId}/members/${me.body.userId}`, ownerToken)).status).toBe(400);
    expect((await api('POST', `/villages/${villageId}/members/${memberId}/role`, ownerToken, { role: 'owner' })).status).toBe(404);
  });
});

describe('구성원 접근 권한 해제', () => {
  it('목록 확인 → 해제하면 접속 중이던 방에서 바로 나가지고 다시 못 들어온다', async () => {
    const u = await newUser('떠날친구');
    const inv = await makeInvite();
    expect((await api('POST', '/invites/redeem', u.accessToken, { token: inv.token })).status).toBe(200);
    const list = await api('GET', `/villages/${villageId}/members`, ownerToken);
    const target = list.body.members.find((m: any) => m.displayName === '떠날친구');
    expect(target).toMatchObject({ role: 'member' });
    expect(list.body.members[0].role).toBe('owner');

    const room = await joinRoom(u.accessToken);
    let leftCode = 0;
    room.onLeave((code) => (leftCode = code));
    expect((await api('DELETE', `/villages/${villageId}/members/${target.userId}`, ownerToken)).status).toBe(200);
    for (let i = 0; i < 50 && !leftCode; i++) await sleep(20);
    expect(leftCode).toBe(CLOSE_CODES.ACCESS_REVOKED);
    await expect(joinRoom(u.accessToken)).rejects.toThrow(/초대받지 않았어요/);
  });
});

describe('CORS', () => {
  it('허용한 주소만 브라우저 요청 허용, Supabase 헤더 허용', async () => {
    const pre = (origin: string) =>
      fetch(`${BASE}/auth/v1/signup`, {
        method: 'OPTIONS',
        headers: { origin, 'access-control-request-method': 'POST', 'access-control-request-headers': 'x-supabase-api-version' },
      });
    const ok = await pre('http://localhost:5173');
    expect(ok.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
    expect(ok.headers.get('access-control-allow-headers')).toMatch(/x-supabase-api-version/);
    const evil = await pre('https://evil.example');
    expect(evil.headers.get('access-control-allow-origin')).toBeNull();
    const api = await fetch(`${BASE}/api/health`, { headers: { origin: 'https://evil.example' } });
    expect(api.headers.get('access-control-allow-origin')).toBeNull();
    expect(evil.headers.get('access-control-allow-credentials')).toBeNull();
  });

  it('Colyseus matchmake(credentials:include) 는 허용 주소에만 Allow-Credentials', async () => {
    const pre = (origin: string) =>
      fetch(`${BASE}/matchmake/joinOrCreate/village`, {
        method: 'OPTIONS',
        headers: { origin, 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization,content-type' },
      });
    const ok = await pre('http://localhost:5173');
    expect(ok.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
    expect(ok.headers.get('access-control-allow-credentials')).toBe('true');
    const evil = await pre('https://evil.example');
    expect(evil.headers.get('access-control-allow-origin')).toBeNull();
    expect(evil.headers.get('access-control-allow-credentials')).toBeNull();
  });
});

describe('초대 토큰 무차별 대입 방지', () => {
  it('IP 당 1분에 정해진 횟수를 넘으면 429', async () => {
    const app = express();
    app.use('/api', createApiRouter({
      verifyToken: async () => { throw new InvalidTokenError('x'); },
      repo: villageRepo({ rpc: async () => ({ ok: false, code: 'not_found' }) as never }),
      publicClientUrl: 'http://x',
      villageCreatorEmails: [],
      inviteRateLimitPerMinute: 3,
    }));
    const server = app.listen(0);
    const port = (server.address() as { port: number }).port;
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) {
      const r = await fetch(`http://localhost:${port}/api/invites/peek`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token: 'B'.repeat(43) }),
      });
      statuses.push(r.status);
    }
    server.close();
    expect(statuses).toEqual([404, 404, 404, 429, 429]);
  });
});

describe('Supabase RLS — 브라우저가 공개 키로 DB 를 직접 불러도', () => {
  /** 실제 Supabase 처럼 authenticated 역할 + JWT 의 sub 로 쿼리 */
  async function asUser<T>(userId: string | null, sql: string) {
    return pg.transaction(async (tx) => {
      await tx.exec(userId ? 'set local role authenticated' : 'set local role anon');
      await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(userId ? { sub: userId, role: 'authenticated' } : {})]);
      return (await tx.query<T>(sql)).rows;
    });
  }

  it('초대 테이블은 아무도 읽을 수 없다 (관리자 포함)', async () => {
    const ownerId = (await api('GET', '/me', ownerToken)).body.userId;
    await expect(asUser(ownerId, 'select * from public.invites')).rejects.toThrow(/permission denied/);
    await expect(asUser(null, 'select * from public.invites')).rejects.toThrow(/permission denied/);
    await expect(asUser(memberId, 'select * from public.invite_redemptions')).rejects.toThrow(/permission denied/);
  });

  it('스스로 구성원 추가·관리자 승격·다른 마을 보기 불가', async () => {
    const outsider = await newUser();
    await expect(
      asUser(outsider.userId, `insert into public.village_members (village_id, user_id, role) values ('${villageId}', '${outsider.userId}', 'owner')`),
    ).rejects.toThrow(/permission denied/);
    await expect(asUser(memberId, `update public.village_members set role = 'owner' where user_id = '${memberId}'`)).rejects.toThrow(
      /permission denied/,
    );
    expect(await asUser(outsider.userId, 'select * from public.villages')).toEqual([]);
    expect(await asUser(outsider.userId, 'select * from public.village_members')).toEqual([]);
    expect(await asUser(null, 'select * from public.profiles').catch(() => [])).toEqual([]);
    // 구성원은 자기 마을만 보인다
    const seen = await asUser<{ id: string }>(memberId, 'select id from public.villages');
    expect(seen.map((v) => v.id)).toEqual([villageId]);
  });

  it('게임 서버 전용 함수는 브라우저 역할로 실행할 수 없다', async () => {
    const outsider = await newUser();
    const inv = await makeInvite();
    await expect(
      asUser(outsider.userId, `select public.lf_redeem_invite('${outsider.userId}', '${hashInviteToken(inv.token)}')`),
    ).rejects.toThrow(/permission denied/);
    await expect(asUser(outsider.userId, `select public.lf_create_village('${outsider.userId}', 'x', true)`)).rejects.toThrow(
      /permission denied/,
    );
  });

  it('프로필: 내 이름만 바꿀 수 있고 다른 사람 것은 못 바꾼다', async () => {
    const rows = await asUser<{ display_name: string }>(memberId, `update public.profiles set display_name = '새이름' where id = '${memberId}' returning display_name`);
    expect(rows).toEqual([{ display_name: '새이름' }]);
    const ownerId = (await api('GET', '/me', ownerToken)).body.userId;
    const other = await asUser(memberId, `update public.profiles set display_name = '해킹' where id = '${ownerId}' returning id`);
    expect(other).toEqual([]);
  });

  it('비공개 데이터 전수 점검: 모든 public 테이블을 익명·외부인은 읽거나 쓸 수 없다', async () => {
    const tables = (
      await pg.query<{ tablename: string }>(
        `select tablename from pg_tables where schemaname = 'public' and tablename not like '\_lf\_%' order by 1`,
      )
    ).rows.map((r) => r.tablename);
    expect(tables.length).toBeGreaterThan(5);
    const outsider = await newUser('외부인');
    const leaks: string[] = [];
    for (const t of tables) {
      for (const who of [null, outsider.userId]) {
        const all = await asUser<Record<string, unknown>>(who, `select * from public.${t}`).catch(() => []);
        // 자기 자신의 행(예: 내 프로필)은 보여도 된다 — 남의 것만 문제
        const rows = all.filter((row) => !Object.values(row).includes(who));
        if (rows.length > 0) leaks.push(`${who ? 'outsider' : 'anon'} read ${t} (${rows.length})`);
        // 쓰기: 기본값만으로 넣어 보기 — 권한 거부든 제약 위반이든 실패해야 한다
        const wrote = await asUser(who, `insert into public.${t} default values returning 1`).then(
          () => true,
          () => false,
        );
        if (wrote) leaks.push(`${who ? 'outsider' : 'anon'} inserted into ${t}`);
        const deleted = await asUser(who, `delete from public.${t} returning 1`).catch(() => []);
        if (deleted.length > 0) leaks.push(`${who ? 'outsider' : 'anon'} deleted from ${t}`);
      }
    }
    expect(leaks).toEqual([]);
  });
});

describe('/api/health 버전 정보 (업데이트 9)', () => {
  it('ok·auth 와 함께 version·commit 이 나온다 (테스트에서는 commit = "local")', async () => {
    const body = (await (await fetch(`${BASE}/api/health`)).json()) as Record<string, unknown>;
    expect(body.ok).toBe(true);
    expect(typeof body.version).toBe('string');
    expect(body.commit).toBe(process.env.RENDER_GIT_COMMIT ? String(process.env.RENDER_GIT_COMMIT).slice(0, 7) : 'local');
    expect(JSON.stringify(body)).not.toMatch(/sb_secret|service_role/);
  });
});
