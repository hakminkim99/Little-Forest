/**
 * 개인 집 DB (개인 집 시스템 2단계) — 로컬 PGlite 에서 실제 마이그레이션 SQL 을 그대로 실행해 확인한다.
 * (실제 운영 Supabase 가 아니다. 운영 DB 의 RLS·권한 상태는 이 테스트로 확인되지 않는다)
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import {
  DEFAULT_HOME_TEMPLATE_ID,
  FURNITURE_SPECS,
  HOME_FURNITURE_KINDS,
  HOME_MAX_FURNITURE,
  checkHomeLayout,
  furnitureFor,
  getHomeTemplate,
  type FurnitureKind,
} from '@little-forest/shared';
import { openLocalDatabase } from './pgliteDb';
import { createLocalAuth, type LocalAuth } from '../dev/localAuth';
import { homeRepo, type HomeRepo } from './homeRepo';
import type { Db } from './db';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
let pg: PGlite;
let db: Db;
let auth: LocalAuth;
let homes: HomeRepo;
let n = 0;
const template = getHomeTemplate(DEFAULT_HOME_TEMPLATE_ID)!;

async function newUser(): Promise<string> {
  return (await auth.createUser(`home${++n}@test.local`, 'password-1234', `집${n}`)).userId;
}

/** 게임 서버처럼 service_role 로 SQL 실행 */
async function asService<T = any>(sql: string, params: unknown[] = []) {
  return pg.transaction(async (tx) => {
    await tx.exec('set local role service_role');
    return (await tx.query<T>(sql, params)).rows;
  });
}

/** 브라우저처럼 anon / authenticated 역할로 SQL 실행 */
async function asBrowser<T = any>(role: 'anon' | 'authenticated', userId: string | null, sql: string, params: unknown[] = []) {
  return pg.transaction(async (tx) => {
    await tx.exec(`set local role ${role}`);
    if (userId) await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: userId, role })]);
    return (await tx.query<T>(sql, params)).rows;
  });
}

const homeCount = async (userId: string) => Number((await pg.query<{ c: number }>('select count(*)::int as c from public.personal_homes where owner_id = $1', [userId])).rows[0].c);
const furnitureCount = async (homeId: string) => Number((await pg.query<{ c: number }>('select count(*)::int as c from public.home_furniture where home_id = $1', [homeId])).rows[0].c);

beforeAll(async () => {
  const local = await openLocalDatabase();
  pg = local.pg;
  db = local.db;
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  homes = homeRepo(db);
});

describe('개인 집 만들기', () => {
  it('새 사용자: 개인 집이 UUID 로 만들어지고, 다시 부르면 같은 집 (created=false)', async () => {
    const a = await newUser();
    const first = await homes.getOrCreateHome(a);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.created).toBe(true);
    expect(first.home.homeId).toMatch(UUID);
    expect(first.home).toMatchObject({ template: 'cozy-basic', templateVersion: template.version, name: null, revision: 0 });
    const again = await homes.getOrCreateHome(a);
    expect(again).toMatchObject({ ok: true, created: false, home: { homeId: first.home.homeId } });
    expect(await homeCount(a)).toBe(1);
  });

  it('두 사용자의 집은 서로 다른 UUID', async () => {
    const a = await homes.getOrCreateHome(await newUser());
    const b = await homes.getOrCreateHome(await newUser());
    expect(a.ok && b.ok && a.home.homeId !== b.home.homeId).toBe(true);
  });

  it('동시에 여러 번 요청해도 집은 하나, 기본 가구도 한 번만', async () => {
    const a = await newUser();
    const results = await Promise.all(Array.from({ length: 6 }, () => homes.getOrCreateHome(a)));
    expect(results.every((r) => r.ok)).toBe(true);
    const ids = new Set(results.map((r) => (r.ok ? r.home.homeId : '')));
    expect(ids.size).toBe(1);
    expect(results.filter((r) => r.ok && r.created)).toHaveLength(1);
    expect(await homeCount(a)).toBe(1);
    expect(await furnitureCount([...ids][0])).toBe(template.furniture.length);
  });

  it('프로필이 없는(인증되지 않은) 사용자에게는 만들지 않는다', async () => {
    const ghost = '00000000-0000-4000-8000-00000000abcd';
    expect(await homes.getOrCreateHome(ghost)).toEqual({ ok: false, code: 'no_profile' });
    expect(await homeCount(ghost)).toBe(0);
  });

  it('사용자가 지워지면 집·가구·보유 가구도 함께 지워진다', async () => {
    const a = await newUser();
    const r = await homes.getOrCreateHome(a);
    if (!r.ok) throw new Error('생성 실패');
    await asService(`insert into public.owned_furniture (user_id, kind, quantity) values ($1, 'chair', 2)`, [a]);
    await pg.query('delete from auth.users where id = $1', [a]);
    expect(await homeCount(a)).toBe(0);
    expect(await furnitureCount(r.home.homeId)).toBe(0);
    expect((await pg.query('select 1 from public.owned_furniture where user_id = $1', [a])).rows).toHaveLength(0);
  });
});

