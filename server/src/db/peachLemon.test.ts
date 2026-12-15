/**
 * 업데이트 8-4 복숭아·레몬 DB — 로컬 PGlite 에서 실제 마이그레이션 SQL 을 그대로 실행해 확인한다.
 * (잡화점 lf_coin_shop_buy · 먹기 lf_use_consumable. 운영 Supabase 의 권한 상태는 이 테스트로 확인되지 않는다)
 */
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { COIN_SHOP_PRICES } from '@little-forest/shared';
import { openLocalDatabase } from './pgliteDb';
import { createLocalAuth, type LocalAuth } from '../dev/localAuth';
import { shopRepo, type ShopRepo } from './shopRepo';
import { consumableRepo, type ConsumableRepo } from './consumableRepo';

let pg: PGlite;
let auth: LocalAuth;
let shop: ShopRepo;
let eat: ConsumableRepo;
let villageId = '';
let n = 0;

async function newPlayer(bag: Record<string, number> = {}, member = true, currency = 500): Promise<string> {
  const u = (await auth.createUser(`peach${++n}@test.local`, 'password-1234', `복숭${n}`)).userId;
  if (member) await pg.query('insert into public.village_members (village_id, user_id) values ($1, $2)', [villageId, u]);
  await pg.query('insert into public.player_progress (user_id, currency) values ($1, $2)', [u, currency]);
  for (const [item, q] of Object.entries(bag)) {
    await pg.query('insert into public.inventory_items (user_id, item_id, quantity) values ($1, $2, $3)', [u, item, q]);
  }
  return u;
}

const qty = async (u: string, item: string) =>
  (await pg.query<{ q: number }>('select quantity as q from public.inventory_items where user_id = $1 and item_id = $2', [u, item])).rows[0]?.q ?? 0;
const count = async (table: string, u: string) => (await pg.query<{ c: number }>(`select count(*)::int as c from public.${table} where user_id = $1`, [u])).rows[0].c;
const currency = async (u: string) => (await pg.query<{ c: number }>('select currency as c from public.player_progress where user_id = $1', [u])).rows[0].c;

async function asBrowser(role: 'anon' | 'authenticated', userId: string | null, sql: string) {
  return pg.transaction(async (tx) => {
    await tx.exec(`set local role ${role}`);
    if (userId) await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: userId, role })]);
    return (await tx.query(sql)).rows;
  });
}

beforeAll(async () => {
  const local = await openLocalDatabase();
  pg = local.pg;
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  shop = shopRepo(local.db);
  eat = consumableRepo(local.db);
  const owner = (await auth.createUser('peach-owner@test.local', 'password-1234', '촌장')).userId;
  villageId = (await pg.query<{ id: string }>(`insert into public.villages (name, owner_id) values ('복숭아 마을', $1) returning id`, [owner])).rows[0].id;
});

describe('잡화 상품표 (coin_shop_products)', () => {
  it('DB 표가 shared/src/data/shop.ts 의 COIN_SHOP_PRICES 와 똑같다', async () => {
    const rows = (await pg.query<{ product_id: string; unit_price: number }>('select product_id, unit_price from public.coin_shop_products order by 1')).rows;
    expect(Object.fromEntries(rows.map((r) => [r.product_id, r.unit_price]))).toEqual(COIN_SHOP_PRICES);
  });
  it('도토리 상품표(shop_products)에는 잡화가 섞이지 않는다', async () => {
    const rows = (await pg.query('select 1 from public.shop_products where product_id = any($1)', [Object.keys(COIN_SHOP_PRICES)])).rows;
    expect(rows).toHaveLength(0);
  });
});

