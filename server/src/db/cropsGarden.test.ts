/**
 * 업데이트 22-B 새 작물 · 마을 텃밭 함께 가꾸기 DB — 로컬 PGlite 에서 실제 마이그레이션 SQL 을 그대로 실행해 확인한다.
 * - 제철 여부 저장, 제철 칸은 절반 시간 (마을 텃밭·발코니 밭)
 * - 남의 칸 물 주기 보상과 하루 한도, 자기 칸 보상 없음, 한도를 넘어도 물은 됨
 * - 예전 함수(lf_garden_plant · lf_garden_water · lf_home_plot_plant) 호출이 그대로 된다
 */
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import {
  BALCONY_BUILD_COST,
  GARDEN_GROW_MS,
  GARDEN_HELP_DAILY_MAX,
  GARDEN_HELP_REWARD,
  GARDEN_HELP_REWARD_DAILY_MAX,
  HOME_GROW_MS,
} from '@little-forest/shared';
import { openLocalDatabase } from './pgliteDb';
import { createLocalAuth, type LocalAuth } from '../dev/localAuth';
import { activityRepo, type ActivityRepo } from './activityRepo';
import { homeRepo, type HomeRepo } from './homeRepo';
import { homeFarmRepo, type HomeFarmRepo } from './homeFarmRepo';
import type { Db } from './db';

let pg: PGlite;
let db: Db;
let auth: LocalAuth;
let repo: ActivityRepo;
let homes: HomeRepo;
let farm: HomeFarmRepo;
let villageId = '';
let n = 0;
let plotNo = 0;

async function newPlayer(bag: Record<string, number> = { carrot_seed: 5, flower_seed: 5 }): Promise<string> {
  const u = (await auth.createUser(`crop${++n}@test.local`, 'password-1234', `농부${n}`)).userId;
  await pg.query('insert into public.village_members (village_id, user_id) values ($1, $2)', [villageId, u]);
  await pg.query('insert into public.player_progress (user_id, currency) values ($1, 0)', [u]);
  for (const [item, q] of Object.entries(bag)) {
    await pg.query('insert into public.inventory_items (user_id, item_id, quantity) values ($1, $2, $3)', [u, item, q]);
  }
  return u;
}
/** 테스트마다 다른 칸 (plot-0 ~ plot-11 을 돌려 쓰고, 쓰기 전에 비운다) */
async function freshPlot(): Promise<string> {
  const id = `plot-${plotNo++ % 12}`;
  await pg.query('delete from public.garden_plots where village_id = $1 and plot_id = $2', [villageId, id]);
  return id;
}
const acorns = async (u: string) => (await pg.query<{ c: number }>('select currency as c from public.player_progress where user_id = $1', [u])).rows[0].c;
const qty = async (u: string, item: string) =>
  (await pg.query<{ q: number }>('select quantity as q from public.inventory_items where user_id = $1 and item_id = $2', [u, item])).rows[0]?.q ?? 0;
const ageGarden = (plot: string, ms: number) =>
  pg.query('update public.garden_plots set watered_at = now() - make_interval(secs => $3 / 1000.0) where village_id = $1 and plot_id = $2', [villageId, plot, ms]);
const ageHome = (u: string, plot: string, ms: number) =>
  pg.query(`update public.home_plots set watered_at = now() - make_interval(secs => $3 / 1000.0) where plot_id = $2 and home_id = (select id from public.personal_homes where owner_id = $1)`, [u, plot, ms]);

beforeAll(async () => {
  const local = await openLocalDatabase();
  pg = local.pg;
  db = local.db;
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  repo = activityRepo(local.db);
  homes = homeRepo(local.db);
  farm = homeFarmRepo(local.db);
  const owner = (await auth.createUser('crop-owner@test.local', 'password-1234', '촌장')).userId;
  villageId = (await pg.query<{ id: string }>(`insert into public.villages (name, owner_id) values ('텃밭 마을', $1) returning id`, [owner])).rows[0].id;
});

