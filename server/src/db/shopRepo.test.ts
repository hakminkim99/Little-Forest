/**
 * Stage 5-3 도토리 상점 DB — 로컬 PGlite 에서 실제 마이그레이션 SQL 을 그대로 실행해 확인한다.
 * (실제 운영 Supabase 가 아니다. 운영 DB 의 RLS·권한 상태는 이 테스트로 확인되지 않는다)
 */
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { FURNITURE_PRICES, HOME_FURNITURE_KINDS, PET_PRICES, SELL_PRICES, petProductId, type PetKind } from '@little-forest/shared';
import { openLocalDatabase } from './pgliteDb';
import { createLocalAuth, type LocalAuth } from '../dev/localAuth';
import { shopRepo, type ShopRepo } from './shopRepo';
import { homeRepo, type HomeRepo } from './homeRepo';

let pg: PGlite;
let auth: LocalAuth;
let shop: ShopRepo;
let homes: HomeRepo;
let villageId = '';
let n = 0;

/** 마을 구성원 + 진행 데이터(도토리) 가 있는 사용자 */
async function newPlayer(currency = 0, items: Record<string, number> = {}): Promise<string> {
  const u = (await auth.createUser(`shop${++n}@test.local`, 'password-1234', `손님${n}`)).userId;
  await pg.query('insert into public.village_members (village_id, user_id) values ($1, $2)', [villageId, u]);
  await pg.query('insert into public.player_progress (user_id, currency) values ($1, $2)', [u, currency]);
  for (const [item, q] of Object.entries(items)) {
    await pg.query('insert into public.inventory_items (user_id, item_id, quantity) values ($1, $2, $3)', [u, item, q]);
  }
  return u;
}

const currency = async (u: string) => (await pg.query<{ c: number }>('select currency as c from public.player_progress where user_id = $1', [u])).rows[0].c;
const qty = async (u: string, item: string) =>
  (await pg.query<{ q: number }>('select quantity as q from public.inventory_items where user_id = $1 and item_id = $2', [u, item])).rows[0]?.q ?? 0;
const owned = async (u: string, kind: string) =>
  (await pg.query<{ q: number }>('select quantity as q from public.owned_furniture where user_id = $1 and kind = $2', [u, kind])).rows[0]?.q ?? 0;
const trades = async (u: string) => (await pg.query<{ c: number }>('select count(*)::int as c from public.shop_trades where user_id = $1', [u])).rows[0].c;

/** 브라우저처럼 anon / authenticated 역할로 SQL 실행 */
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
  homes = homeRepo(local.db);
  const owner = (await auth.createUser('shop-owner@test.local', 'password-1234', '촌장')).userId;
  villageId = (await pg.query<{ id: string }>(`insert into public.villages (name, owner_id) values ('상점 마을', $1) returning id`, [owner])).rows[0].id;
});

describe('상품표', () => {
  it('DB 상품표가 shared 의 가격표와 정확히 같다 (판매 14종 + 가구 13종 + 반려동물 5종)', async () => {
    const rows = (await pg.query<{ product_id: string; trade_type: string; unit_price: number }>('select * from public.shop_products order by product_id')).rows;
    const expected = [
      ...Object.entries(SELL_PRICES).map(([id, p]) => ({ product_id: id, trade_type: 'sell', unit_price: p })),
      ...Object.entries(FURNITURE_PRICES).map(([id, p]) => ({ product_id: id, trade_type: 'buy', unit_price: p })),
      // 업데이트 6-1A: 반려동물 (거래 종류 'pet' → 가구 구매 함수로는 살 수 없다)
      ...Object.entries(PET_PRICES).map(([kind, p]) => ({ product_id: petProductId(kind as PetKind), trade_type: 'pet', unit_price: p })),
    ].sort((a, b) => a.product_id.localeCompare(b.product_id));
    expect(rows).toEqual(expected);
    expect(rows.filter((r) => r.trade_type === 'buy').map((r) => r.product_id).sort()).toEqual([...HOME_FURNITURE_KINDS].sort());
  });
});

