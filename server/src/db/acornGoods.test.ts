/**
 * 업데이트 20-B 도토리 실용품 · 새 요리 · 비료 DB — 로컬 PGlite 에서 실제 마이그레이션 SQL 을 그대로 실행해 확인한다.
 * (실제 운영 Supabase 가 아니다. 운영 DB 의 RLS·권한 상태는 이 테스트로 확인되지 않는다)
 */
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { ACORN_GOODS, BALCONY_BUILD_COST, HOME_GROW_MS, SELL_PRICES } from '@little-forest/shared';
import { openLocalDatabase } from './pgliteDb';
import { createLocalAuth, type LocalAuth } from '../dev/localAuth';
import { homeRepo, type HomeRepo } from './homeRepo';
import { homeFarmRepo, type HomeFarmRepo } from './homeFarmRepo';
import { shopRepo, type ShopRepo } from './shopRepo';
import { cookingRepo, type CookingRepo } from './cookingRepo';
import { consumableRepo, type ConsumableRepo } from './consumableRepo';

let pg: PGlite;
let auth: LocalAuth;
let shop: ShopRepo;
let farm: HomeFarmRepo;
let homes: HomeRepo;
let cooking: CookingRepo;
let eat: ConsumableRepo;
let villageId = '';
let n = 0;

async function newPlayer(bag: Record<string, number> = {}, currency = 500, member = true): Promise<string> {
  const u = (await auth.createUser(`goods${++n}@test.local`, 'password-1234', `상점${n}`)).userId;
  if (member) await pg.query('insert into public.village_members (village_id, user_id) values ($1, $2)', [villageId, u]);
  await pg.query('insert into public.player_progress (user_id, currency) values ($1, $2)', [u, currency]);
  for (const [item, q] of Object.entries(bag)) {
    await pg.query('insert into public.inventory_items (user_id, item_id, quantity) values ($1, $2, $3)', [u, item, q]);
  }
  return u;
}
const qty = async (u: string, item: string) =>
  (await pg.query<{ q: number }>('select quantity as q from public.inventory_items where user_id = $1 and item_id = $2', [u, item])).rows[0]?.q ?? 0;
const acorns = async (u: string) => (await pg.query<{ c: number }>('select currency as c from public.player_progress where user_id = $1', [u])).rows[0].c;
const trades = async (u: string) => (await pg.query<{ c: number }>('select count(*)::int as c from public.acorn_goods_trades where user_id = $1', [u])).rows[0].c;
const give = (u: string, item: string, q: number) =>
  pg.query('insert into public.inventory_items (user_id, item_id, quantity) values ($1, $2, $3) on conflict (user_id, item_id) do update set quantity = $3', [u, item, q]);
const age = (u: string, plot: string, ms: number) =>
  pg.query(
    `update public.home_plots set watered_at = now() - make_interval(secs => $3 / 1000.0) where plot_id = $2 and home_id = (select id from public.personal_homes where owner_id = $1)`,
    [u, plot, ms],
  );
const plotRow = async (u: string, plot: string) =>
  (
    await pg.query<{ fertilized: boolean; ago: number; water_count: number }>(
      `select p.fertilized, floor(extract(epoch from (now() - p.watered_at)) * 1000)::int as ago, p.water_count
         from public.home_plots p join public.personal_homes h on h.id = p.home_id where h.owner_id = $1 and p.plot_id = $2`,
      [u, plot],
    )
  ).rows[0];

beforeAll(async () => {
  const local = await openLocalDatabase();
  pg = local.pg;
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  shop = shopRepo(local.db);
  farm = homeFarmRepo(local.db);
  homes = homeRepo(local.db);
  cooking = cookingRepo(local.db);
  eat = consumableRepo(local.db);
  const owner = (await auth.createUser('goods-owner@test.local', 'password-1234', '촌장')).userId;
  villageId = (await pg.query<{ id: string }>(`insert into public.villages (name, owner_id) values ('실용품 마을', $1) returning id`, [owner])).rows[0].id;
});

