/**
 * 개인 집 가구 편집 DB (4-1단계) — 로컬 PGlite 에서 실제 마이그레이션 SQL 을 그대로 실행해 확인한다.
 * (실제 운영 Supabase 가 아니다. PGlite 는 연결이 하나라 "동시" 요청도 차례로 실행된다 —
 *  진짜 동시 잠금 대기는 여기서 확인되지 않고, revision 검사로 막히는지만 확인한다)
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import {
  DEFAULT_HOME_TEMPLATE_ID,
  FURNITURE_SPECS,
  HOME_FURNITURE_KINDS,
  HOME_MAX_FURNITURE,
  HOME_ROT_STEPS,
  furnitureFor,
  getHomeTemplate,
  homeRotStepOf,
  type HomeFurnitureKind,
  type MyHome,
} from '@little-forest/shared';
import { openLocalDatabase } from './pgliteDb';
import { createLocalAuth, type LocalAuth } from '../dev/localAuth';
import { homeRepo, type HomeEditResult, type HomeRepo } from './homeRepo';
import type { Db } from './db';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
let pg: PGlite;
let db: Db;
let auth: LocalAuth;
let homes: HomeRepo;
let n = 0;
const template = getHomeTemplate(DEFAULT_HOME_TEMPLATE_ID)!;

async function newUser(): Promise<string> {
  return (await auth.createUser(`edit${++n}@test.local`, 'password-1234', `꾸미기${n}`)).userId;
}

/** 새 사용자 + 기본 집 */
async function newHome(): Promise<{ user: string; home: MyHome }> {
  const user = await newUser();
  const r = await homes.getOrCreateHome(user);
  if (!r.ok) throw new Error(r.code);
  return { user, home: r.home };
}

async function asService<T = any>(sql: string, params: unknown[] = []) {
  return pg.transaction(async (tx) => {
    await tx.exec('set local role service_role');
    return (await tx.query<T>(sql, params)).rows;
  });
}

async function asBrowser<T = any>(role: 'anon' | 'authenticated', userId: string | null, sql: string, params: unknown[] = []) {
  return pg.transaction(async (tx) => {
    await tx.exec(`set local role ${role}`);
    if (userId) await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: userId, role })]);
    return (await tx.query<T>(sql, params)).rows;
  });
}

/** 보관함 수량 (줄이 없으면 0) */
async function stored(user: string, kind: HomeFurnitureKind): Promise<number> {
  const rows = (await pg.query<{ q: number }>('select quantity as q from public.owned_furniture where user_id = $1 and kind = $2', [user, kind])).rows;
  return rows.length ? Number(rows[0].q) : 0;
}

async function setStored(user: string, kind: HomeFurnitureKind, q: number) {
  await asService(
    `insert into public.owned_furniture (user_id, kind, quantity) values ($1, $2, $3)
     on conflict (user_id, kind) do update set quantity = excluded.quantity`,
    [user, kind, q],
  );
}

async function revisionOf(homeId: string): Promise<number> {
  return Number((await pg.query<{ r: number }>('select revision as r from public.personal_homes where id = $1', [homeId])).rows[0].r);
}

async function rowsOf(homeId: string) {
  return (
    await pg.query<{ id: string; kind: string; x: number; z: number; rot_y: number; sort_order: number }>(
      'select id, kind, x, z, rot_y, sort_order from public.home_furniture where home_id = $1 order by sort_order, id',
      [homeId],
    )
  ).rows;
}

/** 종류별 전체 개수 = 집에 놓인 개수 + 보관함 */
async function totals(user: string, homeId: string): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const r of await rowsOf(homeId)) out[r.kind] = (out[r.kind] ?? 0) + 1;
  for (const r of (await pg.query<{ kind: string; quantity: number }>('select kind, quantity from public.owned_furniture where user_id = $1', [user])).rows) {
    out[r.kind] = (out[r.kind] ?? 0) + Number(r.quantity);
  }
  return out;
}

function templateTotals(): Record<string, number> {
  const out: Record<string, number> = {};
  for (const f of template.furniture) out[f.kind] = (out[f.kind] ?? 0) + 1;
  return out;
}

function ok(r: HomeEditResult): Extract<HomeEditResult, { ok: true }> {
  if (!r.ok) throw new Error(`편집 실패: ${r.code}`);
  return r;
}

