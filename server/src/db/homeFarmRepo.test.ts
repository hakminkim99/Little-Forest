/**
 * 업데이트 20-A 집 발코니 개인 밭 DB — 로컬 PGlite 에서 실제 마이그레이션 SQL 을 그대로 실행해 확인한다.
 * (실제 운영 Supabase 가 아니다. 운영 DB 의 RLS·권한 상태는 이 테스트로 확인되지 않는다)
 */
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { BALCONY_BUILD_COST, HOME_GROW_MS, harvestReward } from '@little-forest/shared';
import { openLocalDatabase } from './pgliteDb';
import { createLocalAuth, type LocalAuth } from '../dev/localAuth';
import { homeRepo, type HomeRepo } from './homeRepo';
import { homeFarmRepo, type HomeFarmRepo } from './homeFarmRepo';

let pg: PGlite;
let auth: LocalAuth;
let homes: HomeRepo;
let farm: HomeFarmRepo;
let n = 0;

async function newOwner(currency = 500): Promise<string> {
  const u = (await auth.createUser(`balcony${++n}@test.local`, 'password-1234', `농부${n}`)).userId;
  await pg.query('insert into public.player_progress (user_id, currency) values ($1, $2) on conflict (user_id) do update set currency = $2', [u, currency]);
  const h = await homes.getOrCreateHome(u);
  expect(h.ok).toBe(true);
  return u;
}
const acorns = async (u: string) => (await pg.query<{ c: number }>('select currency as c from public.player_progress where user_id = $1', [u])).rows[0].c;
const qty = async (u: string, item: string) => (await pg.query<{ q: number }>('select quantity as q from public.inventory_items where user_id = $1 and item_id = $2', [u, item])).rows[0]?.q ?? 0;
const give = (u: string, item: string, q: number) => pg.query('insert into public.inventory_items (user_id, item_id, quantity) values ($1, $2, $3) on conflict (user_id, item_id) do update set quantity = $3', [u, item, q]);
const built = async (u: string) => (await pg.query<{ b: boolean }>('select balcony_built as b from public.personal_homes where owner_id = $1', [u])).rows[0].b;
const plotCount = async (u: string) => (await pg.query<{ c: number }>('select count(*)::int as c from public.home_plots p join public.personal_homes h on h.id = p.home_id where h.owner_id = $1', [u])).rows[0].c;
const events = async (u: string) => (await pg.query<{ c: number }>('select count(*)::int as c from public.home_farm_events where user_id = $1', [u])).rows[0].c;
/** 물 준 시각을 과거로 돌려 "시간이 지난 것" 처럼 만든다 (DB 시각 기준) */
const age = (u: string, plot: string, ms: number) =>
  pg.query(`update public.home_plots set watered_at = now() - make_interval(secs => $3 / 1000.0) where plot_id = $2 and home_id = (select id from public.personal_homes where owner_id = $1)`, [u, plot, ms]);
const now = () => Date.now();

async function ready(u: string, plot = 'hp-0', seed = 'flower_seed', crop = 'sunflower') {
  await give(u, seed, 3);
  expect((await farm.buildBalcony(u, randomUUID(), BALCONY_BUILD_COST)).ok).toBe(true);
  expect((await farm.plant(u, randomUUID(), plot, seed, crop, now())).ok).toBe(true);
}

beforeAll(async () => {
  const local = await openLocalDatabase();
  pg = local.pg;
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  homes = homeRepo(local.db);
  farm = homeFarmRepo(local.db);
});