describe('실용품 상품표 (acorn_goods)', () => {
  it('DB 표가 shared/src/data/shop.ts 의 ACORN_GOODS 와 똑같다 (가격·하루 한도·들어오는 것)', async () => {
    const rows = (
      await pg.query<{ item_id: string; price: number; daily_max: number | null; grant_item: string; grant_qty: number }>(
        'select item_id, price, daily_max, grant_item, grant_qty from public.acorn_goods order by 1',
      )
    ).rows;
    const expected = ACORN_GOODS.map((g) => ({
      item_id: g.id,
      price: g.price,
      daily_max: g.dailyMax ?? null,
      grant_item: g.grant.itemId,
      grant_qty: g.grant.quantity,
    })).sort((a, b) => a.item_id.localeCompare(b.item_id));
    expect(rows).toEqual(expected);
  });

  it('새 요리 판매가가 shop_products 에 있고 SELL_PRICES 와 같다. 실용품은 도토리 판매 상품표에 없다', async () => {
    const rows = (await pg.query<{ product_id: string; unit_price: number }>(`select product_id, unit_price from public.shop_products where product_id = any($1)`, [['salt_mushroom', 'apple_bread', 'berry_cake']])).rows;
    expect(Object.fromEntries(rows.map((r) => [r.product_id, r.unit_price]))).toEqual({ salt_mushroom: SELL_PRICES.salt_mushroom, apple_bread: SELL_PRICES.apple_bread, berry_cake: SELL_PRICES.berry_cake });
    const sold = (await pg.query('select 1 from public.shop_products where product_id = any($1)', [ACORN_GOODS.map((g) => g.id)])).rows;
    expect(sold).toHaveLength(0);
  });
});