const pieceOf = (home: MyHome, kind: HomeFurnitureKind) => home.furniture.find((f) => f.kind === kind)!;

beforeAll(async () => {
  const local = await openLocalDatabase();
  pg = local.pg;
  db = local.db;
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  homes = homeRepo(db);
});

describe('DB 규칙과 shared 규칙이 같다', () => {
  it('가구 바닥 크기 (lf_home_furniture_size) = FURNITURE_SPECS, 모르는 종류는 없음', async () => {
    for (const kind of HOME_FURNITURE_KINDS) {
      const r = (await pg.query<{ w: number; d: number }>('select w, d from public.lf_home_furniture_size($1)', [kind])).rows[0];
      expect([r.w, r.d], kind).toEqual([FURNITURE_SPECS[kind].width, FURNITURE_SPECS[kind].depth]);
    }
    for (const bad of ['wallClock', 'throne', '']) {
      const r = (await pg.query<{ w: number | null }>('select w from public.lf_home_furniture_size($1)', [bad])).rows;
      expect(r.length === 0 || r[0].w === null).toBe(true);
    }
  });

  it('회전 단계 → 라디안 (lf_home_rot_from_step) = HOME_ROT_STEPS, 0~3 밖은 null', async () => {
    for (let s = 0; s < 4; s++) {
      const r = (await pg.query<{ v: number }>('select public.lf_home_rot_from_step($1) as v', [s])).rows[0].v;
      expect(r).toBeCloseTo(HOME_ROT_STEPS[s], 6);
      expect(homeRotStepOf(r)).toBe(s);
    }
    for (const s of [-1, 4, 90]) expect((await pg.query<{ v: number | null }>('select public.lf_home_rot_from_step($1) as v', [s])).rows[0].v).toBeNull();
  });

  it('기본 템플릿 가구의 회전은 모두 90° 단계로 읽힌다 (π 와 −π 는 같은 2)', () => {
    for (const f of template.furniture) expect(homeRotStepOf(f.rotY), `${f.kind}`).not.toBeNull();
    expect(homeRotStepOf(-Math.PI)).toBe(2);
    expect(homeRotStepOf(Math.PI)).toBe(2);
    expect(homeRotStepOf(0.3)).toBeNull();
    expect(homeRotStepOf(Number.NaN)).toBeNull();
  });
});

describe('넣기 (보관함으로 회수)', () => {
  it('기본 가구도 넣을 수 있다: 가구 행이 지워지고, 그 종류 보관함 +1, revision +1, 나머지 가구는 그대로', async () => {
    const { user, home } = await newHome();
    const chair = pieceOf(home, 'chair');
    const r = ok(await homes.removeFurniture(user, 0, chair.id));
    expect(r.furnitureId).toBe(chair.id);
    expect(r.home.revision).toBe(1);
    expect(r.home.furniture).toHaveLength(template.furniture.length - 1);
    expect(r.home.furniture.some((f) => f.id === chair.id)).toBe(false);
    expect(r.home.furniture).toEqual(home.furniture.filter((f) => f.id !== chair.id));
    expect(await stored(user, 'chair')).toBe(1);
    expect(await revisionOf(home.homeId)).toBe(1);
    // 같은 종류를 하나 더 넣으면 2
    const chair2 = r.home.furniture.find((f) => f.kind === 'chair')!;
    ok(await homes.removeFurniture(user, 1, chair2.id));
    expect(await stored(user, 'chair')).toBe(2);
    expect(await totals(user, home.homeId)).toEqual(templateTotals());
  });

  it('보관함이 이미 999 면 거부 (잘라서 없애지 않는다): 가구도 수량도 revision 도 그대로', async () => {
    const { user, home } = await newHome();
    await setStored(user, 'sofa', 999);
    const sofa = pieceOf(home, 'sofa');
    expect(await homes.removeFurniture(user, 0, sofa.id)).toEqual({ ok: false, code: 'inventory_limit' });
    expect((await rowsOf(home.homeId)).some((f) => f.id === sofa.id)).toBe(true);
    expect(await stored(user, 'sofa')).toBe(999);
    expect(await revisionOf(home.homeId)).toBe(0);
  });

  it('남의 집 가구·없는 가구는 not_found (둘이 같은 답), 이상한 id 는 invalid_furniture — 아무것도 바뀌지 않는다', async () => {
    const a = await newHome();
    const b = await newHome();
    const victimBed = pieceOf(b.home, 'bed');
    expect(await homes.removeFurniture(a.user, 0, victimBed.id)).toEqual({ ok: false, code: 'not_found' });
    expect(await homes.removeFurniture(a.user, 0, '00000000-0000-4000-8000-000000000000')).toEqual({ ok: false, code: 'not_found' });
    for (const bad of ['', 'bed', `${victimBed.id}'; drop table x;--`, victimBed.id.toUpperCase()]) {
      expect(await homes.removeFurniture(a.user, 0, bad)).toEqual({ ok: false, code: 'invalid_furniture' });
    }
    expect(await rowsOf(b.home.homeId)).toHaveLength(template.furniture.length);
    expect(await stored(a.user, 'bed')).toBe(0);
    expect(await stored(b.user, 'bed')).toBe(0);
    expect([await revisionOf(a.home.homeId), await revisionOf(b.home.homeId)]).toEqual([0, 0]);
  });
});