describe('발코니 만들기', () => {
  it('도토리를 차감하고 한 번만 열린다. 기존 집은 false 로 시작', async () => {
    const u = await newOwner(500);
    expect(await built(u)).toBe(false);
    const r = await farm.buildBalcony(u, randomUUID(), BALCONY_BUILD_COST);
    expect(r.ok).toBe(true);
    expect(await acorns(u)).toBe(500 - BALCONY_BUILD_COST);
    expect(await built(u)).toBe(true);
    // 집 정보에도 balconyBuilt 가 들어 있다
    const h = await homes.getOrCreateHome(u);
    expect(h.ok && h.home.balconyBuilt).toBe(true);
    // 이미 있으면 아무것도 안 바뀐다
    expect(await farm.buildBalcony(u, randomUUID(), BALCONY_BUILD_COST)).toEqual({ ok: false, code: 'already_built' });
    expect(await acorns(u)).toBe(500 - BALCONY_BUILD_COST);
  });

  it('도토리가 모자라면 아무것도 바뀌지 않는다', async () => {
    const u = await newOwner(BALCONY_BUILD_COST - 1);
    expect(await farm.buildBalcony(u, randomUUID(), BALCONY_BUILD_COST)).toEqual({ ok: false, code: 'not_enough' });
    expect(await acorns(u)).toBe(BALCONY_BUILD_COST - 1);
    expect(await built(u)).toBe(false);
    expect(await events(u)).toBe(0);
  });

  it('같은 요청 id 를 두 번 보내도 한 번만 처리된다', async () => {
    const u = await newOwner(1000);
    const id = randomUUID();
    expect((await farm.buildBalcony(u, id, BALCONY_BUILD_COST)).ok).toBe(true);
    expect(await farm.buildBalcony(u, id, BALCONY_BUILD_COST)).toMatchObject({ ok: true, duplicate: true });
    expect(await acorns(u)).toBe(1000 - BALCONY_BUILD_COST);
  });

  it('집이 없는 사용자·터무니없는 값은 거절', async () => {
    const u = (await auth.createUser(`nohome${++n}@test.local`, 'password-1234', '집없음')).userId;
    expect(await farm.buildBalcony(u, randomUUID(), BALCONY_BUILD_COST)).toEqual({ ok: false, code: 'no_home' });
    const o = await newOwner(500);
    expect(await farm.buildBalcony(o, randomUUID(), -5)).toEqual({ ok: false, code: 'bad_request' });
    expect(await acorns(o)).toBe(500);
  });
});