describe('채집물 판매', () => {
  it('들꽃·버섯·나뭇가지를 팔면 가방에서 빠지고 정해진 값만큼 도토리가 는다', async () => {
    const u = await newPlayer(10, { wildflower: 5, mushroom: 3, branch: 4 });
    const a = await shop.sell(u, villageId, randomUUID(), 'wildflower', 2);
    expect(a).toMatchObject({ ok: true, trade: { type: 'sell', productId: 'wildflower', quantity: 2, unitPrice: 3, total: 6, duplicate: false } });
    expect(await qty(u, 'wildflower')).toBe(3);
    expect(await currency(u)).toBe(16);
    const b = await shop.sell(u, villageId, randomUUID(), 'mushroom', 3);
    expect(b).toMatchObject({ ok: true, trade: { unitPrice: 5, total: 15 } });
    expect(await qty(u, 'mushroom')).toBe(0); // 다 팔면 가방에서 사라진다
    const c = await shop.sell(u, villageId, randomUUID(), 'branch', 4);
    expect(c).toMatchObject({ ok: true, trade: { unitPrice: 2, total: 8 } });
    expect(await currency(u)).toBe(10 + 6 + 15 + 8);
    // 돌려받은 진행 데이터(가방·도토리)가 DB 와 같다
    if (!c.ok) return;
    expect(c.progress.currency).toBe(await currency(u));
    expect(c.progress.inventory.find((i) => i.itemId === 'branch')).toBeUndefined();
  });

  it('가진 것보다 많이·없는 아이템·팔 수 없는 아이템·잘못된 수량은 거절하고 아무것도 바꾸지 않는다', async () => {
    const u = await newPlayer(7, { wildflower: 2, koi: 3 });
    for (const [item, q, code] of [
      ['wildflower', 3, 'not_enough_items'],
      ['mushroom', 1, 'not_enough_items'],
      ['koi', 1, 'not_for_sale'],
      ['bed', 1, 'not_for_sale'],
      ['없는것', 1, 'not_for_sale'],
      ['wildflower', 0, 'bad_quantity'],
      ['wildflower', -2, 'bad_quantity'],
      ['wildflower', 100, 'bad_quantity'],
    ] as const) {
      expect(await shop.sell(u, villageId, randomUUID(), item, q), `${item} ${q}`).toEqual({ ok: false, code });
    }
    expect(await qty(u, 'wildflower')).toBe(2);
    expect(await qty(u, 'koi')).toBe(3);
    expect(await currency(u)).toBe(7);
    expect(await trades(u)).toBe(0);
  });

  it('가격은 DB 상품표로만 정해진다 (함수에 가격을 넣을 칸이 없다)', async () => {
    const args = (await pg.query<{ a: string }>(`select pg_get_function_identity_arguments('public.lf_shop_sell'::regproc) as a`)).rows[0].a;
    expect(args).toBe('p_user uuid, p_village uuid, p_request uuid, p_item text, p_quantity integer');
    const buyArgs = (await pg.query<{ a: string }>(`select pg_get_function_identity_arguments('public.lf_shop_buy'::regproc) as a`)).rows[0].a;
    expect(buyArgs).toBe('p_user uuid, p_village uuid, p_request uuid, p_kind text, p_quantity integer');
  });

  it('같은 요청 id 는 한 번만: 다시 보내면 기록된 결과만(duplicate), 내용이 다르면 거절. 동시에 보내도 한 번만', async () => {
    const u = await newPlayer(0, { wildflower: 10 });
    const id = randomUUID();
    const first = await shop.sell(u, villageId, id, 'wildflower', 2);
    const again = await shop.sell(u, villageId, id, 'wildflower', 2);
    expect(first).toMatchObject({ ok: true, trade: { duplicate: false, total: 6 } });
    expect(again).toMatchObject({ ok: true, trade: { duplicate: true, total: 6, requestId: id } });
    expect(await shop.sell(u, villageId, id, 'wildflower', 3)).toEqual({ ok: false, code: 'request_conflict' });
    expect(await qty(u, 'wildflower')).toBe(8);
    expect(await currency(u)).toBe(6);

    const same = randomUUID();
    const many = await Promise.all([1, 2, 3, 4].map(() => shop.sell(u, villageId, same, 'wildflower', 3)));
    expect(many.filter((r) => r.ok && !r.trade.duplicate)).toHaveLength(1);
    expect(many.every((r) => r.ok)).toBe(true);
    expect(await qty(u, 'wildflower')).toBe(5);
    expect(await currency(u)).toBe(15);
    expect(await trades(u)).toBe(2);
  });

  it('중간에 실패하면 전부 취소된다 (도토리 상한에 걸리면 아이템·기록도 그대로)', async () => {
    const u = await newPlayer(100_000_000 - 1, { mushroom: 2 });
    expect(await shop.sell(u, villageId, randomUUID(), 'mushroom', 1)).toEqual({ ok: false, code: 'currency_full' });
    expect(await qty(u, 'mushroom')).toBe(2);
    expect(await currency(u)).toBe(100_000_000 - 1);
    expect(await trades(u)).toBe(0);
  });

  it('마을 구성원이 아니면 거래할 수 없다', async () => {
    const u = (await auth.createUser(`outsider${++n}@test.local`, 'password-1234', '나그네')).userId;
    await pg.query('insert into public.player_progress (user_id, currency) values ($1, 50)', [u]);
    await pg.query(`insert into public.inventory_items (user_id, item_id, quantity) values ($1, 'branch', 3)`, [u]);
    expect(await shop.sell(u, villageId, randomUUID(), 'branch', 1)).toEqual({ ok: false, code: 'not_member' });
    expect(await shop.buy(u, villageId, randomUUID(), 'rug', 1)).toEqual({ ok: false, code: 'not_member' });
    expect(await qty(u, 'branch')).toBe(3);
  });
});