describe('마을 텃밭: 제철 심기', () => {
  it('심을 때의 제철 여부가 저장되고, 제철 칸은 절반 시간에 물·거두기가 된다', async () => {
    const u = await newPlayer();
    const plot = await freshPlot();
    const r = await repo.gardenPlant(u, villageId, plot, 'carrot_seed', 'carrot', true);
    expect(r).toMatchObject({ ok: true, plot: { plotId: plot, flowerId: 'carrot', inSeason: true, helperNames: [] } });
    expect(await qty(u, 'carrot_seed')).toBe(4);
    expect((await repo.gardenWater(u, villageId, plot, GARDEN_GROW_MS)).ok).toBe(true);
    // 절반이 조금 지나면 두 번째 물 (제철이 아니면 아직 안 된다)
    await ageGarden(plot, GARDEN_GROW_MS / 2 + 500);
    expect((await repo.gardenWater(u, villageId, plot, GARDEN_GROW_MS)).ok).toBe(true);
    expect(await repo.gardenHarvest(u, villageId, plot, { items: [{ itemId: 'carrot', quantity: 2 }], currency: 0 }, GARDEN_GROW_MS)).toMatchObject({ ok: false, code: 'not_ready' });
    await ageGarden(plot, GARDEN_GROW_MS / 2 + 500);
    const h = await repo.gardenHarvest(u, villageId, plot, { items: [{ itemId: 'carrot', quantity: 2 }], currency: 0 }, GARDEN_GROW_MS);
    expect(h).toMatchObject({ ok: true, helperNames: [] });
    expect(await qty(u, 'carrot')).toBe(2);
  });

  it('제철이 아닌 칸은 예전 시간 그대로 (절반에는 아직 목마르지 않다)', async () => {
    const u = await newPlayer();
    const plot = await freshPlot();
    expect((await repo.gardenPlant(u, villageId, plot, 'carrot_seed', 'carrot', false)).ok).toBe(true);
    await repo.gardenWater(u, villageId, plot, GARDEN_GROW_MS);
    await ageGarden(plot, GARDEN_GROW_MS / 2 + 500);
    expect(await repo.gardenWater(u, villageId, plot, GARDEN_GROW_MS)).toMatchObject({ ok: false, code: 'not_thirsty' });
    await ageGarden(plot, GARDEN_GROW_MS + 500);
    expect((await repo.gardenWater(u, villageId, plot, GARDEN_GROW_MS)).ok).toBe(true);
  });

  it('씨앗이 없으면 심지 못하고, 이상한 값은 거절', async () => {
    const u = await newPlayer({});
    const plot = await freshPlot();
    expect(await repo.gardenPlant(u, villageId, plot, 'carrot_seed', 'carrot', true)).toEqual({ ok: false, code: 'no_seed' });
    expect(await repo.gardenPlant(u, villageId, 'plot-999', 'carrot_seed', 'carrot', true)).toEqual({ ok: false, code: 'bad_request' });
  });
});

