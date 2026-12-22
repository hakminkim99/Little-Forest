/**
 * 업데이트 26-A 구리 물뿌리개 DB — 로컬 PGlite 에서 실제 마이그레이션 SQL 을 그대로 실행해 확인한다.
 * (실제 운영 Supabase 가 아니다. PGlite 는 연결이 하나라 진짜 동시 실행은 볼 수 없고, 겹쳐 온 요청이 차례로 처리된 결과를 본다)
 */
import { randomUUID } from 'node:crypto';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import {
  BALCONY_BUILD_COST,
  GARDEN_GROW_MS,
  GARDEN_HELP_DAILY_MAX,
  GARDEN_HELP_REWARD,
  HOME_GROW_MS,
  HOME_HELP_DAILY_MAX,
  HOME_HELP_REWARD,
  HOME_HELP_REWARD_DAILY_MAX,
} from '@little-forest/shared';
import { openLocalDatabase } from './pgliteDb';
import { createLocalAuth, type LocalAuth } from '../dev/localAuth';
import { activityRepo, type ActivityRepo } from './activityRepo';
import { homeRepo, type HomeRepo } from './homeRepo';
import { homeFarmRepo, type HomeFarmRepo } from './homeFarmRepo';
import { smithRepo, type SmithRepo } from './smithRepo';
import type { Db } from './db';

let pg: PGlite;
let db: Db;
let auth: LocalAuth;
let garden: ActivityRepo;
let homes: HomeRepo;
let farm: HomeFarmRepo;
let smith: SmithRepo;
let villageId = '';
let n = 0;

async function newPlayer(opts: { can?: boolean; bag?: Record<string, number> } = {}): Promise<string> {
  const u = (await auth.createUser(`can${++n}@test.local`, 'password-1234', `물지기${n}`)).userId;
  await pg.query('insert into public.village_members (village_id, user_id) values ($1, $2)', [villageId, u]);
  await pg.query('insert into public.player_progress (user_id, currency) values ($1, 0)', [u]);
  for (const [item, q] of Object.entries(opts.bag ?? {})) {
    await pg.query('insert into public.inventory_items (user_id, item_id, quantity) values ($1, $2, $3)', [u, item, q]);
  }
  if (opts.can) await pg.query(`insert into public.player_tools (user_id, tool_id) values ($1, 'copper_watering_can')`, [u]);
  return u;
}
const acorns = async (u: string) => (await pg.query<{ c: number }>('select currency as c from public.player_progress where user_id = $1', [u])).rows[0].c;
const qty = async (u: string, item: string) =>
  (await pg.query<{ q: number }>('select quantity as q from public.inventory_items where user_id = $1 and item_id = $2', [u, item])).rows[0]?.q ?? 0;

// 마을 텃밭
const plant = (u: string, plot: string, water = 0) =>
  pg.query(
    `insert into public.garden_plots (village_id, plot_id, planted_by, flower_id, water_count, watered_at) values ($1, $2, $3, 'sunflower', $4, case when $4 > 0 then now() end)`,
    [villageId, plot, u, water],
  );
const waters = async (...plots: string[]) => {
  const rows = (await pg.query<{ plot_id: string; w: number }>('select plot_id, water_count as w from public.garden_plots where village_id = $1', [villageId])).rows;
  return plots.map((p) => rows.find((r) => r.plot_id === p)?.w ?? null);
};
const helps = async (u: string) =>
  (await pg.query<{ helps: number; rewarded: number }>('select helps, rewarded from public.garden_help_daily where helper_id = $1', [u])).rows[0] ?? { helps: 0, rewarded: 0 };
const pair = (u: string, plot: string, neighbor: string) => garden.gardenWaterPair(u, villageId, plot, neighbor, GARDEN_GROW_MS);