describe('놓기 (보관함에서 꺼내기)', () => {
  it('넣었던 가구를 다시 놓기: 새 id (DB 가 만듦), 보관함 −1 (0 이면 줄이 지워짐), 목록 맨 뒤, revision +1', async () => {
    const { user, home } = await newHome();
    const plant = pieceOf(home, 'plant');
    ok(await homes.removeFurniture(user, 0, plant.id));
    expect(await stored(user, 'plant')).toBe(1);
    const r = ok(await homes.placeFurniture(user, 1, 'plant', 0.5, -1, 0));
    expect(r.furnitureId).toMatch(UUID);
    expect(r.furnitureId).not.toBe(plant.id);
    expect(r.home.revision).toBe(2);
    expect(r.home.furniture.at(-1)).toMatchObject({ id: r.furnitureId, kind: 'plant', x: 0.5, z: -1, rotY: 0, variant: null });
    expect(await stored(user, 'plant')).toBe(0);
    expect((await pg.query('select 1 from public.owned_furniture where user_id = $1 and kind = $2', [user, 'plant'])).rows).toHaveLength(0);
    const orders = (await rowsOf(home.homeId)).map((f) => f.sort_order);
    expect(new Set(orders).size).toBe(orders.length);
    expect(Math.max(...orders)).toBe((await rowsOf(home.homeId)).find((f) => f.id === r.furnitureId)!.sort_order);
    expect(await totals(user, home.homeId)).toEqual(templateTotals());
  });

  it('회전 단계로 놓기: 3 → −π/2 라디안으로 저장, 다시 읽어도 단계 3', async () => {
    const { user, home } = await newHome();
    ok(await homes.removeFurniture(user, 0, pieceOf(home, 'desk').id));
    const r = ok(await homes.placeFurniture(user, 1, 'desk', 0, 0, 3));
    const desk = r.home.furniture.find((f) => f.id === r.furnitureId)!;
    expect(desk.rotY).toBeCloseTo(-Math.PI / 2, 6);
    expect(homeRotStepOf(desk.rotY)).toBe(3);
  });

  it('보관함에 없으면 insufficient_quantity (줄이 없을 때, 수량 0 일 때) — 아무것도 안 생긴다', async () => {
    const { user, home } = await newHome();
    expect(await homes.placeFurniture(user, 0, 'bed', 0, 0, 0)).toEqual({ ok: false, code: 'insufficient_quantity' });
    await setStored(user, 'bed', 0);
    expect(await homes.placeFurniture(user, 0, 'bed', 0, 0, 0)).toEqual({ ok: false, code: 'insufficient_quantity' });
    expect(await rowsOf(home.homeId)).toHaveLength(template.furniture.length);
    expect(await revisionOf(home.homeId)).toBe(0);
  });

  it(`집에 ${HOME_MAX_FURNITURE}개가 차 있으면 layout_limit — 보관함 수량은 그대로`, async () => {
    const { user, home } = await newHome();
    await asService(
      `insert into public.home_furniture (home_id, kind, x, z) select $1, 'rug', 0, 0 from generate_series(1, $2::int)`,
      [home.homeId, HOME_MAX_FURNITURE - template.furniture.length],
    );
    await setStored(user, 'rug', 3);
    expect(await homes.placeFurniture(user, 0, 'rug', 1, 1, 0)).toEqual({ ok: false, code: 'layout_limit' });
    expect(await rowsOf(home.homeId)).toHaveLength(HOME_MAX_FURNITURE);
    expect(await stored(user, 'rug')).toBe(3);
    expect(await revisionOf(home.homeId)).toBe(0);
  });

  it('허용되지 않은 종류·회전·자리는 거부 (보관함에 있어도) — 아무것도 바뀌지 않는다', async () => {
    const { user, home } = await newHome();
    await setStored(user, 'bed', 2);
    for (const kind of ['wallClock', 'throne', '', 'BED']) {
      expect(await homes.placeFurniture(user, 0, kind as HomeFurnitureKind, 0, 0, 0)).toEqual({ ok: false, code: 'invalid_furniture' });
    }
    for (const step of [-1, 4, 99]) {
      expect(await homes.placeFurniture(user, 0, 'bed', 0, 0, step as 0)).toEqual({ ok: false, code: 'invalid_rotation' });
    }
    // 침대(1.2×2.0): 가운데가 방 안이어도 바닥이 벽 밖으로 튀어나오면 거부
    for (const [x, z] of [[4.5, 0], [0, 3.2], [-5.5, 0], [0, 99], [Number.NaN, 0], [0, Number.POSITIVE_INFINITY], [Number.NEGATIVE_INFINITY, 0]]) {
      expect(await homes.placeFurniture(user, 0, 'bed', x, z, 0), `${x},${z}`).toEqual({ ok: false, code: 'invalid_position' });
    }
    expect(await stored(user, 'bed')).toBe(2);
    expect(await rowsOf(home.homeId)).toHaveLength(template.furniture.length);
    expect(await revisionOf(home.homeId)).toBe(0);
  });

  it('정렬 번호가 끝(9999)에 닿아 있으면 순서를 그대로 두고 0부터 다시 매긴 뒤 맨 뒤에 놓는다', async () => {
    const { user, home } = await newHome();
    const before = (await rowsOf(home.homeId)).map((f) => f.id);
    await asService('update public.home_furniture set sort_order = 9999 where id = $1', [before.at(-1)]);
    await setStored(user, 'chair', 1);
    const r = ok(await homes.placeFurniture(user, 0, 'chair', 0, 0, 0));
    const after = await rowsOf(home.homeId);
    expect(after.map((f) => f.id)).toEqual([...before, r.furnitureId]);
    expect(after.map((f) => f.sort_order)).toEqual(after.map((_, i) => i));
  });
});