describe('가구 구매', () => {
  it('사면 도토리가 줄고 기존 가구 보관함(owned_furniture)에 들어간다. 집 꾸미기 보관함에서도 보인다', async () => {
    const u = await newPlayer(300);
    const r = await shop.buy(u, villageId, randomUUID(), 'chair', 2);
    expect(r).toMatchObject({ ok: true, trade: { type: 'buy', productId: 'chair', quantity: 2, unitPrice: 45, total: 90 }, storage: [{ kind: 'chair', quantity: 2 }] });
    expect(await currency(u)).toBe(210);
    expect(await owned(u, 'chair')).toBe(2);
    const bed = await shop.buy(u, villageId, randomUUID(), 'bed', 1);
    expect(bed).toMatchObject({ ok: true, trade: { total: 120 } });
    expect(await currency(u)).toBe(90);
    // 개인 집 보관함 읽기(집 꾸미기 화면이 쓰는 것)와 같은 값
    const storage = await homes.getStorage(u);
    expect(storage).toEqual({ ok: true, storage: [{ kind: 'bed', quantity: 1 }, { kind: 'chair', quantity: 2 }] });
  });

  it('도토리가 모자라면·없는 가구·잘못된 수량은 거절하고 아무것도 바꾸지 않는다', async () => {
    const u = await newPlayer(100);
    expect(await shop.buy(u, villageId, randomUUID(), 'bed', 1)).toEqual({ ok: false, code: 'not_enough_currency' });
    expect(await shop.buy(u, villageId, randomUUID(), 'rug', 5)).toEqual({ ok: false, code: 'not_enough_currency' });
    expect(await shop.buy(u, villageId, randomUUID(), 'fountain', 1)).toEqual({ ok: false, code: 'not_for_sale' });
    expect(await shop.buy(u, villageId, randomUUID(), 'wildflower', 1)).toEqual({ ok: false, code: 'not_for_sale' });
    expect(await shop.buy(u, villageId, randomUUID(), 'rug', 0)).toEqual({ ok: false, code: 'bad_quantity' });
    expect(await shop.buy(u, villageId, randomUUID(), 'rug', 11)).toEqual({ ok: false, code: 'bad_quantity' });
    expect(await currency(u)).toBe(100);
    expect(await owned(u, 'bed')).toBe(0);
    expect(await owned(u, 'rug')).toBe(0);
    expect(await trades(u)).toBe(0);
  });

  it('보관함이 999 를 넘으면 거절하고 도토리·보관함 모두 그대로 (전체 취소)', async () => {
    const u = await newPlayer(1000);
    await pg.query(`insert into public.owned_furniture (user_id, kind, quantity) values ($1, 'plant', 995)`, [u]);
    expect(await shop.buy(u, villageId, randomUUID(), 'plant', 5)).toEqual({ ok: false, code: 'storage_full' });
    expect(await owned(u, 'plant')).toBe(995);
    expect(await currency(u)).toBe(1000);
    expect(await shop.buy(u, villageId, randomUUID(), 'plant', 4)).toMatchObject({ ok: true, trade: { total: 120 } });
    expect(await owned(u, 'plant')).toBe(999);
    expect(await shop.buy(u, villageId, randomUUID(), 'plant', 1)).toEqual({ ok: false, code: 'storage_full' });
    expect(await currency(u)).toBe(880);
  });

  it('같은 구매 요청을 여러 번(동시에도) 보내도 한 번만 산다', async () => {
    const u = await newPlayer(200);
    const id = randomUUID();
    const many = await Promise.all([1, 2, 3].map(() => shop.buy(u, villageId, id, 'sofa', 1)));
    expect(many.filter((r) => r.ok && !r.trade.duplicate)).toHaveLength(1);
    expect(await shop.buy(u, villageId, id, 'sofa', 1)).toMatchObject({ ok: true, trade: { duplicate: true }, storage: [{ kind: 'sofa', quantity: 1 }] });
    expect(await owned(u, 'sofa')).toBe(1);
    expect(await currency(u)).toBe(100);
  });

  it('잔액이 딱 맞으면 살 수 있고, 같은 사람이 동시에 여러 개를 사도 잔액이 음수가 되지 않는다', async () => {
    const u = await newPlayer(100);
    const results = await Promise.all([1, 2, 3].map(() => shop.buy(u, villageId, randomUUID(), 'nightstand', 1)));
    expect(results.filter((r) => r.ok)).toHaveLength(2);
    expect(results.filter((r) => !r.ok)).toEqual([{ ok: false, code: 'not_enough_currency' }]);
    expect(await currency(u)).toBe(20);
    expect(await owned(u, 'nightstand')).toBe(2);
  });
});