describe('실제 Supabase 의 숫자 형식', () => {
  it('real 값을 유효숫자 6자리로 돌려줘도(−π/2 → −1.5708) 기본 가구 17개가 모두 오고 회전은 템플릿과 같다', async () => {
    // 실제 Supabase(PostgREST)는 real(float4) 을 6자리로 돌려준다. 로컬 PGlite 는 그렇지 않아 같은 모양으로 바꿔 흉내 낸다
    const six = (v: unknown) => (typeof v === 'number' ? Number(v.toPrecision(6)) : v);
    const round = (home: any) =>
      home && Array.isArray(home.furniture)
        ? { ...home, furniture: home.furniture.map((f: any) => ({ ...f, x: six(f.x), z: six(f.z), rotY: six(f.rotY) })) }
        : home;
    const supabaseLike: Db = {
      rpc: async <T,>(fn: string, args: Record<string, unknown>) => {
        const r: any = await db.rpc(fn, args);
        return (r && r.home ? { ...r, home: round(r.home) } : r) as T;
      },
    };
    const userId = await newUser();
    const r = await homeRepo(supabaseLike).getOrCreateHome(userId);
    if (!r.ok) throw new Error('생성 실패');
    expect(r.home.furniture.map((f) => f.kind)).toEqual(template.furniture.map((f) => f.kind));
    expect(r.home.furniture.map((f) => f.rotY)).toEqual(template.furniture.map((f) => f.rotY));
    expect(checkHomeLayout(r.home.furniture).ok).toBe(true);
    // 편집 결과(같은 반올림)에서도 빠지지 않는다
    const moved = await homeRepo(supabaseLike).moveFurniture(userId, 0, r.home.furniture[0].id, r.home.furniture[0].x, r.home.furniture[0].z, 0);
    if (!moved.ok) throw new Error(`편집 실패: ${moved.code}`);
    expect(moved.home.furniture).toHaveLength(template.furniture.length);
  });
});