// 발코니
async function newOwner(can = false, help = false): Promise<string> {
  const u = await newPlayer({ can });
  await pg.query('update public.player_progress set currency = $2 where user_id = $1', [u, BALCONY_BUILD_COST]);
  expect((await homes.getOrCreateHome(u)).ok).toBe(true);
  expect((await farm.buildBalcony(u, randomUUID(), BALCONY_BUILD_COST)).ok).toBe(true);
  if (help) expect((await farm.setHelp(u, true)).ok).toBe(true);
  return u;
}
async function plantHome(u: string, ...plots: string[]) {
  for (const p of plots) {
    await pg.query(`insert into public.home_plots (home_id, plot_id, seed_id, crop_id) select id, $2, 'flower_seed', 'sunflower' from public.personal_homes where owner_id = $1`, [u, p]);
  }
}
const homeWaters = async (u: string, ...plots: string[]) => {
  const rows = (await pg.query<{ plot_id: string; w: number }>('select plot_id, water_count as w from public.home_plots p join public.personal_homes h on h.id = p.home_id where h.owner_id = $1', [u])).rows;
  return plots.map((p) => rows.find((r) => r.plot_id === p)?.w ?? null);
};
const homeHelps = async (u: string) =>
  (await pg.query<{ helps: number; rewarded: number }>('select coalesce(sum(helps), 0)::int as helps, coalesce(sum(rewarded), 0)::int as rewarded from public.home_help_daily where helper_id = $1', [u])).rows[0];
const ownPair = (u: string, plot: string, neighbor: string, req = randomUUID()) => farm.waterPair(u, req, plot, neighbor, HOME_GROW_MS, Date.now());
const helpPair = (helper: string, owner: string, plot: string, neighbor: string, req = randomUUID()) =>
  farm.helpWaterPair(helper, owner, req, plot, neighbor, HOME_GROW_MS, HOME_HELP_REWARD, HOME_HELP_DAILY_MAX, HOME_HELP_REWARD_DAILY_MAX, Date.now());

beforeAll(async () => {
  const local = await openLocalDatabase();
  pg = local.pg;
  db = local.db;
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  garden = activityRepo(db);
  homes = homeRepo(db);
  farm = homeFarmRepo(db);
  smith = smithRepo(db);
  const owner = (await auth.createUser('can-owner@test.local', 'password-1234', '촌장')).userId;
  villageId = (await pg.query<{ id: string }>(`insert into public.villages (name, owner_id) values ('물뿌리개 마을', $1) returning id`, [owner])).rows[0].id;
});
beforeEach(async () => {
  await pg.exec('delete from public.garden_plots');
});

describe('물뿌리개 만들기 (기존 lf_smith_make)', () => {
  it('재료가 줄고 도구가 생긴다. 같은 요청은 한 번만, 두 번째 만들기는 거절', async () => {
    const u = await newPlayer({ bag: { copper_ore: 17, branch: 9, silver_coin: 21 } });
    const req = randomUUID();
    expect(await smith.make(u, villageId, req, 'copper_watering_can')).toMatchObject({ ok: true, kind: 'tool', equipment: { tools: ['copper_watering_can'] } });
    expect(await smith.make(u, villageId, req, 'copper_watering_can')).toMatchObject({ ok: true, duplicate: true });
    expect(await smith.make(u, villageId, randomUUID(), 'copper_watering_can')).toEqual({ ok: false, code: 'already_have' });
    expect([await qty(u, 'copper_ore'), await qty(u, 'branch'), await qty(u, 'silver_coin')]).toEqual([9, 5, 11]);
  });

  it('재료가 하나라도 모자라면 그대로', async () => {
    const u = await newPlayer({ bag: { copper_ore: 8, branch: 3, silver_coin: 10 } });
    expect(await smith.make(u, villageId, randomUUID(), 'copper_watering_can')).toEqual({ ok: false, code: 'not_enough_items' });
    expect([await qty(u, 'copper_ore'), await qty(u, 'branch'), await qty(u, 'silver_coin')]).toEqual([8, 3, 10]);
  });
});