describe('옮기기·돌리기', () => {
  it('옮기기: 그 가구의 x, z 만 바뀌고 종류·id·다른 가구·보관함은 그대로, revision +1', async () => {
    const { user, home } = await newHome();
    const table = pieceOf(home, 'coffeeTable');
    const r = ok(await homes.moveFurniture(user, 0, table.id, 0.25, -0.5, homeRotStepOf(table.rotY)!));
    const moved = r.home.furniture.find((f) => f.id === table.id)!;
    expect(moved).toMatchObject({ kind: 'coffeeTable', x: 0.25, z: -0.5 });
    expect(moved.rotY).toBeCloseTo(table.rotY, 5);
    expect(r.home.furniture.filter((f) => f.id !== table.id)).toEqual(home.furniture.filter((f) => f.id !== table.id));
    expect(r.home.furniture.map((f) => f.id)).toEqual(home.furniture.map((f) => f.id)); // 목록 순서도 그대로
    expect(r.home.revision).toBe(1);
    expect(await totals(user, home.homeId)).toEqual(templateTotals());
    expect((await pg.query('select 1 from public.owned_furniture where user_id = $1', [user])).rows).toHaveLength(0);
  });

  it('돌리기: 제자리에서 단계만 바꾸면 rotY 만 바뀐다', async () => {
    const { user, home } = await newHome();
    const bed = pieceOf(home, 'bed');
    const r = ok(await homes.moveFurniture(user, 0, bed.id, bed.x, bed.z, 2));
    const turned = r.home.furniture.find((f) => f.id === bed.id)!;
    expect(turned.x).toBeCloseTo(bed.x, 5);
    expect(turned.z).toBeCloseTo(bed.z, 5);
    expect(homeRotStepOf(turned.rotY)).toBe(2);
  });

  it('돌리면 폭·깊이가 바뀌어 벽 밖으로 나가는 자리는 거부 (침대 x 4.3: 단계 0 은 되고 1 은 안 됨)', async () => {
    const { user, home } = await newHome();
    const bed = pieceOf(home, 'bed');
    ok(await homes.moveFurniture(user, 0, bed.id, 4.3, 0, 0));
    expect(await homes.moveFurniture(user, 1, bed.id, 4.3, 0, 1)).toEqual({ ok: false, code: 'invalid_position' });
    expect((await rowsOf(home.homeId)).find((f) => f.id === bed.id)).toMatchObject({ x: 4.3, z: 0, rot_y: 0 });
  });

  it('남의 집 가구는 옮길 수 없다 (not_found), 잘못된 자리·회전·id 도 거부 — 어느 집도 바뀌지 않는다', async () => {
    const a = await newHome();
    const b = await newHome();
    const victim = pieceOf(b.home, 'sofa');
    expect(await homes.moveFurniture(a.user, 0, victim.id, 0, 0, 0)).toEqual({ ok: false, code: 'not_found' });
    const mine = pieceOf(a.home, 'chair');
    expect(await homes.moveFurniture(a.user, 0, mine.id, 9, 0, 0)).toEqual({ ok: false, code: 'invalid_position' });
    expect(await homes.moveFurniture(a.user, 0, mine.id, Number.NaN, 0, 0)).toEqual({ ok: false, code: 'invalid_position' });
    expect(await homes.moveFurniture(a.user, 0, mine.id, 0, 0, 7 as 0)).toEqual({ ok: false, code: 'invalid_rotation' });
    expect(await homes.moveFurniture(a.user, 0, 'not-a-uuid', 0, 0, 0)).toEqual({ ok: false, code: 'invalid_furniture' });
    const still = (await rowsOf(b.home.homeId)).find((f) => f.id === victim.id)!;
    expect([still.x, still.z]).toEqual([victim.x, victim.z]);
    expect([await revisionOf(a.home.homeId), await revisionOf(b.home.homeId)]).toEqual([0, 0]);
  });
});