describe('기본 템플릿 복사', () => {
  it('처음 만든 집에 cozy-basic 이 그대로 복사된다 (순서·종류·좌표·회전, 크기는 저장하지 않음)', async () => {
    const r = await homes.getOrCreateHome(await newUser());
    if (!r.ok) throw new Error('생성 실패');
    expect(r.home.furniture).toHaveLength(template.furniture.length);
    r.home.furniture.forEach((f, i) => {
      const t = template.furniture[i];
      expect(f.id).toMatch(UUID);
      expect(f.kind).toBe(t.kind);
      expect(f.x).toBeCloseTo(t.x, 5);
      expect(f.z).toBeCloseTo(t.z, 5);
      expect(f.rotY).toBeCloseTo(t.rotY, 5);
      expect(f.variant).toBeNull();
    });
    const cols = (await pg.query<{ column_name: string }>(
      `select column_name from information_schema.columns where table_schema = 'public' and table_name = 'home_furniture'`,
    )).rows.map((c) => c.column_name);
    expect(cols.sort()).toEqual(['created_at', 'home_id', 'id', 'kind', 'rot_y', 'sort_order', 'variant', 'x', 'z']);
  });

  it('템플릿이 바뀌어도 이미 만든 집은 그대로, 새 집만 새 템플릿', async () => {
    const a = await newUser();
    const before = await homes.getOrCreateHome(a);
    if (!before.ok) throw new Error('생성 실패');
    const changed = [{ kind: 'sofa', x: 0, z: 0, rotY: 0, variant: null }];
    const call = (user: string) =>
      db.rpc<any>('lf_home_get_or_create', { p_user: user, p_template: 'cozy-basic', p_template_version: 99, p_furniture: changed });
    const old = await call(a);
    expect(old.created).toBe(false);
    expect(old.home.templateVersion).toBe(template.version);
    expect(old.home.furniture).toHaveLength(template.furniture.length);
    const fresh = await call(await newUser());
    expect(fresh.created).toBe(true);
    expect(fresh.home.templateVersion).toBe(99);
    expect(fresh.home.furniture.map((f: any) => f.kind)).toEqual(['sofa']);
  });

  it('두 사용자의 가구는 서로 독립: 한 집을 바꿔도 다른 집은 그대로', async () => {
    const a = await homes.getOrCreateHome(await newUser());
    const b = await homes.getOrCreateHome(await newUser());
    if (!a.ok || !b.ok) throw new Error('생성 실패');
    const aIds = new Set(a.home.furniture.map((f) => f.id));
    expect(b.home.furniture.some((f) => aIds.has(f.id))).toBe(false);
    await asService(`update public.home_furniture set x = 0, z = 0 where home_id = $1`, [a.home.homeId]);
    await asService(`delete from public.home_furniture where id = $1`, [a.home.furniture[0].id]);
    const bAfter = await homes.getOrCreateHome((await pg.query<{ owner_id: string }>('select owner_id from public.personal_homes where id = $1', [b.home.homeId])).rows[0].owner_id);
    expect(bAfter.ok && bAfter.home.furniture).toEqual(b.home.furniture);
  });

  it('공용 집 가구(HOUSE_FURNITURE)는 DB 와 무관하게 그대로', async () => {
    await homes.getOrCreateHome(await newUser());
    expect(furnitureFor('house-sky')).toHaveLength(20);
    expect(furnitureFor('house-peach')).toHaveLength(21);
    const rows = await pg.query<{ c: number }>(`select count(*)::int as c from public.home_furniture where home_id::text like 'house-%'`);
    expect(rows.rows[0].c).toBe(0);
  });

  it('템플릿 데이터가 잘못되면 집도 가구도 만들지 않는다 (한 트랜잭션)', async () => {
    const a = await newUser();
    const bad = [{ kind: 'bed', x: -4, z: -3, rotY: 0 }, { kind: 'throne', x: 0, z: 0, rotY: 0 }];
    await expect(db.rpc('lf_home_get_or_create', { p_user: a, p_template: 'cozy-basic', p_template_version: 1, p_furniture: bad })).rejects.toThrow();
    expect(await homeCount(a)).toBe(0);
    const tooMany = Array.from({ length: HOME_MAX_FURNITURE + 1 }, () => ({ kind: 'rug', x: 0, z: 0, rotY: 0 }));
    expect(await db.rpc('lf_home_get_or_create', { p_user: a, p_template: 'cozy-basic', p_template_version: 1, p_furniture: tooMany })).toEqual({
      ok: false,
      code: 'invalid_template',
    });
    expect(await homeCount(a)).toBe(0);
    // 그 뒤 정상 요청은 된다
    expect((await homes.getOrCreateHome(a)).ok).toBe(true);
  });
});