describe('마을 텃밭 두 칸 (lf_garden_water_pair)', () => {
  it('내 칸 둘: 두 칸 모두 물, 보상 없음', async () => {
    const u = await newPlayer({ can: true });
    await plant(u, 'plot-0');
    await plant(u, 'plot-1');
    expect(await pair(u, 'plot-0', 'plot-1')).toMatchObject({ ok: true, rewarded: 0, plot: { plotId: 'plot-0', waterCount: 1 }, neighbor: { plotId: 'plot-1', waterCount: 1 } });
    expect(await waters('plot-0', 'plot-1')).toEqual([1, 1]);
    expect(await helps(u)).toMatchObject({ helps: 0 });
  });

  it('물뿌리개가 없으면 옆 칸을 넘겨도 고른 칸만', async () => {
    const u = await newPlayer();
    await plant(u, 'plot-0');
    await plant(u, 'plot-1');
    expect(await pair(u, 'plot-0', 'plot-1')).toMatchObject({ ok: true, neighbor: null });
    expect(await waters('plot-0', 'plot-1')).toEqual([1, 0]);
  });

  it.each([
    ['남의 칸 + 남의 칸', false, false],
    ['남의 칸 + 내 칸', false, true],
    ['내 칸 + 남의 칸', true, false],
  ])('%s: 보상과 하루 횟수는 한 번', async (_name, mineMain, mineSide) => {
    const u = await newPlayer({ can: true });
    const friend = await newPlayer();
    await plant(mineMain ? u : friend, 'plot-6');
    await plant(mineSide ? u : friend, 'plot-7');
    const r = await pair(u, 'plot-6', 'plot-7');
    expect(r).toMatchObject({ ok: true, rewarded: GARDEN_HELP_REWARD, neighbor: { plotId: 'plot-7' }, progress: { currency: GARDEN_HELP_REWARD } });
    expect(await waters('plot-6', 'plot-7')).toEqual([1, 1]);
    expect(await acorns(u)).toBe(GARDEN_HELP_REWARD);
    expect(await helps(u)).toEqual({ helps: 1, rewarded: GARDEN_HELP_REWARD });
  });

  it('하루 한도를 넘으면 물만 주고 보상은 없다 (고른 칸·옆 칸 어느 쪽이 남의 칸이든)', async () => {
    const u = await newPlayer({ can: true });
    const friend = await newPlayer();
    for (let i = 0; i < GARDEN_HELP_DAILY_MAX + 2; i++) {
      await pg.exec('delete from public.garden_plots');
      await plant(i % 2 ? u : friend, 'plot-0');
      await plant(friend, 'plot-1');
      const r = await pair(u, 'plot-0', 'plot-1');
      expect(r, `${i}`).toMatchObject({ ok: true, rewarded: i < GARDEN_HELP_DAILY_MAX ? GARDEN_HELP_REWARD : 0 });
      expect(await waters('plot-0', 'plot-1')).toEqual([1, 1]);
    }
    expect(await acorns(u)).toBe(GARDEN_HELP_DAILY_MAX * GARDEN_HELP_REWARD);
    expect((await helps(u)).helps).toBe(GARDEN_HELP_DAILY_MAX);
  });

  it('옆 칸이 이미 젖었거나, 비었거나, 다른 밭이거나, 같은 칸이거나, 이상한 이름이면 고른 칸만', async () => {
    const u = await newPlayer({ can: true });
    for (const neighbor of ['plot-1', 'plot-2', 'plot-6', 'plot-0', 'plot-abc', '', 'plot-999']) {
      await pg.exec('delete from public.garden_plots');
      await plant(u, 'plot-0');
      await plant(u, 'plot-1', 1);
      await plant(u, 'plot-6');
      expect(await pair(u, 'plot-0', neighbor), neighbor).toMatchObject({ ok: true, neighbor: null });
      expect(await waters('plot-0', 'plot-1', 'plot-6'), neighbor).toEqual([1, 1, 0]);
    }
  });

  it('고른 칸이 거절되면 (물이 충분함·빈 칸·마을 사람이 아님) 옆 칸도 그대로', async () => {
    const u = await newPlayer({ can: true });
    await plant(u, 'plot-0', 1);
    await plant(u, 'plot-1');
    expect(await pair(u, 'plot-0', 'plot-1')).toMatchObject({ ok: false, code: 'not_thirsty' });
    expect(await pair(u, 'plot-2', 'plot-1')).toMatchObject({ ok: false, code: 'empty' });
    expect(await pair(u, 'plot-x', 'plot-1')).toMatchObject({ ok: false, code: 'bad_request' });
    await pg.query('delete from public.village_members where user_id = $1', [u]);
    expect(await pair(u, 'plot-1', 'plot-0')).toMatchObject({ ok: false, code: 'not_member' });
    expect(await waters('plot-0', 'plot-1')).toEqual([1, 0]);
  });

  it('두 사람이 같은 두 칸을 서로 반대로 골라 한꺼번에 요청해도 칸마다 물은 한 번, 보상도 한 사람만', async () => {
    const a = await newPlayer({ can: true });
    const b = await newPlayer({ can: true });
    const friend = await newPlayer();
    await plant(friend, 'plot-3');
    await plant(friend, 'plot-4');
    const rs = await Promise.all([pair(a, 'plot-3', 'plot-4'), pair(b, 'plot-4', 'plot-3')]);
    expect(rs.filter((r) => r.ok)).toHaveLength(1);
    expect(rs.find((r) => !r.ok)).toMatchObject({ code: 'not_thirsty' });
    expect(await waters('plot-3', 'plot-4')).toEqual([1, 1]);
    expect((await acorns(a)) + (await acorns(b))).toBe(GARDEN_HELP_REWARD);
  });
});

