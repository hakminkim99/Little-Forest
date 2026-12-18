/**
 * 업데이트 21-A 발코니 꾸미기·밭 늘리기·친구 대신 물 주기 DB — 로컬 PGlite 에서 실제 마이그레이션 SQL 을 그대로 실행해 확인한다.
 */
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import {
  BALCONY_BUILD_COST,
  BALCONY_ITEMS,
  HOME_EXPAND_COSTS,
  HOME_GROW_MS,
  HOME_HELP_DAILY_MAX,
  HOME_HELP_REWARD,
  HOME_HELP_REWARD_DAILY_MAX,
} from '@little-forest/shared';
import { openLocalDatabase } from './pgliteDb';
import { createLocalAuth, type LocalAuth } from '../dev/localAuth';
import { homeRepo, type HomeRepo } from './homeRepo';
import { homeFarmRepo, type HomeFarmRepo } from './homeFarmRepo';

let pg: PGlite;
let auth: LocalAuth;
let homes: HomeRepo;
let farm: HomeFarmRepo;
let n = 0;

async function newUser(currency = 2000): Promise<string> {
  const u = (await auth.createUser(`deco${++n}@test.local`, 'password-1234', `정원사${n}`)).userId;
  await pg.query('insert into public.player_progress (user_id, currency) values ($1, $2) on conflict (user_id) do update set currency = $2', [u, currency]);
  return u;
}
async function newOwner(currency = 2000, build = true): Promise<string> {
  const u = await newUser(currency);
  expect((await homes.getOrCreateHome(u)).ok).toBe(true);
  if (build) {
    await pg.query('update public.player_progress set currency = currency + $2 where user_id = $1', [u, BALCONY_BUILD_COST]);
    expect((await farm.buildBalcony(u, randomUUID(), BALCONY_BUILD_COST)).ok).toBe(true);
  }
  return u;
}
const acorns = async (u: string) => (await pg.query<{ c: number }>('select currency as c from public.player_progress where user_id = $1', [u])).rows[0].c;
const give = (u: string, item: string, q: number) => pg.query('insert into public.inventory_items (user_id, item_id, quantity) values ($1, $2, $3) on conflict (user_id, item_id) do update set quantity = $3', [u, item, q]);
const home = async (u: string) => (await pg.query<{ f: string; p: number; h: boolean }>('select balcony_fence as f, balcony_plots as p, balcony_help as h from public.personal_homes where owner_id = $1', [u])).rows[0];
const itemRows = async (u: string) => (await pg.query<{ slot: number; kind: string }>('select slot, kind from public.home_balcony_items i join public.personal_homes h on h.id = i.home_id where h.owner_id = $1 order by slot', [u])).rows;
const now = () => Date.now();
const age = (u: string, plot: string, ms: number) =>
  pg.query(`update public.home_plots set watered_at = now() - make_interval(secs => $3 / 1000.0) where plot_id = $2 and home_id = (select id from public.personal_homes where owner_id = $1)`, [u, plot, ms]);
const help = (helper: string, owner: string, plot = 'hp-0', req = randomUUID()) =>
  farm.helpWater(helper, owner, req, plot, HOME_GROW_MS, HOME_HELP_REWARD, HOME_HELP_DAILY_MAX, HOME_HELP_REWARD_DAILY_MAX, now());

async function planted(u: string, plot = 'hp-0') {
  await give(u, 'flower_seed', 5);
  expect((await farm.plant(u, randomUUID(), plot, 'flower_seed', 'sunflower', now())).ok).toBe(true);
}

beforeAll(async () => {
  const local = await openLocalDatabase();
  pg = local.pg;
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  homes = homeRepo(local.db);
  farm = homeFarmRepo(local.db);
});