describe('사기 (lf_shop_buy_goods)', () => {
  it('도토리가 줄고 가방에 들어온다 (꽃씨 꾸러미 = 꽃씨 3개), 새 아이템은 도감에도 기록', async () => {
    const u = await newPlayer({}, 100);
    const r = await shop.buyGoods(u, villageId, randomUUID(), 'potion_hp', 3);
    expect(r).toMatchObject({ ok: true, trade: { type: 'goods', productId: 'potion_hp', quantity: 3, unitPrice: 15, total: 45, duplicate: false }, newEntries: ['potion_hp'] });
    expect(await acorns(u)).toBe(55);
    expect(await qty(u, 'potion_hp')).toBe(3);
    const pack = await shop.buyGoods(u, villageId, randomUUID(), 'flower_seed_pack', 2);
    expect(pack).toMatchObject({ ok: true, trade: { total: 18 } });
    expect(await qty(u, 'flower_seed')).toBe(6);
    expect(await acorns(u)).toBe(37);
  });

  it('도토리가 모자라면 아무것도 바뀌지 않는다', async () => {
    const u = await newPlayer({}, 29);
    expect(await shop.buyGoods(u, villageId, randomUUID(), 'potion_mp', 2)).toEqual({ ok: false, code: 'not_enough_currency' });
    expect(await acorns(u)).toBe(29);
    expect(await qty(u, 'potion_mp')).toBe(0);
    expect(await trades(u)).toBe(0);
  });

  it('상품표에 없는 것·터무니없는 수량·마을 주민이 아닌 사람은 거절 — 아무것도 바뀌지 않는다', async () => {
    const u = await newPlayer({}, 500);
    expect(await shop.buyGoods(u, villageId, randomUUID(), 'diamond', 1)).toEqual({ ok: false, code: 'not_for_sale' });
    expect(await shop.buyGoods(u, villageId, randomUUID(), 'silver_coin', 1)).toEqual({ ok: false, code: 'not_for_sale' });
    expect(await shop.buyGoods(u, villageId, randomUUID(), 'salt', 0)).toEqual({ ok: false, code: 'bad_quantity' });
    expect(await shop.buyGoods(u, villageId, randomUUID(), 'salt', 11)).toEqual({ ok: false, code: 'bad_quantity' });
    const outsider = await newPlayer({}, 500, false);
    expect(await shop.buyGoods(outsider, villageId, randomUUID(), 'salt', 1)).toEqual({ ok: false, code: 'not_member' });
    expect(await acorns(u)).toBe(500);
    expect(await acorns(outsider)).toBe(500);
    expect(await trades(u)).toBe(0);
  });

  it('같은 요청 id 를 여러 번(동시에도) 보내도 한 번만 처리되고, 다른 내용으로 재사용하면 충돌', async () => {
    const u = await newPlayer({}, 100);
    const req = randomUUID();
    const rs = await Promise.all([1, 2, 3].map(() => shop.buyGoods(u, villageId, req, 'rice_ball', 2)));
    expect(rs.every((r) => r.ok)).toBe(true);
    expect(rs.filter((r) => r.ok && r.trade.duplicate)).toHaveLength(2);
    expect(await acorns(u)).toBe(50);
    expect(await qty(u, 'rice_ball')).toBe(2);
    expect(await shop.buyGoods(u, villageId, req, 'rice_ball', 3)).toEqual({ ok: false, code: 'request_conflict' });
  });

  it('숫돌은 하루 3개까지 — 넘으면 통째로 거절, 다른 상품은 한도 없음', async () => {
    const u = await newPlayer({}, 1000);
    expect(await shop.buyGoods(u, villageId, randomUUID(), 'whetstone', 2)).toMatchObject({ ok: true, trade: { boughtToday: 2 } });
    expect(await shop.goodsToday(u)).toEqual({ whetstone: 2 });
    expect(await shop.buyGoods(u, villageId, randomUUID(), 'whetstone', 2)).toEqual({ ok: false, code: 'daily_limit' });
    expect(await acorns(u)).toBe(1000 - 80);
    expect(await qty(u, 'whetstone')).toBe(2);
    expect(await shop.buyGoods(u, villageId, randomUUID(), 'whetstone', 1)).toMatchObject({ ok: true, trade: { boughtToday: 3 } });
    expect(await shop.buyGoods(u, villageId, randomUUID(), 'whetstone', 1)).toEqual({ ok: false, code: 'daily_limit' });
    expect(await shop.buyGoods(u, villageId, randomUUID(), 'potion_hp', 10)).toMatchObject({ ok: true });
  });

  it('하루가 바뀌면 한도가 처음부터 (한국 날짜)', async () => {
    const u = await newPlayer({}, 1000);
    expect((await shop.buyGoods(u, villageId, randomUUID(), 'whetstone', 3)).ok).toBe(true);
    expect(await shop.buyGoods(u, villageId, randomUUID(), 'whetstone', 1)).toEqual({ ok: false, code: 'daily_limit' });
    // 어제 기록으로 돌린다
    await pg.query(`update public.acorn_goods_daily set day = day - 1 where user_id = $1`, [u]);
    expect(await shop.goodsToday(u)).toEqual({});
    expect(await shop.buyGoods(u, villageId, randomUUID(), 'whetstone', 3)).toMatchObject({ ok: true, trade: { boughtToday: 3 } });
  });

  it('가방이 가득 차 있으면 통째로 거절 (도토리 그대로)', async () => {
    const u = await newPlayer({ salt: 9995 }, 100);
    expect(await shop.buyGoods(u, villageId, randomUUID(), 'salt', 6)).toEqual({ ok: false, code: 'bag_full' });
    expect(await acorns(u)).toBe(100);
    expect(await qty(u, 'salt')).toBe(9995);
  });

  it('기존 거래(가구·은색 동전)는 그대로 동작한다', async () => {
    const u = await newPlayer({ silver_coin: 10, mushroom: 2 }, 200);
    expect(await shop.coinBuy(u, villageId, randomUUID(), 'peach', 2)).toMatchObject({ ok: true });
    expect(await qty(u, 'silver_coin')).toBe(4);
    expect(await shop.sell(u, villageId, randomUUID(), 'mushroom', 2)).toMatchObject({ ok: true });
    expect(await acorns(u)).toBe(210);
    expect(await shop.buy(u, villageId, randomUUID(), 'rug', 1)).toMatchObject({ ok: true });
    expect(await acorns(u)).toBe(185);
  });
});