describe('소유권: 배치는 소유자만', () => {
  it('A 는 자기 집 배치를 본다, B 가 A 의 집 id 로 물으면 없는 집과 같은 답', async () => {
    const a = await newUser();
    const b = await newUser();
    const ha = await homes.getOrCreateHome(a);
    await homes.getOrCreateHome(b);
    if (!ha.ok) throw new Error('생성 실패');
    const mine = await homes.getHomeLayout(a, ha.home.homeId);
    expect(mine).toMatchObject({ ok: true, home: { homeId: ha.home.homeId } });
    expect(mine.ok && mine.home.furniture).toEqual(ha.home.furniture);
    expect(await homes.getHomeLayout(b, ha.home.homeId)).toEqual({ ok: false, code: 'not_found' });
    expect(await homes.getHomeLayout(a, '11111111-1111-4111-8111-111111111111')).toEqual({ ok: false, code: 'not_found' });
  });

  it('owner_id·집 id 는 바꿀 수 없다 (service_role 로도)', async () => {
    const a = await newUser();
    const b = await newUser();
    const ha = await homes.getOrCreateHome(a);
    if (!ha.ok) throw new Error('생성 실패');
    await expect(asService('update public.personal_homes set owner_id = $1 where id = $2', [b, ha.home.homeId])).rejects.toThrow();
    await expect(asService('update public.personal_homes set id = gen_random_uuid() where id = $1', [ha.home.homeId])).rejects.toThrow();
    // 이름·버전 같은 다른 칸은 바뀐다 (owner_id 그대로)
    await asService(`update public.personal_homes set name = '꽃집' where id = $1`, [ha.home.homeId]);
    expect((await pg.query<{ owner_id: string }>('select owner_id from public.personal_homes where id = $1', [ha.home.homeId])).rows[0].owner_id).toBe(a);
    // 한 사람이 집을 두 채 가질 수 없다
    await expect(asService(`insert into public.personal_homes (owner_id, template) values ($1, 'cozy-basic')`, [a])).rejects.toThrow();
  });

  it('가구를 다른 사람 집으로 옮길 수 없다', async () => {
    const ha = await homes.getOrCreateHome(await newUser());
    const hb = await homes.getOrCreateHome(await newUser());
    if (!ha.ok || !hb.ok) throw new Error('생성 실패');
    await expect(asService('update public.home_furniture set home_id = $1 where id = $2', [hb.home.homeId, ha.home.furniture[0].id])).rejects.toThrow();
  });
});

