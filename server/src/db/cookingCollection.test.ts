/**
 * 업데이트 10 요리 · 요리 먹기 · 도감 보상/칭호 DB — 로컬 PGlite 에서 실제 마이그레이션 SQL 을 그대로 실행해 확인한다.
 * (실제 운영 Supabase 가 아니다. 운영 DB 의 RLS·권한 상태는 이 테스트로 확인되지 않는다)
 */
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { BUFF_ITEM_IDS, COLLECTION_REWARDS, COLLECTIBLES, CONSUMABLE_IDS, COOK_RECIPES, FRIEND_TITLES, SPECIAL_TITLES } from '@little-forest/shared';
import { openLocalDatabase } from './pgliteDb';
import { createLocalAuth, type LocalAuth } from '../dev/localAuth';
import { cookingRepo, type CookingRepo } from './cookingRepo';
import { collectionRepo, type CollectionRepo } from './collectionRepo';
import { consumableRepo, type ConsumableRepo } from './consumableRepo';

let pg: PGlite;
let auth: LocalAuth;
let cooking: CookingRepo;
let collection: CollectionRepo;
let consumable: ConsumableRepo;
let villageId = '';
let n = 0;

async function newPlayer(bag: Record<string, number> = {}, entries: readonly string[] = []): Promise<string> {
  const u = (await auth.createUser(`cook${++n}@test.local`, 'password-1234', `요리${n}`)).userId;
  await pg.query('insert into public.village_members (village_id, user_id) values ($1, $2)', [villageId, u]);
  await pg.query('insert into public.player_progress (user_id, currency) values ($1, 0)', [u]);
  for (const [item, q] of Object.entries(bag)) {
    await pg.query('insert into public.inventory_items (user_id, item_id, quantity) values ($1, $2, $3)', [u, item, q]);
  }
  for (const item of entries) {
    await pg.query('insert into public.collection_entries (user_id, item_id) values ($1, $2)', [u, item]);
  }
  return u;
}

const qty = async (u: string, item: string) =>
  (await pg.query<{ q: number }>('select quantity as q from public.inventory_items where user_id = $1 and item_id = $2', [u, item])).rows[0]?.q ?? 0;
const acorns = async (u: string) => (await pg.query<{ c: number }>('select currency as c from public.player_progress where user_id = $1', [u])).rows[0].c;

beforeAll(async () => {
  const local = await openLocalDatabase();
  pg = local.pg;
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  cooking = cookingRepo(local.db);
  collection = collectionRepo(local.db);
  consumable = consumableRepo(local.db);
  const owner = (await auth.createUser('cook-owner@test.local', 'password-1234', '촌장')).userId;
  villageId = (await pg.query<{ id: string }>(`insert into public.villages (name, owner_id) values ('부엌 마을', $1) returning id`, [owner])).rows[0].id;
});