describe('revision · 중복 · 동시 요청', () => {
  it('낡은 revision 은 conflict (지금 revision 을 함께 알려 줌) — 아무것도 바뀌지 않는다', async () => {
    const { user, home } = await newHome();
    const [c1, c2] = home.furniture.filter((f) => f.kind === 'chair');
    ok(await homes.moveFurniture(user, 0, c1.id, 0, 0, 0));
    expect(await homes.removeFurniture(user, 0, c2.id)).toEqual({ ok: false, code: 'conflict', revision: 1 });
    expect(await homes.moveFurniture(user, 5, c2.id, 0, 1, 0)).toEqual({ ok: false, code: 'conflict', revision: 1 });
    expect(await stored(user, 'chair')).toBe(0);
    expect(await revisionOf(home.homeId)).toBe(1);
  });

  it('같은 요청을 두 번 보내면 두 번째는 conflict → 수량이 두 번 바뀌지 않는다 (넣기·놓기 모두)', async () => {
    const { user, home } = await newHome();
    const lamp = pieceOf(home, 'floorLamp');
    ok(await homes.removeFurniture(user, 0, lamp.id));
    expect(await homes.removeFurniture(user, 0, lamp.id)).toMatchObject({ ok: false, code: 'conflict' });
    expect(await stored(user, 'floorLamp')).toBe(1);
    await setStored(user, 'floorLamp', 2);
    ok(await homes.placeFurniture(user, 1, 'floorLamp', 0, 0, 0));
    expect(await homes.placeFurniture(user, 1, 'floorLamp', 0, 0, 0)).toMatchObject({ ok: false, code: 'conflict' });
    expect(await stored(user, 'floorLamp')).toBe(1);
    expect((await rowsOf(home.homeId)).filter((f) => f.kind === 'floorLamp')).toHaveLength(1);
  });

  it('같은 revision 으로 동시에 6개 요청: 하나만 성공, revision 은 정확히 +1, 복제·손실 없음', async () => {
    const { user, home } = await newHome();
    await setStored(user, 'plant', 3);
    const results = await Promise.all([
      ...home.furniture.slice(0, 3).map((f) => homes.removeFurniture(user, 0, f.id)),
      homes.placeFurniture(user, 0, 'plant', 0, 0, 0),
      homes.placeFurniture(user, 0, 'plant', 1, 0, 0),
      homes.moveFurniture(user, 0, home.furniture[5].id, 0, -1, 0),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok).every((r) => !r.ok && r.code === 'conflict')).toBe(true);
    expect(await revisionOf(home.homeId)).toBe(1);
    const expected = templateTotals();
    expected.plant += 3;
    expect(await totals(user, home.homeId)).toEqual(expected);
  });

  it('여러 번 넣고 놓고 옮겨도 종류별 전체 개수(놓인 것 + 보관함)는 그대로, revision 은 성공한 횟수만큼', async () => {
    const { user, home } = await newHome();
    let rev = 0;
    let layout = home;
    let successes = 0;
    const step = async (r: HomeEditResult) => {
      if (r.ok) {
        successes++;
        rev = r.home.revision;
        layout = r.home;
      }
    };
    for (let i = 0; i < 12; i++) {
      const f = layout.furniture[i % layout.furniture.length];
      await step(await homes.removeFurniture(user, rev, f.id));
      await step(await homes.placeFurniture(user, rev, f.kind, 0, 0, (i % 4) as 0));
      await step(await homes.moveFurniture(user, rev, layout.furniture.at(-1)!.id, 0.5, 0.5, 1));
      await step(await homes.removeFurniture(user, rev - 1, layout.furniture[0].id)); // 낡은 revision → 실패
    }
    expect(successes).toBe(36);
    expect(await revisionOf(home.homeId)).toBe(36);
    expect(await totals(user, home.homeId)).toEqual(templateTotals());
    expect(await rowsOf(home.homeId)).toHaveLength(template.furniture.length);
  });

  it('편집한 배치는 다시 불러와도(재입장) 그대로 — created=false, 같은 revision', async () => {
    const { user, home } = await newHome();
    const bed = pieceOf(home, 'bed');
    const moved = ok(await homes.moveFurniture(user, 0, bed.id, 0, 0, 1));
    const again = await homes.getOrCreateHome(user);
    expect(again).toMatchObject({ ok: true, created: false });
    if (!again.ok) return;
    expect(again.home).toEqual(moved.home);
    expect(await homes.getHomeLayout(user, home.homeId)).toEqual({ ok: true, home: moved.home });
  });
});