describe('보안 (RLS·권한)', () => {
  it('브라우저 역할은 거래 함수를 직접 부를 수 없고, 상품표·거래 기록을 읽거나 쓸 수 없다', async () => {
    const u = await newPlayer(500, { wildflower: 3 });
    await shop.sell(u, villageId, randomUUID(), 'wildflower', 1);
    for (const role of ['anon', 'authenticated'] as const) {
      const who = role === 'authenticated' ? u : null;
      await expect(asBrowser(role, who, `select public.lf_shop_sell('${u}', '${villageId}', gen_random_uuid(), 'wildflower', 1)`)).rejects.toThrow(/permission denied/);
      await expect(asBrowser(role, who, `select public.lf_shop_buy('${u}', '${villageId}', gen_random_uuid(), 'bed', 1)`)).rejects.toThrow(/permission denied/);
      await expect(asBrowser(role, who, `select * from public.shop_trades`)).rejects.toThrow(/permission denied/);
      await expect(asBrowser(role, who, `select * from public.shop_products`)).rejects.toThrow(/permission denied/);
      await expect(asBrowser(role, who, `update public.shop_products set unit_price = 1`)).rejects.toThrow(/permission denied/);
      await expect(asBrowser(role, who, `select public.lf_shop_replay('${u}', gen_random_uuid(), 'sell', 'wildflower', 1)`)).rejects.toThrow(/permission denied/);
    }
    expect(await currency(u)).toBe(503);
    expect(await qty(u, 'wildflower')).toBe(2);
  });

  it('게임 서버(service_role)는 판매·구매(가구·반려동물) 함수만 부를 수 있다 (도우미는 불가)', async () => {
    const rows = (
      await pg.query<{ name: string; ok: boolean }>(
        `select p.proname as name, has_function_privilege('service_role', p.oid, 'execute') as ok
           from pg_proc p join pg_namespace s on s.oid = p.pronamespace
          where s.nspname = 'public' and p.proname like 'lf_shop%' order by 1`,
      )
    ).rows;
    expect(rows).toEqual([
      { name: 'lf_shop_buy', ok: true },
      // 업데이트 20-B: 도토리 실용품 사기
      { name: 'lf_shop_buy_goods', ok: true },
      // 업데이트 6-1A: 반려동물 사기
      { name: 'lf_shop_buy_pet', ok: true },
      // Stage 5-4: 거래 + 퀘스트 기록을 한 트랜잭션으로 하는 서버 전용 함수
      { name: 'lf_shop_buy_tracked', ok: true },
      { name: 'lf_shop_check', ok: false },
      { name: 'lf_shop_replay', ok: false },
      { name: 'lf_shop_sell', ok: true },
      { name: 'lf_shop_sell_tracked', ok: true },
      { name: 'lf_shop_trade_json', ok: false },
    ]);
    const secdef = (await pg.query<{ n: string; d: boolean; c: string[] | null }>(`select proname as n, prosecdef as d, proconfig as c from pg_proc where proname in ('lf_shop_sell', 'lf_shop_buy') order by 1`)).rows;
    for (const f of secdef) {
      expect(f.d, f.n).toBe(true);
      expect(f.c, f.n).toContain('search_path=""');
    }
  });

  it('상품표와 거래 기록은 RLS 가 켜져 있다', async () => {
    const rows = (await pg.query<{ relname: string; relrowsecurity: boolean }>(`select relname, relrowsecurity from pg_class where relname in ('shop_products', 'shop_trades') order by 1`)).rows;
    expect(rows).toEqual([
      { relname: 'shop_products', relrowsecurity: true },
      { relname: 'shop_trades', relrowsecurity: true },
    ]);
  });
});