describe('DB 표가 shared 데이터와 똑같다', () => {
  it('cook_recipes · cook_ingredients == COOK_RECIPES', async () => {
    const recipes = (await pg.query<{ recipe_id: string }>('select recipe_id from public.cook_recipes order by sort_order')).rows.map((r) => r.recipe_id);
    expect(recipes).toEqual(COOK_RECIPES.map((r) => r.id));
    const rows = (
      await pg.query<{ recipe_id: string; item_id: string; quantity: number }>(
        'select recipe_id, item_id, quantity from public.cook_ingredients order by recipe_id, item_id',
      )
    ).rows;
    const expected = COOK_RECIPES.flatMap((r) => r.ingredients.map((i) => ({ recipe_id: r.id, item_id: i.itemId, quantity: i.quantity }))).sort(
      (a, b) => a.recipe_id.localeCompare(b.recipe_id) || a.item_id.localeCompare(b.item_id),
    );
    expect(rows).toEqual(expected);
  });

  it('consumable_items == CONSUMABLE_IDS', async () => {
    const rows = (await pg.query<{ item_id: string }>('select item_id from public.consumable_items order by item_id')).rows.map((r) => r.item_id);
    // 업데이트 20-B: 숫돌 같은 "쓰는 아이템"(BUFF_ITEM_IDS)도 같은 표에 있다
    expect(rows).toEqual([...CONSUMABLE_IDS, ...BUFF_ITEM_IDS].sort());
  });

  it('collection_rewards · collection_reward_items == COLLECTION_REWARDS', async () => {
    const rows = (
      await pg.query<{ reward_id: string; need_count: number; acorns: number; coins: number }>(
        'select reward_id, need_count, acorns, coins from public.collection_rewards order by sort_order, reward_id',
      )
    ).rows;
    // 업데이트 20-C: 도감 조건으로는 못 받는 특별 칭호(숨바꼭질 꿈나무)가 맨 뒤에 자리 표시 행(필요 999개·보상 없음)으로 있다
    expect(rows).toEqual([
      ...COLLECTION_REWARDS.map((r) => ({ reward_id: r.id, need_count: r.needCount, acorns: r.acorns, coins: r.coins })),
      ...SPECIAL_TITLES.map((t) => ({ reward_id: t.id, need_count: 999, acorns: 0, coins: 0 })),
      // 업데이트 26-B: 주민 ♥5 칭호 12개도 자리 표시 행
      ...FRIEND_TITLES.map((t) => t.id).sort().map((id) => ({ reward_id: id, need_count: 999, acorns: 0, coins: 0 })),
    ]);
    const items = (await pg.query<{ reward_id: string; item_id: string }>('select reward_id, item_id from public.collection_reward_items order by reward_id, item_id')).rows;
    const expected = COLLECTION_REWARDS.flatMap((r) => (r.items ?? []).map((item_id) => ({ reward_id: r.id, item_id }))).sort(
      (a, b) => a.reward_id.localeCompare(b.reward_id) || a.item_id.localeCompare(b.item_id),
    );
    expect(items).toEqual(expected);
  });

  it('요리 11종이 모두 도감 아이템이다', () => {
    const ids = new Set(COLLECTIBLES.map((c) => c.id));
    for (const r of COOK_RECIPES) expect(ids.has(r.id)).toBe(true);
  });
});

describe('요리하기 (lf_cook)', () => {
  it('재료가 줄고 요리 1개가 가방·도감에 들어간다', async () => {
    const u = await newPlayer({ mushroom: 4, branch: 1 });
    const r = await cooking.cook(u, villageId, randomUUID(), 'mushroom_saute');
    expect(r).toMatchObject({ ok: true, recipeId: 'mushroom_saute', newEntries: ['mushroom_saute'] });
    expect(await qty(u, 'mushroom')).toBe(1);
    expect(await qty(u, 'branch')).toBe(0);
    expect(await qty(u, 'mushroom_saute')).toBe(1);
  });

  it('재료가 하나라도 모자라면 아무것도 바뀌지 않는다', async () => {
    const u = await newPlayer({ crucian: 1, branch: 1 });
    expect(await cooking.cook(u, villageId, randomUUID(), 'grilled_fish')).toEqual({ ok: false, code: 'not_enough_items' });
    expect(await qty(u, 'crucian')).toBe(1);
    expect(await qty(u, 'branch')).toBe(1);
    expect(await qty(u, 'grilled_fish')).toBe(0);
  });

  it('같은 요청 id 는 한 번만, 다른 요리로 재사용하면 충돌', async () => {
    const u = await newPlayer({ lemon: 4 });
    const id = randomUUID();
    expect(await cooking.cook(u, villageId, id, 'lemonade')).toMatchObject({ ok: true });
    expect(await cooking.cook(u, villageId, id, 'lemonade')).toMatchObject({ ok: true, duplicate: true, newEntries: [] });
    expect(await qty(u, 'lemon')).toBe(2);
    expect(await qty(u, 'lemonade')).toBe(1);
    expect(await cooking.cook(u, villageId, id, 'apple_pie')).toEqual({ ok: false, code: 'request_conflict' });
  });

  it('모르는 요리 · 마을 주민이 아니면 거절', async () => {
    const u = await newPlayer({ apple: 9 });
    expect(await cooking.cook(u, villageId, randomUUID(), 'magic_cake')).toEqual({ ok: false, code: 'unknown_recipe' });
    const other = (await pg.query<{ id: string }>(`insert into public.villages (name, owner_id) values ('다른 마을', $1) returning id`, [u])).rows[0].id;
    expect(await cooking.cook(u, other, randomUUID(), 'apple_pie')).toEqual({ ok: false, code: 'not_member' });
  });
});