describe('울타리 색 (무료)', () => {
  it('발코니가 있는 집만 바꿀 수 있고 도토리는 그대로', async () => {
    const u = await newOwner(500);
    expect((await home(u)).f).toBe('cream');
    const before = await acorns(u);
    expect(await farm.setFence(u, 'mint')).toEqual({ ok: true, fence: 'mint' });
    expect((await home(u)).f).toBe('mint');
    expect(await acorns(u)).toBe(before);
    const none = await newOwner(500, false);
    expect(await farm.setFence(none, 'sky')).toEqual({ ok: false, code: 'no_balcony' });
    expect(await farm.setFence(u, 'Bad Value!')).toEqual({ ok: false, code: 'bad_request' });
  });
  it('집 정보 읽기에 새 키가 들어 있다 (옛 키는 그대로)', async () => {
    const u = await newOwner();
    const r = await farm.plots(u, now());
    expect(r).toMatchObject({ ok: true, balconyBuilt: true, plotCount: 6, fence: 'cream', help: false, items: [], plots: [] });
  });
});

describe('발코니 가구', () => {
  const pot = BALCONY_ITEMS[0];
  it('사면 도토리가 줄고 그 자리에 놓인다. 같은 요청 두 번은 한 번만', async () => {
    const u = await newOwner(500);
    const before = await acorns(u);
    const req = randomUUID();
    expect((await farm.setItem(u, req, 2, pot.id, pot.price)).ok).toBe(true);
    expect(await acorns(u)).toBe(before - pot.price);
    expect(await itemRows(u)).toEqual([{ slot: 2, kind: 'pot' }]);
    expect(await farm.setItem(u, req, 2, pot.id, pot.price)).toMatchObject({ ok: true, duplicate: true });
    expect(await acorns(u)).toBe(before - pot.price);
  });
  it('모자라면 아무것도 안 바뀌고, 찬 자리·없는 발코니는 거절', async () => {
    const poor = await newOwner(0);
    expect(await farm.setItem(poor, randomUUID(), 0, pot.id, pot.price)).toEqual({ ok: false, code: 'not_enough' });
    expect(await itemRows(poor)).toEqual([]);
    const u = await newOwner(500);
    await farm.setItem(u, randomUUID(), 1, pot.id, pot.price);
    const mid = await acorns(u);
    expect(await farm.setItem(u, randomUUID(), 1, 'lantern', 25)).toEqual({ ok: false, code: 'occupied' });
    expect(await acorns(u)).toBe(mid);
    const none = await newOwner(500, false);
    expect(await farm.setItem(none, randomUUID(), 0, pot.id, pot.price)).toEqual({ ok: false, code: 'no_balcony' });
    expect(await farm.setItem(u, randomUUID(), 9, pot.id, pot.price)).toEqual({ ok: false, code: 'bad_request' });
  });
  it('치우면 자리가 비고 도토리는 돌려주지 않는다', async () => {
    const u = await newOwner(500);
    await farm.setItem(u, randomUUID(), 0, pot.id, pot.price);
    const mid = await acorns(u);
    expect((await farm.setItem(u, randomUUID(), 0, null, null)).ok).toBe(true);
    expect(await itemRows(u)).toEqual([]);
    expect(await acorns(u)).toBe(mid);
    expect(await farm.setItem(u, randomUUID(), 0, null, null)).toEqual({ ok: false, code: 'empty' });
  });
});