describe('발코니 두 칸: 주인 (lf_home_plot_water_pair)', () => {
  it('두 칸 모두 물. 같은 요청이 다시 오면 물은 더 주지 않고 같은 결과', async () => {
    const u = await newOwner(true);
    await plantHome(u, 'hp-0', 'hp-3');
    const req = randomUUID();
    const first = await ownPair(u, 'hp-0', 'hp-3', req);
    expect(first).toMatchObject({ ok: true, plot: { plotId: 'hp-0', waterCount: 1 }, neighbor: { plotId: 'hp-3', waterCount: 1 } });
    // 다시 목마르게 만들어도 같은 요청이면 그대로
    await pg.query(`update public.home_plots set watered_at = now() - interval '1 day'`);
    expect(await ownPair(u, 'hp-0', 'hp-3', req)).toMatchObject({ ok: true, duplicate: true, plot: { plotId: 'hp-0', waterCount: 1 }, neighbor: { plotId: 'hp-3', waterCount: 1 } });
    expect(await homeWaters(u, 'hp-0', 'hp-3')).toEqual([1, 1]);
  });

  it('물뿌리개가 없으면 고른 칸만. 옆 칸이 비었거나 안 열렸거나 이상하면 고른 칸만', async () => {
    const plain = await newOwner(false);
    await plantHome(plain, 'hp-0', 'hp-3');
    const r = await ownPair(plain, 'hp-0', 'hp-3');
    expect(r.ok && r.neighbor).toBeUndefined();
    expect(await homeWaters(plain, 'hp-0', 'hp-3')).toEqual([1, 0]);

    const u = await newOwner(true);
    await plantHome(u, 'hp-0', 'hp-1', 'hp-2', 'hp-3', 'hp-6');
    const tries: [string, string][] = [['hp-0', 'hp-5'], ['hp-1', 'hp-6'], ['hp-2', 'hp-2'], ['hp-3', 'nope']];
    for (const [plot, neighbor] of tries) {
      const got = await ownPair(u, plot, neighbor);
      expect(got, `${plot} ${neighbor}`).toMatchObject({ ok: true });
      expect(got.ok && got.neighbor, `${plot} ${neighbor}`).toBeUndefined();
    }
    expect(await homeWaters(u, 'hp-0', 'hp-1', 'hp-2', 'hp-3', 'hp-6')).toEqual([1, 1, 1, 1, 0]);
  });

  it('고른 칸에 물이 충분하면 거절하고 옆 칸도 그대로', async () => {
    const u = await newOwner(true);
    await plantHome(u, 'hp-0');
    expect((await farm.water(u, randomUUID(), 'hp-0', HOME_GROW_MS, Date.now())).ok).toBe(true);
    await plantHome(u, 'hp-3');
    expect(await ownPair(u, 'hp-0', 'hp-3')).toEqual({ ok: false, code: 'not_thirsty' });
    expect(await homeWaters(u, 'hp-0', 'hp-3')).toEqual([1, 0]);
  });
});