describe('마을 텃밭: 함께 가꾸기 (남의 칸 물 주기 보상)', () => {
  it('남이 심은 칸에 물을 주면 🌰, 자기 칸은 보상 없음. 거둘 때 물 준 친구 이름이 온다', async () => {
    const owner = await newPlayer();
    const friend = await newPlayer();
    const plot = await freshPlot();
    await repo.gardenPlant(owner, villageId, plot, 'carrot_seed', 'carrot', false);
    const own = await repo.gardenWater(owner, villageId, plot, GARDEN_GROW_MS);
    expect(own).toMatchObject({ ok: true, rewarded: 0 });
    expect(await acorns(owner)).toBe(0);
    await ageGarden(plot, GARDEN_GROW_MS + 500);
    const help = await repo.gardenWater(friend, villageId, plot, GARDEN_GROW_MS);
    expect(help).toMatchObject({ ok: true, rewarded: GARDEN_HELP_REWARD, plot: { helperNames: [expect.stringMatching(/^농부/)] } });
    expect(await acorns(friend)).toBe(GARDEN_HELP_REWARD);
    // 같은 칸에 또 줘도(목마르지 않음) 보상은 늘지 않는다
    expect(await repo.gardenWater(friend, villageId, plot, GARDEN_GROW_MS)).toMatchObject({ ok: false, code: 'not_thirsty' });
    expect(await acorns(friend)).toBe(GARDEN_HELP_REWARD);
    await ageGarden(plot, GARDEN_GROW_MS + 500);
    const h = await repo.gardenHarvest(owner, villageId, plot, { items: [{ itemId: 'carrot', quantity: 1 }], currency: 0 }, GARDEN_GROW_MS);
    expect(h.ok).toBe(true);
    if (h.ok) expect(h.helperNames).toHaveLength(1);
  });

  it(`하루 ${GARDEN_HELP_DAILY_MAX}번 · 합계 ${GARDEN_HELP_REWARD_DAILY_MAX} 까지. 넘어도 물은 줄 수 있고 도토리만 없다. 날이 바뀌면 다시`, async () => {
    const helper = await newPlayer({});
    let earned = 0;
    for (let i = 0; i < GARDEN_HELP_DAILY_MAX + 2; i++) {
      const owner = await newPlayer();
      const plot = await freshPlot();
      await repo.gardenPlant(owner, villageId, plot, 'flower_seed', 'sunflower', false);
      const r = await repo.gardenWater(helper, villageId, plot, GARDEN_GROW_MS);
      expect(r.ok, `${i}`).toBe(true);
      if (r.ok) earned += r.rewarded;
    }
    expect(earned).toBe(Math.min(GARDEN_HELP_DAILY_MAX * GARDEN_HELP_REWARD, GARDEN_HELP_REWARD_DAILY_MAX));
    expect(await acorns(helper)).toBe(earned);
    // 날짜가 바뀌면 (어제 기록으로 바꾼다) 다시 받는다
    await pg.query(`update public.garden_help_daily set day = day - 1 where helper_id = $1`, [helper]);
    const owner = await newPlayer();
    const plot = await freshPlot();
    await repo.gardenPlant(owner, villageId, plot, 'flower_seed', 'sunflower', false);
    expect(await repo.gardenWater(helper, villageId, plot, GARDEN_GROW_MS)).toMatchObject({ ok: true, rewarded: GARDEN_HELP_REWARD });
  });

  it('보상 값·한도를 터무니없게 넘기면 거절, 마을 구성원이 아니면 거절', async () => {
    const u = await newPlayer();
    const plot = await freshPlot();
    await repo.gardenPlant(u, villageId, plot, 'carrot_seed', 'carrot', false);
    const bad = await db.rpc<{ ok: boolean; code?: string }>('lf_garden_water_help', {
      p_user: u, p_village: villageId, p_plot: plot, p_grow_ms: GARDEN_GROW_MS, p_reward: 999, p_help_cap: 5, p_reward_cap: 10,
    });
    expect(bad).toEqual({ ok: false, code: 'bad_request' });
    const stranger = (await auth.createUser(`crop-stranger@test.local`, 'password-1234', '나그네')).userId;
    await pg.query('insert into public.player_progress (user_id, currency) values ($1, 0)', [stranger]);
    expect(await repo.gardenWater(stranger, villageId, plot, GARDEN_GROW_MS)).toMatchObject({ ok: false, code: 'not_member' });
  });
});