describe('밭 늘리기', () => {
  it('6 → 8 → 10 한 단계씩, 도토리 차감, 같은 요청은 한 번만', async () => {
    const u = await newOwner(1000);
    const start = await acorns(u);
    const req = randomUUID();
    expect(await farm.expand(u, req, 8, HOME_EXPAND_COSTS[0])).toMatchObject({ ok: true, plotCount: 8 });
    expect(await farm.expand(u, req, 8, HOME_EXPAND_COSTS[0])).toMatchObject({ ok: true, duplicate: true });
    expect(await acorns(u)).toBe(start - HOME_EXPAND_COSTS[0]);
    expect(await farm.expand(u, randomUUID(), 8, HOME_EXPAND_COSTS[0])).toEqual({ ok: false, code: 'max_plots' });
    expect(await farm.expand(u, randomUUID(), 10, HOME_EXPAND_COSTS[1])).toMatchObject({ ok: true, plotCount: 10 });
    expect((await home(u)).p).toBe(10);
    expect(await acorns(u)).toBe(start - HOME_EXPAND_COSTS[0] - HOME_EXPAND_COSTS[1]);
    expect(await farm.expand(u, randomUUID(), 10, 1)).toEqual({ ok: false, code: 'max_plots' });
  });
  it('모자라면 아무것도 안 바뀌고, 6 에서 10 으로 건너뛸 수 없다', async () => {
    const u = await newOwner(50);
    expect(await farm.expand(u, randomUUID(), 8, HOME_EXPAND_COSTS[0])).toEqual({ ok: false, code: 'not_enough' });
    expect((await home(u)).p).toBe(6);
    expect(await acorns(u)).toBe(50 - 0);
    const rich = await newOwner(2000);
    expect(await farm.expand(rich, randomUUID(), 10, HOME_EXPAND_COSTS[1])).toEqual({ ok: false, code: 'max_plots' });
  });
  it('늘리기 전에는 hp-6 에 심을 수 없고, 늘린 뒤에는 심고 물·거두기가 된다', async () => {
    const u = await newOwner(1000);
    await give(u, 'flower_seed', 3);
    expect(await farm.plant(u, randomUUID(), 'hp-6', 'flower_seed', 'sunflower', now())).toEqual({ ok: false, code: 'locked' });
    await farm.expand(u, randomUUID(), 8, HOME_EXPAND_COSTS[0]);
    expect((await farm.plant(u, randomUUID(), 'hp-7', 'flower_seed', 'sunflower', now())).ok).toBe(true);
    expect((await farm.water(u, randomUUID(), 'hp-7', HOME_GROW_MS, now())).ok).toBe(true);
    expect(await farm.plant(u, randomUUID(), 'hp-8', 'flower_seed', 'sunflower', now())).toEqual({ ok: false, code: 'locked' });
    expect(await farm.plant(u, randomUUID(), 'hp-10', 'flower_seed', 'sunflower', now())).toEqual({ ok: false, code: 'bad_request' });
  });
});