describe('새 요리 · 숫돌 먹기', () => {
  it('소금·밀가루·설탕으로 새 요리 3개를 만들 수 있다 (재료가 줄고 요리가 도감에 기록)', async () => {
    const u = await newPlayer({ mushroom: 2, salt: 1, branch: 2, apple: 2, flour: 2, raspberry: 3, sugar: 1 });
    expect(await cooking.cook(u, villageId, randomUUID(), 'salt_mushroom')).toMatchObject({ ok: true, recipeId: 'salt_mushroom', newEntries: ['salt_mushroom'] });
    expect(await cooking.cook(u, villageId, randomUUID(), 'apple_bread')).toMatchObject({ ok: true, recipeId: 'apple_bread' });
    expect(await cooking.cook(u, villageId, randomUUID(), 'berry_cake')).toMatchObject({ ok: true, recipeId: 'berry_cake' });
    for (const item of ['mushroom', 'salt', 'branch', 'apple', 'flour', 'raspberry', 'sugar']) expect(await qty(u, item), item).toBe(0);
    for (const dish of ['salt_mushroom', 'apple_bread', 'berry_cake']) expect(await qty(u, dish), dish).toBe(1);
  });

  it('소금이 없으면 소금구이 버섯을 만들 수 없다 (아무것도 안 바뀜). 기존 요리는 그대로', async () => {
    const u = await newPlayer({ mushroom: 3, branch: 2 });
    expect(await cooking.cook(u, villageId, randomUUID(), 'salt_mushroom')).toEqual({ ok: false, code: 'not_enough_items' });
    expect(await qty(u, 'mushroom')).toBe(3);
    expect(await cooking.cook(u, villageId, randomUUID(), 'mushroom_saute')).toMatchObject({ ok: true });
  });

  it('물약·주먹밥·숫돌·새 요리는 먹을 수 있고 (1개 차감), 사과는 아니다', async () => {
    const u = await newPlayer({ potion_hp: 1, whetstone: 1, apple_bread: 1, apple: 1 });
    expect(await eat.use(u, randomUUID(), 'potion_hp')).toMatchObject({ ok: true, itemId: 'potion_hp' });
    expect(await eat.use(u, randomUUID(), 'whetstone')).toMatchObject({ ok: true, itemId: 'whetstone' });
    expect(await eat.use(u, randomUUID(), 'apple_bread')).toMatchObject({ ok: true });
    expect(await qty(u, 'potion_hp')).toBe(0);
    expect(await qty(u, 'whetstone')).toBe(0);
    expect(await eat.use(u, randomUUID(), 'whetstone')).toEqual({ ok: false, code: 'no_item' });
    expect(await eat.use(u, randomUUID(), 'apple')).toEqual({ ok: false, code: 'not_consumable' });
  });

  it('도감 보상: 셰프·전설에 새 아이템 포함 (20-B 뒤 11·47종 → 22-B 뒤 14·58종 → 22-C 뒤 전설 79종, 모든 마이그레이션 적용 상태)', async () => {
    const rows = (await pg.query<{ reward_id: string; need_count: number }>(`select reward_id, need_count from public.collection_rewards where reward_id in ('forest_chef','forest_legend')`)).rows;
    expect(Object.fromEntries(rows.map((r) => [r.reward_id, r.need_count]))).toEqual({ forest_chef: 14, forest_legend: 79 });
  });
});