describe('심기·물 주기·거두기', () => {
  it('발코니가 없으면 심을 수 없다 (씨앗은 그대로)', async () => {
    const u = await newOwner();
    await give(u, 'flower_seed', 2);
    expect(await farm.plant(u, randomUUID(), 'hp-0', 'flower_seed', 'sunflower', now())).toEqual({ ok: false, code: 'no_balcony' });
    expect(await qty(u, 'flower_seed')).toBe(2);
  });

  it('심으면 씨앗 1개가 줄고 칸이 생긴다. 씨앗이 없으면 거절', async () => {
    const u = await newOwner();
    await give(u, 'flower_seed', 2);
    await farm.buildBalcony(u, randomUUID(), BALCONY_BUILD_COST);
    const r = await farm.plant(u, randomUUID(), 'hp-0', 'flower_seed', 'sunflower', now());
    expect(r).toMatchObject({ ok: true, plot: { plotId: 'hp-0', seedId: 'flower_seed', cropId: 'sunflower', waterCount: 0, wateredAt: 0 } });
    expect(await qty(u, 'flower_seed')).toBe(1);
    expect(await farm.plant(u, randomUUID(), 'hp-0', 'flower_seed', 'sunflower', now())).toEqual({ ok: false, code: 'occupied' });
    expect(await qty(u, 'flower_seed')).toBe(1);
    expect(await farm.plant(u, randomUUID(), 'hp-1', 'peach_seed', 'peach', now())).toEqual({ ok: false, code: 'no_seed' });
    expect(await plotCount(u)).toBe(1);
    expect(await farm.plant(u, randomUUID(), 'hp-10', 'flower_seed', 'sunflower', now())).toEqual({ ok: false, code: 'bad_request' });
  });

  it('물 두 번 → 자란 뒤에만 거둔다 (DB 시각). 자라기 전에는 거절', async () => {
    const u = await newOwner();
    await ready(u);
    const reward = harvestReward('flower_seed', () => 0.9);
    expect(await farm.harvest(u, randomUUID(), 'hp-0', reward, HOME_GROW_MS)).toEqual({ ok: false, code: 'not_ready' });
    expect((await farm.water(u, randomUUID(), 'hp-0', HOME_GROW_MS, now())).ok).toBe(true);
    // 첫 물 직후에는 두 번째 물을 줄 수 없다 (아직 자라는 중)
    expect(await farm.water(u, randomUUID(), 'hp-0', HOME_GROW_MS, now())).toMatchObject({ ok: false, code: 'not_thirsty' });
    await age(u, 'hp-0', HOME_GROW_MS + 1000);
    const second = await farm.water(u, randomUUID(), 'hp-0', HOME_GROW_MS, now());
    expect(second).toMatchObject({ ok: true, plot: { waterCount: 2 } });
    expect(await farm.harvest(u, randomUUID(), 'hp-0', reward, HOME_GROW_MS)).toEqual({ ok: false, code: 'not_ready' });
    expect(await plotCount(u)).toBe(1);
    await age(u, 'hp-0', HOME_GROW_MS + 1000);
    const before = await acorns(u);
    const h = await farm.harvest(u, randomUUID(), 'hp-0', reward, HOME_GROW_MS);
    expect(h).toMatchObject({ ok: true, reward });
    expect(await plotCount(u)).toBe(0);
    expect(await acorns(u)).toBe(before + reward.currency);
    expect(await qty(u, 'sunflower')).toBe(2);
    const col = await pg.query('select 1 from public.collection_entries where user_id = $1 and item_id = $2', [u, 'sunflower']);
    expect(col.rows).toHaveLength(1);
  });

  it('같은 요청 id 로 거두기를 두 번 보내도 보상은 한 번만', async () => {
    const u = await newOwner();
    await ready(u);
    await farm.water(u, randomUUID(), 'hp-0', HOME_GROW_MS, now());
    await age(u, 'hp-0', HOME_GROW_MS + 1000);
    await farm.water(u, randomUUID(), 'hp-0', HOME_GROW_MS, now());
    await age(u, 'hp-0', HOME_GROW_MS + 1000);
    const reward = harvestReward('flower_seed', () => 0.9);
    const id = randomUUID();
    const before = await acorns(u);
    expect((await farm.harvest(u, id, 'hp-0', reward, HOME_GROW_MS)).ok).toBe(true);
    expect(await farm.harvest(u, id, 'hp-0', reward, HOME_GROW_MS)).toMatchObject({ ok: true, duplicate: true });
    expect(await acorns(u)).toBe(before + reward.currency);
  });

  it('남의 집·빈 칸·터무니없는 보상은 거절 — 아무것도 바뀌지 않는다', async () => {
    const a = await newOwner();
    const b = await newOwner();
    await ready(a);
    await farm.water(a, randomUUID(), 'hp-0', HOME_GROW_MS, now());
    // b 는 자기 집 칸만 건드린다: a 의 hp-0 은 b 에게 빈 칸
    expect(await farm.water(b, randomUUID(), 'hp-0', HOME_GROW_MS, now())).toEqual({ ok: false, code: 'empty' });
    expect(await farm.harvest(b, randomUUID(), 'hp-0', { items: [], currency: 1 }, HOME_GROW_MS)).toEqual({ ok: false, code: 'empty' });
    await age(a, 'hp-0', HOME_GROW_MS + 1000);
    expect(await farm.harvest(a, randomUUID(), 'hp-0', { items: [], currency: 9999 }, HOME_GROW_MS)).toEqual({ ok: false, code: 'bad_reward' });
    expect(await farm.harvest(a, randomUUID(), 'hp-0', { items: [{ itemId: 'Bad Item' as never, quantity: 1 }], currency: 0 }, HOME_GROW_MS)).toEqual({ ok: false, code: 'bad_reward' });
    expect(await plotCount(a)).toBe(1);
  });

  it('밭 읽기: 칸 상태와 물 준 시각(서버 시계 기준)', async () => {
    const u = await newOwner();
    await ready(u, 'hp-2');
    await farm.water(u, randomUUID(), 'hp-2', HOME_GROW_MS, now());
    const r = await farm.plots(u, 1_000_000);
    expect(r.ok && r.balconyBuilt).toBe(true);
    if (r.ok) {
      expect(r.plots).toHaveLength(1);
      expect(r.plots[0]).toMatchObject({ plotId: 'hp-2', waterCount: 1 });
      expect(r.plots[0].wateredAt).toBeLessThanOrEqual(1_000_000);
      expect(r.plots[0].wateredAt).toBeGreaterThan(1_000_000 - 5000);
    }
  });

  it('마을 공용 텃밭(garden_plots)과 서로 영향이 없다', async () => {
    const u = await newOwner();
    const before = (await pg.query<{ c: number }>('select count(*)::int as c from public.garden_plots')).rows[0].c;
    await ready(u);
    const after = (await pg.query<{ c: number }>('select count(*)::int as c from public.garden_plots')).rows[0].c;
    expect(after).toBe(before);
  });
});

describe('권한', () => {
  it('브라우저 역할(anon·authenticated)은 새 표·함수에 접근할 수 없고 service_role 만 함수를 실행한다', async () => {
    for (const fn of ['lf_home_build_balcony', 'lf_home_plots', 'lf_home_plot_plant', 'lf_home_plot_water', 'lf_home_plot_harvest']) {
      const r = await pg.query<{ server: boolean; browser: boolean }>(
        `select has_function_privilege('service_role', p.oid, 'execute') as server,
                (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute')) as browser
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = $1`,
        [fn],
      );
      expect(r.rows, fn).toHaveLength(1);
      expect(r.rows[0], fn).toEqual({ server: true, browser: false });
    }
    for (const role of ['anon', 'authenticated']) {
      for (const table of ['home_plots', 'home_farm_events']) {
        await expect(
          pg.transaction(async (tx) => {
            await tx.exec(`set local role ${role}`);
            return tx.query(`select * from public.${table}`);
          }),
        ).rejects.toThrow();
      }
    }
  });
});