describe('요리 먹기 (lf_use_consumable 이 consumable_items 를 본다)', () => {
  it('요리도 1개 줄고, 복숭아도 여전히 먹을 수 있다', async () => {
    const u = await newPlayer({ forest_bento: 2, peach: 1, mushroom: 3 });
    expect(await consumable.use(u, randomUUID(), 'forest_bento')).toMatchObject({ ok: true, itemId: 'forest_bento' });
    expect(await qty(u, 'forest_bento')).toBe(1);
    expect(await consumable.use(u, randomUUID(), 'peach')).toMatchObject({ ok: true });
    expect(await qty(u, 'peach')).toBe(0);
    expect(await consumable.use(u, randomUUID(), 'mushroom')).toEqual({ ok: false, code: 'not_consumable' });
  });
});

describe('도감 보상과 칭호', () => {
  const five = ['branch', 'apple', 'mushroom', 'raspberry', 'minnow'];

  it('처음엔 받은 보상도 칭호도 없다', async () => {
    const u = await newPlayer();
    expect(await collection.state(u)).toEqual({ claimed: [], activeTitle: null });
  });

  it('조건이 모자라면 거절, 채우면 도토리·은화를 받고 첫 칭호가 자동으로 달린다', async () => {
    const u = await newPlayer({}, five.slice(0, 4));
    expect(await collection.claim(u, villageId, 'sprout_collector')).toEqual({ ok: false, code: 'not_enough_entries' });
    await pg.query('insert into public.collection_entries (user_id, item_id) values ($1, $2)', [u, five[4]]);
    const r = await collection.claim(u, villageId, 'sprout_collector');
    expect(r).toMatchObject({ ok: true, rewardId: 'sprout_collector', state: { claimed: ['sprout_collector'], activeTitle: 'sprout_collector' } });
    expect(await acorns(u)).toBe(30);
    // 두 번 받아도 한 번만
    expect(await collection.claim(u, villageId, 'sprout_collector')).toMatchObject({ ok: true, duplicate: true });
    expect(await acorns(u)).toBe(30);
  });

  it('묶음 보상은 그 묶음만 센다 · 은화도 받는다 · 이미 칭호가 있으면 바꾸지 않는다', async () => {
    const pond = COLLECTION_REWARDS.find((r) => r.id === 'pond_friend')!;
    const u = await newPlayer({}, [...new Set([...five, ...(pond.items ?? [])])]);
    await collection.claim(u, villageId, 'sprout_collector');
    const r = await collection.claim(u, villageId, 'pond_friend');
    expect(r).toMatchObject({ ok: true, state: { activeTitle: 'sprout_collector' } });
    expect(await qty(u, 'silver_coin')).toBe(pond.coins);
    expect(await acorns(u)).toBe(30 + pond.acorns);

    const v = await newPlayer({}, five);
    expect(await collection.claim(v, villageId, 'pond_friend')).toEqual({ ok: false, code: 'not_enough_entries' });
    expect(await collection.claim(v, villageId, 'no_such')).toEqual({ ok: false, code: 'unknown_reward' });
  });

  it('칭호 달기·떼기: 받은 칭호만', async () => {
    const u = await newPlayer({}, five);
    expect(await collection.setTitle(u, 'sprout_collector')).toEqual({ ok: false, code: 'not_owned' });
    await collection.claim(u, villageId, 'sprout_collector');
    expect(await collection.setTitle(u, null)).toEqual({ ok: true, state: { claimed: ['sprout_collector'], activeTitle: null } });
    expect(await collection.setTitle(u, 'sprout_collector')).toEqual({ ok: true, state: { claimed: ['sprout_collector'], activeTitle: 'sprout_collector' } });
  });

  it('브라우저(anon·authenticated)는 함수를 직접 부를 수 없다', async () => {
    const u = await newPlayer();
    await expect(
      pg.transaction(async (tx) => {
        await tx.exec('set local role authenticated');
        await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: u, role: 'authenticated' })]);
        await tx.query('select public.lf_collection_claim($1, $2, $3)', [u, villageId, 'sprout_collector']);
      }),
    ).rejects.toThrow();
  });
});