describe('DB 보안 (로컬 PGlite, Supabase 와 같은 역할 흉내)', () => {
  it('세 표 모두 RLS 가 켜져 있다', async () => {
    const r = await pg.query<{ relname: string; relrowsecurity: boolean }>(
      `select relname, relrowsecurity from pg_class where relname in ('personal_homes', 'home_furniture', 'owned_furniture') and relnamespace = 'public'::regnamespace`,
    );
    expect(r.rows).toHaveLength(3);
    expect(r.rows.every((x) => x.relrowsecurity)).toBe(true);
  });

  it('브라우저 역할(anon·authenticated)은 자기 것이라도 읽기·쓰기 모두 막힌다', async () => {
    const a = await newUser();
    const ha = await homes.getOrCreateHome(a);
    if (!ha.ok) throw new Error('생성 실패');
    for (const role of ['anon', 'authenticated'] as const) {
      const uid = role === 'authenticated' ? a : null;
      await expect(asBrowser(role, uid, 'select * from public.personal_homes')).rejects.toThrow(/permission denied/);
      await expect(asBrowser(role, uid, 'select * from public.home_furniture')).rejects.toThrow(/permission denied/);
      await expect(asBrowser(role, uid, 'select * from public.owned_furniture')).rejects.toThrow(/permission denied/);
      await expect(asBrowser(role, uid, `insert into public.personal_homes (owner_id, template) values ($1, 'cozy-basic')`, [a])).rejects.toThrow(/permission denied/);
      await expect(asBrowser(role, uid, `insert into public.home_furniture (home_id, kind, x, z) values ($1, 'bed', 0, 0)`, [ha.home.homeId])).rejects.toThrow(/permission denied/);
      await expect(asBrowser(role, uid, `insert into public.owned_furniture (user_id, kind, quantity) values ($1, 'bed', 5)`, [a])).rejects.toThrow(/permission denied/);
      await expect(asBrowser(role, uid, `update public.personal_homes set name = 'x' where owner_id = $1`, [a])).rejects.toThrow(/permission denied/);
      await expect(asBrowser(role, uid, `delete from public.home_furniture where home_id = $1`, [ha.home.homeId])).rejects.toThrow(/permission denied/);
    }
    expect(await furnitureCount(ha.home.homeId)).toBe(template.furniture.length);
  });

  it('lf_home_* 함수는 service_role 만 부를 수 있고, 내부 도우미는 아무도 직접 못 부른다', async () => {
    const a = await newUser();
    const ha = await homes.getOrCreateHome(a);
    if (!ha.ok) throw new Error('생성 실패');
    for (const role of ['anon', 'authenticated'] as const) {
      await expect(asBrowser(role, a, `select public.lf_home_get_or_create($1, 'cozy-basic', 1, '[]'::jsonb)`, [a])).rejects.toThrow(/permission denied/);
      await expect(asBrowser(role, a, 'select public.lf_home_layout($1, $2)', [a, ha.home.homeId])).rejects.toThrow(/permission denied/);
    }
    await expect(asService('select public.lf_home_layout_json($1)', [ha.home.homeId])).rejects.toThrow(/permission denied/);
    await expect(asService('select public.lf_home_can_view($1, $2)', [a, ha.home.homeId])).rejects.toThrow(/permission denied/);
    expect((await asService('select public.lf_home_layout($1, $2) as r', [a, ha.home.homeId]))[0].r.ok).toBe(true);
  });
});