describe('잡화 사기 (lf_coin_shop_buy)', () => {
  it('은색 동전이 줄고 가방에 들어간다. 도토리는 그대로', async () => {
    const u = await newPlayer({ silver_coin: 10 });
    const r = await shop.coinBuy(u, villageId, randomUUID(), 'peach', 3);
    expect(r).toMatchObject({ ok: true, trade: { type: 'coin', productId: 'peach', quantity: 3, unitPrice: 3, total: 9, duplicate: false } });
    if (r.ok) expect(r.newEntries).toEqual(['peach']);
    expect(await qty(u, 'peach')).toBe(3);
    expect(await qty(u, 'silver_coin')).toBe(1);
    expect(await currency(u)).toBe(500);
  });

  it('동전을 딱 맞게 쓰면 동전 줄이 가방에서 사라진다', async () => {
    const u = await newPlayer({ silver_coin: 4, lemon_seed: 1 });
    const r = await shop.coinBuy(u, villageId, randomUUID(), 'lemon_seed', 2);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.progress.inventory.find((i) => i.itemId === 'silver_coin')).toBeUndefined();
    expect(await qty(u, 'lemon_seed')).toBe(3);
  });

  it('동전이 모자라면 거절하고 아무것도 바뀌지 않는다', async () => {
    const u = await newPlayer({ silver_coin: 5 });
    expect(await shop.coinBuy(u, villageId, randomUUID(), 'lemon', 2)).toEqual({ ok: false, code: 'not_enough_coins' });
    expect(await qty(u, 'silver_coin')).toBe(5);
    expect(await qty(u, 'lemon')).toBe(0);
    expect(await count('coin_shop_trades', u)).toBe(0);
    const broke = await newPlayer();
    expect(await shop.coinBuy(broke, villageId, randomUUID(), 'peach_seed', 1)).toEqual({ ok: false, code: 'not_enough_coins' });
  });

  it('같은 요청을 (동시에) 여러 번 보내도 한 번만 산다', async () => {
    const u = await newPlayer({ silver_coin: 30 });
    const req = randomUUID();
    const rs = await Promise.all([1, 2, 3].map(() => shop.coinBuy(u, villageId, req, 'peach', 2)));
    expect(rs.every((r) => r.ok)).toBe(true);
    expect(rs.filter((r) => r.ok && !r.trade.duplicate)).toHaveLength(1);
    expect(await qty(u, 'peach')).toBe(2);
    expect(await qty(u, 'silver_coin')).toBe(24);
    expect(await count('coin_shop_trades', u)).toBe(1);
    expect(await shop.coinBuy(u, villageId, req, 'lemon', 2)).toEqual({ ok: false, code: 'request_conflict' });
  });

  it('없는 상품·이상한 수량·구성원 아님은 거절', async () => {
    const u = await newPlayer({ silver_coin: 99 });
    expect(await shop.coinBuy(u, villageId, randomUUID(), 'diamond', 1)).toEqual({ ok: false, code: 'not_for_sale' });
    expect(await shop.coinBuy(u, villageId, randomUUID(), 'peach', 0)).toEqual({ ok: false, code: 'bad_quantity' });
    expect(await shop.coinBuy(u, villageId, randomUUID(), 'peach', 11)).toEqual({ ok: false, code: 'bad_quantity' });
    const outsider = await newPlayer({ silver_coin: 99 }, false);
    expect(await shop.coinBuy(outsider, villageId, randomUUID(), 'peach', 1)).toEqual({ ok: false, code: 'not_member' });
    expect(await qty(u, 'silver_coin')).toBe(99);
  });

  it('가방 한도(9999)를 넘으면 통째로 거절', async () => {
    const u = await newPlayer({ silver_coin: 99, peach: 9998 });
    expect(await shop.coinBuy(u, villageId, randomUUID(), 'peach', 2)).toEqual({ ok: false, code: 'bag_full' });
    expect(await qty(u, 'silver_coin')).toBe(99);
  });

  it('도토리 거래(shop_trades)와 퀘스트 진행도에는 영향이 없다 — 가구 구매는 그대로 된다', async () => {
    const u = await newPlayer({ silver_coin: 20 });
    await shop.coinBuy(u, villageId, randomUUID(), 'lemon', 1);
    expect(await count('shop_trades', u)).toBe(0);
    expect(await count('quest_events', u)).toBe(0);
    const furniture = await shop.buy(u, villageId, randomUUID(), 'rug', 1);
    expect(furniture).toMatchObject({ ok: true, trade: { type: 'buy', productId: 'rug', total: 25 } });
    expect(await currency(u)).toBe(475);
    expect(await qty(u, 'silver_coin')).toBe(17);
  });
});