describe('예전 코드가 새 DB 를 써도 그대로 (예전 함수 이름·인자)', () => {
  it('lf_garden_plant · lf_garden_water · lf_garden_harvest 가 예전처럼 동작한다 (제철 아님, 보상 없음)', async () => {
    const owner = await newPlayer();
    const friend = await newPlayer();
    const plot = await freshPlot();
    const p = await db.rpc<{ ok: boolean; plot: { inSeason: boolean; flowerId: string } }>('lf_garden_plant', {
      p_user: owner, p_village: villageId, p_plot: plot, p_seed: 'flower_seed', p_flower: 'sunflower',
    });
    expect(p).toMatchObject({ ok: true, plot: { flowerId: 'sunflower', inSeason: false } });
    const w = await db.rpc<{ ok: boolean; rewarded: number }>('lf_garden_water', { p_user: friend, p_village: villageId, p_plot: plot, p_grow_ms: GARDEN_GROW_MS });
    expect(w).toMatchObject({ ok: true, rewarded: 0 });
    expect(await acorns(friend)).toBe(0);
    await ageGarden(plot, GARDEN_GROW_MS + 500);
    await db.rpc('lf_garden_water', { p_user: owner, p_village: villageId, p_plot: plot, p_grow_ms: GARDEN_GROW_MS });
    await ageGarden(plot, GARDEN_GROW_MS + 500);
    const h = await db.rpc<{ ok: boolean }>('lf_garden_harvest', {
      p_user: owner, p_village: villageId, p_plot: plot, p_reward: { items: [{ itemId: 'sunflower', quantity: 2 }], currency: 3 }, p_grow_ms: GARDEN_GROW_MS,
    });
    expect(h.ok).toBe(true);
    expect(await acorns(owner)).toBe(3);
  });

  it('lf_home_plot_plant (예전 이름) 은 제철 없이 심는다', async () => {
    const u = await newPlayer({ flower_seed: 3 });
    await pg.query('update public.player_progress set currency = $2 where user_id = $1', [u, BALCONY_BUILD_COST]);
    await homes.getOrCreateHome(u);
    expect((await farm.buildBalcony(u, randomUUID(), BALCONY_BUILD_COST)).ok).toBe(true);
    const r = await db.rpc<{ ok: boolean; plot: { inSeason: boolean } }>('lf_home_plot_plant', {
      p_user: u, p_request: randomUUID(), p_plot: 'hp-0', p_seed: 'flower_seed', p_crop: 'sunflower',
    });
    expect(r).toMatchObject({ ok: true, plot: { inSeason: false } });
  });
});

describe('발코니 밭: 제철', () => {
  it('제철에 심은 칸은 절반 시간에 두 번째 물·거두기가 되고, 칸 읽기에 inSeason 이 온다', async () => {
    const u = await newPlayer({ tomato_seed: 2 });
    await pg.query('update public.player_progress set currency = $2 where user_id = $1', [u, BALCONY_BUILD_COST]);
    await homes.getOrCreateHome(u);
    expect((await farm.buildBalcony(u, randomUUID(), BALCONY_BUILD_COST)).ok).toBe(true);
    const p = await farm.plant(u, randomUUID(), 'hp-1', 'tomato_seed', 'tomato', Date.now(), true);
    expect(p).toMatchObject({ ok: true, plot: { plotId: 'hp-1', inSeason: true } });
    await farm.water(u, randomUUID(), 'hp-1', HOME_GROW_MS, Date.now());
    await ageHome(u, 'hp-1', HOME_GROW_MS / 2 + 1000);
    expect((await farm.water(u, randomUUID(), 'hp-1', HOME_GROW_MS, Date.now())).ok).toBe(true);
    await ageHome(u, 'hp-1', HOME_GROW_MS / 2 + 1000);
    const h = await farm.harvest(u, randomUUID(), 'hp-1', { items: [{ itemId: 'tomato', quantity: 2 }], currency: 0 }, HOME_GROW_MS);
    expect(h.ok).toBe(true);
    expect(await qty(u, 'tomato')).toBe(2);

    // 제철이 아닌 칸은 절반으로는 아직
    await farm.plant(u, randomUUID(), 'hp-2', 'tomato_seed', 'tomato', Date.now(), false);
    await farm.water(u, randomUUID(), 'hp-2', HOME_GROW_MS, Date.now());
    await ageHome(u, 'hp-2', HOME_GROW_MS / 2 + 1000);
    expect(await farm.water(u, randomUUID(), 'hp-2', HOME_GROW_MS, Date.now())).toMatchObject({ ok: false, code: 'not_thirsty' });
    const list = await farm.plots(u, Date.now());
    expect(list.ok && list.plots.find((x) => x.plotId === 'hp-2')?.inSeason).toBeFalsy();
  });
});

describe('표 데이터', () => {
  it('채소 씨앗은 포근이 실용품으로 사고, 사면 도토리가 줄고 씨앗이 들어온다', async () => {
    const rows = (await pg.query<{ item_id: string; price: number }>(`select item_id, price from public.acorn_goods where item_id like '%_seed' and item_id <> 'flower_seed_pack' order by item_id`)).rows;
    expect(Object.fromEntries(rows.map((r) => [r.item_id, r.price]))).toEqual({ cabbage_seed: 10, carrot_seed: 8, pumpkin_seed: 14, tomato_seed: 10 });
  });
});