describe('친구 대신 물 주기', () => {
  it('허용이 꺼져 있으면 거절, 켜면 손님이 물만 주고 도토리를 받는다', async () => {
    const owner = await newOwner();
    const guest = await newUser(100);
    await planted(owner);
    expect(await help(guest, owner)).toEqual({ ok: false, code: 'help_off' });
    expect(await farm.setHelp(owner, true)).toEqual({ ok: true, help: true });
    const before = await acorns(guest);
    const ownerBefore = await acorns(owner);
    const r = await help(guest, owner);
    expect(r).toMatchObject({ ok: true, rewarded: HOME_HELP_REWARD });
    if (r.ok) expect(r.plot).toMatchObject({ plotId: 'hp-0', waterCount: 1 });
    expect(await acorns(guest)).toBe(before + HOME_HELP_REWARD);
    expect(await acorns(owner)).toBe(ownerBefore);
  });
  it('주인 자신·빈 칸·물이 충분한 칸은 보상 없이 거절, 같은 요청은 한 번만', async () => {
    const owner = await newOwner();
    const guest = await newUser(0);
    await farm.setHelp(owner, true);
    await planted(owner);
    expect(await help(owner, owner)).toEqual({ ok: false, code: 'self' });
    expect(await help(guest, owner, 'hp-1')).toEqual({ ok: false, code: 'empty' });
    const req = randomUUID();
    expect((await help(guest, owner, 'hp-0', req)).ok).toBe(true);
    expect(await help(guest, owner, 'hp-0', req)).toMatchObject({ ok: true, duplicate: true });
    expect(await acorns(guest)).toBe(HOME_HELP_REWARD);
    // 방금 물을 줬으니 자라는 중 → 물이 충분하다
    expect(await help(guest, owner, 'hp-0')).toMatchObject({ ok: false, code: 'not_thirsty' });
    expect(await acorns(guest)).toBe(HOME_HELP_REWARD);
  });
  it('한 친구가 한 집에 하루 5번까지, 보상은 하루 10 까지 (넘어도 물은 줄 수 있고 도토리만 없다)', async () => {
    const owner = await newOwner();
    const guest = await newUser(0);
    await farm.setHelp(owner, true);
    await give(owner, 'flower_seed', 20);
    for (let i = 0; i < 6; i++) await farm.plant(owner, randomUUID(), `hp-${i}`, 'flower_seed', 'sunflower', now());
    for (let i = 0; i < HOME_HELP_DAILY_MAX; i++) expect((await help(guest, owner, `hp-${i}`)).ok).toBe(true);
    expect(await acorns(guest)).toBe(HOME_HELP_DAILY_MAX * HOME_HELP_REWARD);
    expect(await help(guest, owner, 'hp-5')).toEqual({ ok: false, code: 'help_full' });
    // 다른 집에서는 아직 보상 한도(10)가 찼으므로 물은 주지만 도토리는 없다
    const owner2 = await newOwner();
    await farm.setHelp(owner2, true);
    await planted(owner2);
    const r = await help(guest, owner2);
    expect(r).toMatchObject({ ok: true, rewarded: 0 });
    expect(await acorns(guest)).toBe(HOME_HELP_REWARD_DAILY_MAX);
  });
  it('날짜가 바뀌면 한도가 새로 시작한다', async () => {
    const owner = await newOwner();
    const guest = await newUser(0);
    await farm.setHelp(owner, true);
    await give(owner, 'flower_seed', 20);
    for (let i = 0; i < 6; i++) await farm.plant(owner, randomUUID(), `hp-${i}`, 'flower_seed', 'sunflower', now());
    for (let i = 0; i < HOME_HELP_DAILY_MAX; i++) await help(guest, owner, `hp-${i}`);
    expect(await help(guest, owner, 'hp-5')).toMatchObject({ ok: false, code: 'help_full' });
    await pg.query(`update public.home_help_daily set day = day - 1 where helper_id = $1`, [guest]);
    expect((await help(guest, owner, 'hp-5')).ok).toBe(true);
  });
  it('열리지 않은 칸은 도울 수 없고, 거두기·심기는 여전히 주인 함수로만', async () => {
    const owner = await newOwner();
    const guest = await newUser(0);
    await farm.setHelp(owner, true);
    expect(await help(guest, owner, 'hp-8')).toEqual({ ok: false, code: 'locked' });
    await planted(owner);
    await farm.water(owner, randomUUID(), 'hp-0', HOME_GROW_MS, now());
    await age(owner, 'hp-0', HOME_GROW_MS + 1000);
    expect((await help(guest, owner)).ok).toBe(true); // 두 번째 물
    // 손님이 거두기를 시도해도 내 집이 아니라서 자기 집(없음) 기준으로 거절
    const r = await farm.harvest(guest, randomUUID(), 'hp-0', { currency: 1, items: [] }, HOME_GROW_MS);
    expect(r.ok).toBe(false);
  });
});

describe('권한', () => {
  it('새 함수·표는 브라우저 역할이 못 쓴다', async () => {
    const r = await pg.query<{ fn: string; anon: boolean; auth: boolean; svc: boolean }>(
      `select p.proname as fn,
              has_function_privilege('anon', p.oid, 'execute') as anon,
              has_function_privilege('authenticated', p.oid, 'execute') as auth,
              has_function_privilege('service_role', p.oid, 'execute') as svc
         from pg_proc p join pg_namespace s on s.oid = p.pronamespace
        where s.nspname = 'public' and p.proname in ('lf_home_balcony_fence','lf_home_set_help','lf_home_balcony_item','lf_home_balcony_expand','lf_home_plot_water_help')`,
    );
    expect(r.rows).toHaveLength(5);
    for (const row of r.rows) expect(row).toMatchObject({ anon: false, auth: false, svc: true });
    for (const t of ['home_balcony_items', 'home_help_daily']) {
      const p = await pg.query<{ a: boolean }>(`select has_table_privilege('authenticated', 'public.${t}', 'select') as a`);
      expect(p.rows[0].a).toBe(false);
    }
  });
});