describe('먹기 (lf_use_consumable)', () => {
  it('1개 줄고, 마지막 하나면 가방에서 사라진다', async () => {
    const u = await newPlayer({ peach: 2 });
    const r = await eat.use(u, randomUUID(), 'peach');
    expect(r).toMatchObject({ ok: true, itemId: 'peach' });
    expect(await qty(u, 'peach')).toBe(1);
    const last = await eat.use(u, randomUUID(), 'peach');
    expect(last.ok).toBe(true);
    if (last.ok) expect(last.progress.inventory.find((i) => i.itemId === 'peach')).toBeUndefined();
  });

  it('같은 요청은 한 번만 (동시에 보내도)', async () => {
    const u = await newPlayer({ lemon: 5 });
    const req = randomUUID();
    const rs = await Promise.all([1, 2, 3].map(() => eat.use(u, req, 'lemon')));
    expect(rs.every((r) => r.ok)).toBe(true);
    expect(rs.filter((r) => r.ok && !r.duplicate)).toHaveLength(1);
    expect(await qty(u, 'lemon')).toBe(4);
    expect(await eat.use(u, req, 'peach')).toEqual({ ok: false, code: 'request_conflict' });
  });

  it('없으면 거절, 먹을 수 없는 아이템은 거절', async () => {
    const u = await newPlayer({ apple: 3 });
    expect(await eat.use(u, randomUUID(), 'peach')).toEqual({ ok: false, code: 'no_item' });
    expect(await eat.use(u, randomUUID(), 'apple')).toEqual({ ok: false, code: 'not_consumable' });
    expect(await qty(u, 'apple')).toBe(3);
    expect(await count('consumable_uses', u)).toBe(0);
  });
});

describe('권한', () => {
  it('브라우저는 함수를 부를 수 없고 표도 못 읽는다', async () => {
    const u = await newPlayer({ silver_coin: 50, peach: 1 });
    await expect(asBrowser('authenticated', u, `select public.lf_coin_shop_buy('${u}', '${villageId}', gen_random_uuid(), 'peach', 1)`)).rejects.toThrow();
    await expect(asBrowser('authenticated', u, `select public.lf_use_consumable('${u}', gen_random_uuid(), 'peach')`)).rejects.toThrow();
    await expect(asBrowser('anon', null, 'select * from public.coin_shop_products')).rejects.toThrow();
    await expect(asBrowser('authenticated', u, 'select * from public.coin_shop_trades')).rejects.toThrow();
    await expect(asBrowser('authenticated', u, 'select * from public.consumable_uses')).rejects.toThrow();
    expect(await qty(u, 'silver_coin')).toBe(50);
    expect(await qty(u, 'peach')).toBe(1);
  });
  it('게임 서버(service_role)는 사기·먹기만 부를 수 있다 (도우미는 불가)', async () => {
    const rows = (
      await pg.query<{ name: string; ok: boolean }>(
        `select p.proname as name, has_function_privilege('service_role', p.oid, 'execute') as ok
           from pg_proc p join pg_namespace s on s.oid = p.pronamespace
          where s.nspname = 'public' and p.proname in ('lf_coin_shop_buy', 'lf_coin_shop_trade_json', 'lf_use_consumable') order by 1`,
      )
    ).rows;
    expect(rows).toEqual([
      { name: 'lf_coin_shop_buy', ok: true },
      { name: 'lf_coin_shop_trade_json', ok: false },
      { name: 'lf_use_consumable', ok: true },
    ]);
  });
});