describe('보안', () => {
  it('집이 없는 사용자·모르는 사용자 id 는 not_found, revision 이 없거나 음수면 invalid_state', async () => {
    const ghost = '00000000-0000-4000-8000-00000000beef';
    expect(await homes.removeFurniture(ghost, 0, '00000000-0000-4000-8000-000000000001')).toEqual({ ok: false, code: 'not_found' });
    const userWithoutHome = await newUser();
    expect(await homes.moveFurniture(userWithoutHome, 0, '00000000-0000-4000-8000-000000000001', 0, 0, 0)).toEqual({ ok: false, code: 'not_found' });
    const { user, home } = await newHome();
    const f = home.furniture[0];
    expect(await homes.removeFurniture(user, -1, f.id)).toEqual({ ok: false, code: 'invalid_state' });
    expect(await homes.removeFurniture(user, null as unknown as number, f.id)).toEqual({ ok: false, code: 'invalid_state' });
    expect(await rowsOf(home.homeId)).toHaveLength(template.furniture.length);
  });

  it('다른 사람 id 를 넣어 불러도 그 사람 "자기 집"만 바뀐다 → 집 id 는 언제나 p_user 로 정해지고, 소유자는 바뀌지 않는다', async () => {
    const a = await newHome();
    const b = await newHome();
    // b 의 사용자 id 로 a 의 가구를 넣으려 해도 b 의 집에서 찾으므로 not_found
    expect(await homes.removeFurniture(b.user, 0, a.home.furniture[0].id)).toEqual({ ok: false, code: 'not_found' });
    const owners = (await pg.query<{ owner_id: string }>('select owner_id from public.personal_homes where id in ($1, $2) order by owner_id', [a.home.homeId, b.home.homeId])).rows.map((r) => r.owner_id);
    expect(owners.sort()).toEqual([a.user, b.user].sort());
    expect(await rowsOf(a.home.homeId)).toHaveLength(template.furniture.length);
  });

  for (const role of ['anon', 'authenticated'] as const) {
    it(`브라우저 역할(${role})은 편집 함수·도우미를 부를 수 없고, 표에도 직접 쓸 수 없다`, async () => {
      const { user, home } = await newHome();
      const f = home.furniture[0];
      const uid = role === 'authenticated' ? user : null;
      const calls = [
        [`select public.lf_home_place_furniture($1, 0, 'bed', 0, 0, 0)`, [user]],
        [`select public.lf_home_move_furniture($1, 0, $2, 0, 0, 0)`, [user, f.id]],
        [`select public.lf_home_remove_furniture($1, 0, $2)`, [user, f.id]],
        [`select public.lf_home_lock_for_edit($1, 0)`, [user]],
        [`select public.lf_home_finish_edit($1, '{}'::jsonb)`, [home.homeId]],
        [`select * from public.lf_home_furniture_size('bed')`, []],
        [`update public.personal_homes set revision = 99 where id = $1`, [home.homeId]],
        [`update public.home_furniture set x = 0 where id = $1`, [f.id]],
        [`delete from public.home_furniture where id = $1`, [f.id]],
        [`insert into public.owned_furniture (user_id, kind, quantity) values ($1, 'bed', 5)`, [user]],
      ] as const;
      for (const [sql, params] of calls) {
        await expect(asBrowser(role, uid, sql, [...params]), sql).rejects.toThrow(/permission denied/);
      }
      expect(await rowsOf(home.homeId)).toHaveLength(template.furniture.length);
      expect(await revisionOf(home.homeId)).toBe(0);
      expect(await stored(user, 'bed')).toBe(0);
    });
  }

  it('게임 서버(service_role)도 도우미는 직접 부를 수 없다 — 세 편집 함수만', async () => {
    const { user, home } = await newHome();
    await expect(asService(`select public.lf_home_finish_edit($1, '{}'::jsonb)`, [home.homeId])).rejects.toThrow(/permission denied/);
    await expect(asService(`select public.lf_home_lock_for_edit($1, 0)`, [user])).rejects.toThrow(/permission denied/);
    const r = await asService(`select public.lf_home_move_furniture($1, 0, $2, 0, 0, 0) as r`, [user, pieceOf(home, 'chair').id]);
    expect(r[0].r.ok).toBe(true);
  });

  it('DB 오류는 internal_error 로만 — SQL·내부 메시지는 결과에 담기지 않는다', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const broken = homeRepo({ rpc: async () => { throw new Error('relation "secret_table" does not exist at character 42'); } });
    const r = await broken.removeFurniture('00000000-0000-4000-8000-000000000001', 0, '00000000-0000-4000-8000-000000000002');
    expect(r).toEqual({ ok: false, code: 'internal_error' });
    expect(JSON.stringify(r)).not.toContain('secret');
    // 모르는 코드가 와도 그대로 넘기지 않는다
    const weird = homeRepo({ rpc: async () => ({ ok: false, code: 'syntax error near select' }) as never });
    expect(await weird.moveFurniture('u', 0, 'f', 0, 0, 0)).toEqual({ ok: false, code: 'internal_error' });
    spy.mockRestore();
  });
});

describe('기존 기능', () => {
  it('공용 집 가구 배치는 그대로 (DB 와 상관없음)', () => {
    expect(furnitureFor('house-sky')).toHaveLength(20);
    expect(furnitureFor('house-peach')).toHaveLength(21);
  });

  it('새 집은 여전히 기본 가구 17개 · revision 0 · 보관함 비어 있음 · sort_order 0..16', async () => {
    const { user, home } = await newHome();
    expect(home.furniture.map((f) => f.kind)).toEqual(template.furniture.map((f) => f.kind));
    expect(home.revision).toBe(0);
    expect((await rowsOf(home.homeId)).map((f) => f.sort_order)).toEqual(template.furniture.map((_, i) => i));
    expect((await pg.query('select 1 from public.owned_furniture where user_id = $1', [user])).rows).toHaveLength(0);
  });
});