describe('가구 순서 (sort_order, 3단계 후속 마이그레이션)', () => {
  it('새 집: sort_order 가 템플릿 순서(0, 1, 2 …)로 저장되고, 몇 번을 읽어도 같은 순서', async () => {
    const a = await newUser();
    const r = await homes.getOrCreateHome(a);
    if (!r.ok) throw new Error('생성 실패');
    const rows = await pg.query<{ id: string; kind: string; sort_order: number }>(
      'select id, kind, sort_order from public.home_furniture where home_id = $1 order by sort_order',
      [r.home.homeId],
    );
    expect(rows.rows.map((x) => x.sort_order)).toEqual(template.furniture.map((_, i) => i));
    expect(rows.rows.map((x) => x.kind)).toEqual(template.furniture.map((f) => f.kind));
    const reads = await Promise.all(Array.from({ length: 5 }, () => homes.getHomeLayout(a, r.home.homeId)));
    for (const x of reads) expect(x.ok && x.home.furniture.map((f) => f.id)).toEqual(rows.rows.map((y) => y.id));
  });

  it('created_at 이 모두 같아도 순서는 sort_order 로 정해진다 (예전 문제 재현)', async () => {
    const a = await newUser();
    const r = await homes.getOrCreateHome(a);
    if (!r.ok) throw new Error('생성 실패');
    await asService('update public.home_furniture set created_at = $2 where home_id = $1', [r.home.homeId, '2026-12-09T00:00:00Z']);
    const again = await homes.getHomeLayout(a, r.home.homeId);
    expect(again.ok && again.home.furniture.map((f) => f.kind)).toEqual(template.furniture.map((f) => f.kind));
  });

  it('sort_order 없이 하나 더 넣으면 마지막 번호 + 1, 같은 집 안에서 번호는 겹칠 수 없다', async () => {
    const r = await homes.getOrCreateHome(await newUser());
    if (!r.ok) throw new Error('생성 실패');
    const [row] = await asService<{ sort_order: number }>(
      `insert into public.home_furniture (home_id, kind, x, z) values ($1, 'plant', 0, 0) returning sort_order`,
      [r.home.homeId],
    );
    expect(row.sort_order).toBe(template.furniture.length);
    await expect(asService(`insert into public.home_furniture (home_id, kind, x, z, sort_order) values ($1, 'rug', 0, 0, 0)`, [r.home.homeId])).rejects.toThrow();
    await expect(asService(`insert into public.home_furniture (home_id, kind, x, z, sort_order) values ($1, 'rug', 0, 0, -1)`, [r.home.homeId])).rejects.toThrow();
    const layout = await homes.getHomeLayout((await pg.query<{ owner_id: string }>('select owner_id from public.personal_homes where id = $1', [r.home.homeId])).rows[0].owner_id, r.home.homeId);
    expect(layout.ok && layout.home.furniture.at(-1)?.kind).toBe('plant');
  });

  it('이미 만들어진 집에 후속 마이그레이션을 적용해도 가구 위치·종류는 그대로, 번호만 생긴다', async () => {
    // 같은 PGlite 에 2단계 마이그레이션까지만 적용한 새 DB 를 따로 만들어 확인한다
    const { PGlite: Pg } = await import('@electric-sql/pglite');
    const { readFileSync, readdirSync } = await import('node:fs');
    const { join, dirname } = await import('node:path');
    const { fileURLToPath } = await import('node:url');
    const dir = join(dirname(fileURLToPath(import.meta.url)), '../../../supabase/migrations');
    const old = new Pg();
    await old.exec(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../dev/supabaseStub.sql'), 'utf8'));
    const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
    const cut = files.indexOf('20261212000000_home_furniture_sort_order.sql');
    expect(cut).toBeGreaterThan(0);
    for (const f of files.slice(0, cut)) await old.exec(readFileSync(join(dir, f), 'utf8'));
    const user = '55555555-5555-4555-8555-555555555555';
    await old.query(`insert into auth.users (id, email) values ($1, 'old@test.local')`, [user]);
    await old.query(`insert into public.profiles (id, display_name) values ($1, 'old') on conflict (id) do nothing`, [user]);
    const [home] = (await old.query<{ id: string }>(`insert into public.personal_homes (owner_id, template) values ($1, 'cozy-basic') returning id`, [user])).rows;
    // 예전 방식: 한 문장으로 넣어 created_at 이 모두 같다
    await old.query(
      `insert into public.home_furniture (home_id, kind, x, z, rot_y) select $1, e->>'kind', (e->>'x')::real, (e->>'z')::real, (e->>'rotY')::real from jsonb_array_elements($2::jsonb) e`,
      [home.id, JSON.stringify(template.furniture)],
    );
    const before = (await old.query<any>('select id, kind, x, z, rot_y from public.home_furniture order by id')).rows;
    await old.exec(readFileSync(join(dir, files[cut]), 'utf8'));
    const after = (await old.query<any>('select id, kind, x, z, rot_y, sort_order from public.home_furniture order by id')).rows;
    expect(after.map(({ sort_order: _, ...rest }) => rest)).toEqual(before);
    expect(after.map((r) => r.sort_order).sort((x, y) => x - y)).toEqual(before.map((_, i) => i));
    const ordered = (await old.query<{ id: string }>('select id from public.home_furniture order by sort_order')).rows.map((r) => r.id);
    expect(ordered).toEqual([...before.map((r) => r.id)].sort());
    await old.close();
  });
});

describe('데이터 무결성 (DB check)', () => {
  let homeId = '';
  let userId = '';
  const insertFurniture = (cols: string, values: string, params: unknown[] = []) =>
    asService(`insert into public.home_furniture (home_id, ${cols}) values ($1, ${values})`, [homeId, ...params]);

  beforeAll(async () => {
    userId = await newUser();
    // 가구 없는 집 (개수 제한을 시험하려고)
    const r = await db.rpc<any>('lf_home_get_or_create', { p_user: userId, p_template: 'cozy-basic', p_template_version: 1, p_furniture: [] });
    homeId = r.home.homeId;
  });

  it('가구 종류: 개인 집 허용 종류(shared 와 같은 목록)만', async () => {
    for (const kind of HOME_FURNITURE_KINDS) await insertFurniture('kind, x, z', '$2, 0, 0', [kind]);
    const others = (Object.keys(FURNITURE_SPECS) as FurnitureKind[]).filter((k) => !(HOME_FURNITURE_KINDS as readonly string[]).includes(k));
    for (const kind of [...others, 'throne', 'BED', '']) {
      await expect(insertFurniture('kind, x, z', '$2, 0, 0', [kind]), kind).rejects.toThrow();
    }
    await asService('delete from public.home_furniture where home_id = $1', [homeId]);
  });

  it('좌표·회전: 방 범위 밖, NaN, Infinity 거부', async () => {
    for (const [x, z, rot] of [[5.01, 0, 0], [0, -4.01, 0], ['NaN', 0, 0], [0, 'Infinity', 0], [0, 0, '-Infinity'], [0, 0, 3.2], [null, 0, 0]]) {
      await expect(insertFurniture('kind, x, z, rot_y', `'chair', $2, $3, $4`, [x, z, rot]), `${x},${z},${rot}`).rejects.toThrow();
    }
    await insertFurniture('kind, x, z, rot_y', `'chair', 5, -4, 3.1415927`);
    await expect(insertFurniture('kind, x, z, variant', `'chair', 0, 0, 'Bad Color'`)).rejects.toThrow();
    await asService('delete from public.home_furniture where home_id = $1', [homeId]);
  });

  it('가구 인스턴스 id 는 중복될 수 없다', async () => {
    const id = '22222222-2222-4222-8222-222222222222';
    await insertFurniture('id, kind, x, z', `$2, 'chair', 0, 0`, [id]);
    await expect(insertFurniture('id, kind, x, z', `$2, 'sofa', 1, 1`, [id])).rejects.toThrow();
    await asService('delete from public.home_furniture where home_id = $1', [homeId]);
  });

  it(`집 하나에 가구는 ${HOME_MAX_FURNITURE}개까지`, async () => {
    await asService(`insert into public.home_furniture (home_id, kind, x, z) select $1, 'rug', 0, 0 from generate_series(1, ${HOME_MAX_FURNITURE})`, [homeId]);
    expect(await furnitureCount(homeId)).toBe(HOME_MAX_FURNITURE);
    await expect(insertFurniture('kind, x, z', `'rug', 0, 0`)).rejects.toThrow();
    await asService('delete from public.home_furniture where home_id = $1', [homeId]);
    // 한 번에 넘치게 넣어도 막힌다
    await expect(asService(`insert into public.home_furniture (home_id, kind, x, z) select $1, 'rug', 0, 0 from generate_series(1, ${HOME_MAX_FURNITURE + 1})`, [homeId])).rejects.toThrow();
    expect(await furnitureCount(homeId)).toBe(0);
  });

  it('보유 가구 수량: 0~999, 음수·1000 거부, 같은 종류 줄 중복 불가', async () => {
    const put = (kind: string, q: unknown) => asService('insert into public.owned_furniture (user_id, kind, quantity) values ($1, $2, $3)', [userId, kind, q]);
    await expect(put('bed', -1)).rejects.toThrow();
    await expect(put('bed', 1000)).rejects.toThrow();
    await expect(put('throne', 1)).rejects.toThrow();
    await put('bed', 0);
    await put('sofa', 999);
    await expect(put('bed', 3)).rejects.toThrow();
    await expect(asService(`update public.owned_furniture set quantity = quantity + 1 where user_id = $1 and kind = 'sofa'`, [userId])).rejects.toThrow();
  });

  it('새 개인 집을 만들어도 보유 가구는 따로 지급하지 않는다 (지급 규칙 없음)', async () => {
    const a = await newUser();
    await homes.getOrCreateHome(a);
    expect((await pg.query('select 1 from public.owned_furniture where user_id = $1', [a])).rows).toHaveLength(0);
  });
});
