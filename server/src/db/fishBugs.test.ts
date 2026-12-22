/**
 * 업데이트 22-C 계절 물고기 · 곤충 도감 DB — 로컬 PGlite 에서 실제 마이그레이션 SQL 을 그대로 실행해 확인한다.
 */
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { FRIEND_TITLES, BUG_DEFS, COLLECTIBLES, COLLECTION_REWARDS, SELL_PRICES, getCollectionReward } from '@little-forest/shared';
import { openLocalDatabase } from './pgliteDb';
import { createLocalAuth, type LocalAuth } from '../dev/localAuth';
import { activityRepo, type ActivityRepo } from './activityRepo';

let pg: PGlite;
let auth: LocalAuth;
let repo: ActivityRepo;
let villageId = '';
let n = 0;

async function newPlayer(member = true): Promise<string> {
  const u = (await auth.createUser(`bug${++n}@test.local`, 'password-1234', `채집가${n}`)).userId;
  if (member) await pg.query('insert into public.village_members (village_id, user_id) values ($1, $2)', [villageId, u]);
  await pg.query('insert into public.player_progress (user_id, currency) values ($1, 0)', [u]);
  return u;
}
const qty = async (u: string, item: string) =>
  (await pg.query<{ q: number }>('select quantity as q from public.inventory_items where user_id = $1 and item_id = $2', [u, item])).rows[0]?.q ?? 0;
const entries = async (u: string) => (await pg.query<{ item_id: string }>('select item_id from public.collection_entries where user_id = $1', [u])).rows.map((r) => r.item_id);

beforeAll(async () => {
  const local = await openLocalDatabase();
  pg = local.pg;
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  repo = activityRepo(local.db);
  const owner = (await auth.createUser('bug-owner@test.local', 'password-1234', '촌장')).userId;
  villageId = (await pg.query<{ id: string }>(`insert into public.villages (name, owner_id) values ('곤충 마을', $1) returning id`, [owner])).rows[0].id;
});

describe('곤충 잡기 (lf_bug_catch)', () => {
  it('잡으면 가방에 1마리, 처음이면 도감에 기록된다', async () => {
    const u = await newPlayer();
    const r = await repo.bugCatch(u, villageId, 'firefly', randomUUID());
    expect(r).toMatchObject({ ok: true, newEntries: ['firefly'] });
    expect(await qty(u, 'firefly')).toBe(1);
    expect(await entries(u)).toContain('firefly');
    const again = await repo.bugCatch(u, villageId, 'firefly', randomUUID());
    expect(again).toMatchObject({ ok: true, newEntries: [] });
    expect(await qty(u, 'firefly')).toBe(2);
  });

  it('같은 사건 id 를 두 번 보내도 한 번만 받는다', async () => {
    const u = await newPlayer();
    const ev = randomUUID();
    expect((await repo.bugCatch(u, villageId, 'ladybug', ev)).ok).toBe(true);
    expect(await repo.bugCatch(u, villageId, 'ladybug', ev)).toMatchObject({ ok: true, duplicate: true, newEntries: [] });
    expect(await qty(u, 'ladybug')).toBe(1);
  });

  it('모르는 곤충·마을 구성원이 아닌 사람은 거절 — 아무것도 바뀌지 않는다', async () => {
    const u = await newPlayer();
    expect(await repo.bugCatch(u, villageId, 'diamond', randomUUID())).toEqual({ ok: false, code: 'unknown_bug' });
    expect(await qty(u, 'diamond')).toBe(0);
    const stranger = await newPlayer(false);
    expect(await repo.bugCatch(stranger, villageId, 'ladybug', randomUUID())).toEqual({ ok: false, code: 'not_member' });
    expect(await qty(stranger, 'ladybug')).toBe(0);
  });
});

describe('표 일치 (shared 와 DB)', () => {
  it('bug_kinds == BUG_DEFS', async () => {
    const rows = (await pg.query<{ bug_id: string }>('select bug_id from public.bug_kinds order by bug_id')).rows.map((r) => r.bug_id);
    expect(rows).toEqual(BUG_DEFS.map((b) => b.itemId).sort());
  });

  it('곤충은 포근이에게 SELL_PRICES 값으로 팔 수 있고, 물고기는 여전히 팔 수 없다', async () => {
    const rows = (await pg.query<{ product_id: string; unit_price: number }>(`select product_id, unit_price from public.shop_products where trade_type = 'sell'`)).rows;
    const sell = Object.fromEntries(rows.map((r) => [r.product_id, r.unit_price]));
    for (const b of BUG_DEFS) expect(sell[b.itemId], b.itemId).toBe((SELL_PRICES as Record<string, number>)[b.itemId]);
    for (const c of COLLECTIBLES.filter((x) => x.category === 'fish')) expect(sell[c.id], c.id).toBeUndefined();
  });

  it('도감 보상: 곤충 친구 10종 · 바다 낚시꾼 5종 · 전설 79종, 연못의 친구는 처음 3종 그대로', async () => {
    const items = async (id: string) =>
      (await pg.query<{ item_id: string }>('select item_id from public.collection_reward_items where reward_id = $1 order by item_id', [id])).rows.map((r) => r.item_id);
    for (const id of ['bug_friend', 'sea_angler', 'forest_legend', 'pond_friend']) {
      expect(await items(id), id).toEqual([...getCollectionReward(id)!.items!].sort());
    }
    expect(await items('pond_friend')).toEqual(['crucian', 'koi', 'minnow']);
    const order = (await pg.query<{ reward_id: string }>('select reward_id from public.collection_rewards order by sort_order, reward_id')).rows.map((r) => r.reward_id);
    // 특별 칭호 자리 표시 행: 숨바꼭질 꿈나무(20-C) · 동굴 정복자(23-C) · 주민 친밀도 칭호 12개(26-B)
    expect(order).toEqual([...COLLECTION_REWARDS.map((r) => r.id), 'hide_seek_dreamer', 'cave_conqueror', ...FRIEND_TITLES.map((t) => t.id).sort()]);
    const legend = (await pg.query<{ need_count: number }>(`select need_count from public.collection_rewards where reward_id = 'forest_legend'`)).rows[0];
    expect(legend.need_count).toBe(79);
  });
});