describe('발코니 두 칸: 친구가 대신 (lf_home_plot_water_help_pair)', () => {
  it('두 칸 모두 물, 보상·횟수는 한 번. 같은 요청이 다시 와도 늘지 않는다', async () => {
    const owner = await newOwner(false, true);
    const guest = await newPlayer({ can: true });
    await plantHome(owner, 'hp-0', 'hp-3');
    const req = randomUUID();
    expect(await helpPair(guest, owner, 'hp-0', 'hp-3', req)).toMatchObject({ ok: true, rewarded: HOME_HELP_REWARD, neighbor: { plotId: 'hp-3', waterCount: 1 } });
    expect(await helpPair(guest, owner, 'hp-0', 'hp-3', req)).toMatchObject({ ok: true, duplicate: true, rewarded: HOME_HELP_REWARD, neighbor: { plotId: 'hp-3' } });
    expect(await homeWaters(owner, 'hp-0', 'hp-3')).toEqual([1, 1]);
    expect(await acorns(guest)).toBe(HOME_HELP_REWARD);
    expect(await homeHelps(guest)).toEqual({ helps: 1, rewarded: HOME_HELP_REWARD });
  });

  it('주인만 물뿌리개가 있고 손님은 없으면 고른 칸만', async () => {
    const owner = await newOwner(true, true);
    const guest = await newPlayer();
    await plantHome(owner, 'hp-0', 'hp-3');
    const r = await helpPair(guest, owner, 'hp-0', 'hp-3');
    expect(r.ok && r.neighbor).toBeUndefined();
    expect(await homeWaters(owner, 'hp-0', 'hp-3')).toEqual([1, 0]);
  });

  it('허용이 꺼져 있거나 오늘 횟수를 다 썼으면 두 칸 모두 그대로', async () => {
    const owner = await newOwner(false, false);
    const guest = await newPlayer({ can: true });
    await plantHome(owner, 'hp-0', 'hp-3');
    expect(await helpPair(guest, owner, 'hp-0', 'hp-3')).toEqual({ ok: false, code: 'help_off' });
    await farm.setHelp(owner, true);
    await pg.query(
      `insert into public.home_help_daily (helper_id, home_id, day, helps, rewarded) select $1, id, public.lf_daily_today(), $3, 0 from public.personal_homes where owner_id = $2`,
      [guest, owner, HOME_HELP_DAILY_MAX],
    );
    expect(await helpPair(guest, owner, 'hp-0', 'hp-3')).toEqual({ ok: false, code: 'help_full' });
    expect(await homeWaters(owner, 'hp-0', 'hp-3')).toEqual([0, 0]);
    expect(await acorns(guest)).toBe(0);
  });

  it('주인과 손님이 같은 두 칸을 한꺼번에 요청해도 칸마다 물은 한 번', async () => {
    const owner = await newOwner(true, true);
    const guest = await newPlayer({ can: true });
    await plantHome(owner, 'hp-1', 'hp-4');
    const rs = await Promise.all([ownPair(owner, 'hp-1', 'hp-4'), helpPair(guest, owner, 'hp-4', 'hp-1')]);
    expect(rs.filter((r) => r.ok)).toHaveLength(1);
    expect(await homeWaters(owner, 'hp-1', 'hp-4')).toEqual([1, 1]);
  });
});

describe('권한', () => {
  it('게임 서버(service_role)만 부를 수 있다. 안에서만 쓰는 함수는 아무도 못 부른다', async () => {
    const { rows } = await pg.query<{ name: string; service: boolean; anon: boolean; user: boolean }>(
      `select p.proname as name, has_function_privilege('service_role', p.oid, 'execute') as service,
              has_function_privilege('anon', p.oid, 'execute') as anon, has_function_privilege('authenticated', p.oid, 'execute') as user
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname in ('lf_garden_water_pair', 'lf_home_plot_water_pair', 'lf_home_plot_water_help_pair', 'lf_home_plot_water_side')
        order by p.proname`,
    );
    expect(rows).toEqual([
      { name: 'lf_garden_water_pair', service: true, anon: false, user: false },
      { name: 'lf_home_plot_water_help_pair', service: true, anon: false, user: false },
      { name: 'lf_home_plot_water_pair', service: true, anon: false, user: false },
      { name: 'lf_home_plot_water_side', service: false, anon: false, user: false },
    ]);
  });
});