describe('비료 (lf_home_plot_fertilize)', () => {
  async function planted(plot = 'hp-0') {
    const u = await newPlayer({ flower_seed: 3, fertilizer: 2 }, 500);
    await homes.getOrCreateHome(u);
    expect((await farm.buildBalcony(u, randomUUID(), BALCONY_BUILD_COST)).ok).toBe(true);
    expect((await farm.plant(u, randomUUID(), plot, 'flower_seed', 'sunflower', Date.now())).ok).toBe(true);
    return u;
  }

  it('물을 준 뒤 자라는 중인 칸의 남은 시간이 절반이 되고, 비료 1개가 줄어든다 (칸마다 한 번)', async () => {
    const u = await planted();
    await farm.water(u, randomUUID(), 'hp-0', HOME_GROW_MS, Date.now());
    await farm.water(u, randomUUID(), 'hp-0', HOME_GROW_MS, Date.now()).catch(() => undefined);
    // 첫 물 → 새싹(자라는 중). 방금 줬으니 남은 시간은 거의 HOME_GROW_MS
    await age(u, 'hp-0', 60_000);
    const before = await plotRow(u, 'hp-0');
    expect(before.ago).toBeGreaterThanOrEqual(59_000);
    const r = await farm.fertilize(u, randomUUID(), 'hp-0', HOME_GROW_MS, Date.now());
    expect(r).toMatchObject({ ok: true, plot: { plotId: 'hp-0', fertilized: true } });
    expect(await qty(u, 'fertilizer')).toBe(1);
    const after = await plotRow(u, 'hp-0');
    const remainBefore = HOME_GROW_MS - before.ago;
    const remainAfter = HOME_GROW_MS - after.ago;
    expect(remainAfter).toBeGreaterThan(remainBefore / 2 - 2000);
    expect(remainAfter).toBeLessThan(remainBefore / 2 + 2000);
    expect(after.fertilized).toBe(true);
    // 이미 비료를 준 칸은 거절 (비료 그대로)
    expect(await farm.fertilize(u, randomUUID(), 'hp-0', HOME_GROW_MS, Date.now())).toEqual({ ok: false, code: 'already_fertilized' });
    expect(await qty(u, 'fertilizer')).toBe(1);
  });

  it('물을 안 준 칸·이미 다 자란 칸·빈 칸·비료가 없을 때는 거절 — 아무것도 바뀌지 않는다', async () => {
    const u = await planted();
    expect(await farm.fertilize(u, randomUUID(), 'hp-0', HOME_GROW_MS, Date.now())).toEqual({ ok: false, code: 'not_growing' });
    expect(await farm.fertilize(u, randomUUID(), 'hp-3', HOME_GROW_MS, Date.now())).toEqual({ ok: false, code: 'empty' });
    expect(await qty(u, 'fertilizer')).toBe(2);
    // 다 자란 칸: 물 두 번 + 시간이 지남
    await farm.water(u, randomUUID(), 'hp-0', HOME_GROW_MS, Date.now());
    await age(u, 'hp-0', HOME_GROW_MS + 1000);
    await farm.water(u, randomUUID(), 'hp-0', HOME_GROW_MS, Date.now());
    await age(u, 'hp-0', HOME_GROW_MS + 1000);
    expect(await farm.fertilize(u, randomUUID(), 'hp-0', HOME_GROW_MS, Date.now())).toEqual({ ok: false, code: 'not_growing' });
    expect(await qty(u, 'fertilizer')).toBe(2);
    // 비료가 없는 사람
    const poor = await newPlayer({ flower_seed: 1 }, 500);
    await homes.getOrCreateHome(poor);
    await farm.buildBalcony(poor, randomUUID(), BALCONY_BUILD_COST);
    await farm.plant(poor, randomUUID(), 'hp-0', 'flower_seed', 'sunflower', Date.now());
    await farm.water(poor, randomUUID(), 'hp-0', HOME_GROW_MS, Date.now());
    expect(await farm.fertilize(poor, randomUUID(), 'hp-0', HOME_GROW_MS, Date.now())).toEqual({ ok: false, code: 'no_fertilizer' });
  });

  it('같은 요청 id 는 한 번만, 남의 집 칸은 건드릴 수 없다 (집은 요청한 사람의 것으로만 정해진다)', async () => {
    const u = await planted();
    await farm.water(u, randomUUID(), 'hp-0', HOME_GROW_MS, Date.now());
    const req = randomUUID();
    expect((await farm.fertilize(u, req, 'hp-0', HOME_GROW_MS, Date.now())).ok).toBe(true);
    expect(await farm.fertilize(u, req, 'hp-0', HOME_GROW_MS, Date.now())).toMatchObject({ ok: true, duplicate: true });
    expect(await qty(u, 'fertilizer')).toBe(1);
    expect(await farm.water(u, req, 'hp-0', HOME_GROW_MS, Date.now())).toEqual({ ok: false, code: 'request_conflict' });
    // 집이 없는 사람이 같은 칸 id 를 보내도 자기 집만 본다
    const other = await newPlayer({ fertilizer: 1 }, 100);
    expect(await farm.fertilize(other, randomUUID(), 'hp-0', HOME_GROW_MS, Date.now())).toEqual({ ok: false, code: 'no_home' });
    expect(await qty(other, 'fertilizer')).toBe(1);
  });
});

describe('권한', () => {
  it('브라우저 역할은 새 표·함수에 접근할 수 없고 service_role 만 부를 수 있다 (도우미는 아무도 못 부른다)', async () => {
    for (const fn of ['lf_shop_buy_goods', 'lf_goods_today', 'lf_home_plot_fertilize']) {
      const r = await pg.query<{ server: boolean; browser: boolean }>(
        `select has_function_privilege('service_role', p.oid, 'execute') as server,
                (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute')) as browser
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = $1`,
        [fn],
      );
      expect(r.rows, fn).toHaveLength(1);
      expect(r.rows[0], fn).toEqual({ server: true, browser: false });
    }
    const helper = await pg.query<{ server: boolean }>(`select has_function_privilege('service_role', p.oid, 'execute') as server from pg_proc p where p.proname = 'lf_goods_trade_json'`);
    expect(helper.rows[0]).toEqual({ server: false });
    for (const role of ['anon', 'authenticated']) {
      for (const table of ['acorn_goods', 'acorn_goods_daily', 'acorn_goods_trades']) {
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
