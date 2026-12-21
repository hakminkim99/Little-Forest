/**
 * 업데이트 23-D 다이아 칼 강화 DB — 로컬 PGlite 에서 실제 마이그레이션 SQL 을 그대로 실행해 확인한다.
 */
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { ENHANCE_COSTS } from '@little-forest/shared';
import { openLocalDatabase } from './pgliteDb';
import { createLocalAuth, type LocalAuth } from '../dev/localAuth';
import { smithRepo, type SmithRepo } from './smithRepo';

let pg: PGlite;
let auth: LocalAuth;
let smith: SmithRepo;
let villageId = '';
let n = 0;

async function newPlayer(bag: Record<string, number>, weapon = 5, plus = 0, member = true): Promise<string> {
  const u = (await auth.createUser(`enh${++n}@test.local`, 'password-1234', `강화${n}`)).userId;
  if (member) await pg.query('insert into public.village_members (village_id, user_id) values ($1, $2)', [villageId, u]);
  await pg.query('insert into public.player_progress (user_id, currency) values ($1, 0)', [u]);
  for (const [item, q] of Object.entries(bag)) {
    await pg.query('insert into public.inventory_items (user_id, item_id, quantity) values ($1, $2, $3)', [u, item, q]);
  }
  await pg.query('insert into public.player_equipment (user_id, weapon_tier, armor_tier, weapon_plus) values ($1, $2, 0, $3)', [u, weapon, plus]);
  return u;
}

const qty = async (u: string, item: string) =>
  (await pg.query<{ q: number }>('select quantity as q from public.inventory_items where user_id = $1 and item_id = $2', [u, item])).rows[0]?.q ?? 0;
const plusOf = async (u: string) =>
  (await pg.query<{ p: number; t: number }>('select weapon_plus as p, weapon_tier as t from public.player_equipment where user_id = $1', [u])).rows[0];
const events = async (u: string) => (await pg.query<{ c: number }>('select count(*)::int as c from public.enhance_events where user_id = $1', [u])).rows[0].c;

beforeAll(async () => {
  const local = await openLocalDatabase();
  pg = local.pg;
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  smith = smithRepo(local.db);
  const owner = (await auth.createUser('enh-owner@test.local', 'password-1234', '촌장')).userId;
  villageId = (await pg.query<{ id: string }>(`insert into public.villages (name, owner_id) values ('강화 마을', $1) returning id`, [owner])).rows[0].id;
});

describe('강화 비용표 (enhance_costs)', () => {
  it('DB 표가 shared/src/data/enhance.ts 와 똑같다', async () => {
    const rows = (await pg.query('select to_plus, diamonds, coins, success_permille from public.enhance_costs order by to_plus')).rows;
    expect(rows).toEqual(ENHANCE_COSTS.map((c) => ({ to_plus: c.toPlus, diamonds: c.diamonds, coins: c.coins, success_permille: c.successPermille })));
  });
});

describe('칼 강화 (lf_sword_enhance)', () => {
  it('성공: 💎 1 · 🪙 20 이 줄고 +1 이 된다', async () => {
    const u = await newPlayer({ diamond: 3, silver_coin: 25 });
    const r = await smith.enhance(u, villageId, randomUUID(), 0, true);
    expect(r).toMatchObject({ ok: true, success: true, fromPlus: 0, toPlus: 1, equipment: { weapon: 5, armor: 0, weaponPlus: 1 } });
    expect(await qty(u, 'diamond')).toBe(2);
    expect(await qty(u, 'silver_coin')).toBe(5);
  });

  it('실패: 재료는 들고 한 단계 내려간다 (칼 등급은 그대로)', async () => {
    const u = await newPlayer({ diamond: 6, silver_coin: 70 }, 5, 5);
    const r = await smith.enhance(u, villageId, randomUUID(), 5, false);
    expect(r).toMatchObject({ ok: true, success: false, fromPlus: 5, toPlus: 4 });
    expect(await plusOf(u)).toEqual({ p: 4, t: 5 });
    expect(await qty(u, 'diamond')).toBe(0);
    expect(await qty(u, 'silver_coin')).toBe(0);
  });

  it('+0·+1 에서 실패하면 그대로', async () => {
    const a = await newPlayer({ diamond: 1, silver_coin: 20 }, 5, 0);
    expect(await smith.enhance(a, villageId, randomUUID(), 0, false)).toMatchObject({ ok: true, toPlus: 0 });
    const b = await newPlayer({ diamond: 2, silver_coin: 30 }, 5, 1);
    expect(await smith.enhance(b, villageId, randomUUID(), 1, false)).toMatchObject({ ok: true, toPlus: 1 });
  });

  it('모자라거나 / 다이아 칼이 아니거나 / 수치가 안 맞으면 아무것도 안 바뀐다', async () => {
    const short = await newPlayer({ diamond: 2, silver_coin: 29 }, 5, 1);
    expect(await smith.enhance(short, villageId, randomUUID(), 1, true)).toEqual({ ok: false, code: 'not_enough_items' });
    expect(await qty(short, 'diamond')).toBe(2);
    expect(await plusOf(short)).toEqual({ p: 1, t: 5 });

    const gold = await newPlayer({ diamond: 9, silver_coin: 99 }, 4, 0);
    expect(await smith.enhance(gold, villageId, randomUUID(), 0, true)).toEqual({ ok: false, code: 'not_diamond' });
    expect(await qty(gold, 'diamond')).toBe(9);

    const wrong = await newPlayer({ diamond: 9, silver_coin: 99 }, 5, 3);
    expect(await smith.enhance(wrong, villageId, randomUUID(), 2, true)).toEqual({ ok: false, code: 'plus_mismatch' });
    expect(await qty(wrong, 'silver_coin')).toBe(99);
    expect(await events(wrong)).toBe(0);
  });

  it('+10 에서 더 강화는 거절', async () => {
    const u = await newPlayer({ diamond: 99, silver_coin: 999 }, 5, 10);
    expect(await smith.enhance(u, villageId, randomUUID(), 10, true)).toEqual({ ok: false, code: 'max_plus' });
    expect(await qty(u, 'diamond')).toBe(99);
  });

  it('같은 요청을 두 번 (동시에) 보내도 한 번만', async () => {
    const u = await newPlayer({ diamond: 10, silver_coin: 100 });
    const id = randomUUID();
    const [a, b] = await Promise.all([smith.enhance(u, villageId, id, 0, true), smith.enhance(u, villageId, id, 0, true)]);
    expect([a, b].every((r) => r.ok)).toBe(true);
    expect([a, b].filter((r) => r.ok && r.duplicate)).toHaveLength(1);
    expect(await qty(u, 'diamond')).toBe(9);
    expect(await plusOf(u)).toEqual({ p: 1, t: 5 });
    expect(await events(u)).toBe(1);
  });

  it('마을 구성원이 아니면 거절', async () => {
    const u = await newPlayer({ diamond: 5, silver_coin: 50 }, 5, 0, false);
    expect(await smith.enhance(u, villageId, randomUUID(), 0, true)).toEqual({ ok: false, code: 'not_member' });
  });

  it('lf_my_equipment 에 weaponPlus, 장비 없으면 0', async () => {
    const u = await newPlayer({}, 5, 7);
    expect(await smith.equipment(u)).toEqual({ weapon: 5, armor: 0, weaponPlus: 7, tools: [] });
    const none = (await auth.createUser(`enh-none@test.local`, 'password-1234', '없음')).userId;
    expect(await smith.equipment(none)).toEqual({ weapon: 0, armor: 0, weaponPlus: 0, tools: [] });
  });

  it('갑옷 만들기는 강화 수치에 영향이 없다', async () => {
    const u = await newPlayer({ branch: 20, silver_coin: 10 }, 5, 6);
    const r = await smith.craft(u, villageId, randomUUID(), 'armor', 1);
    expect(r).toMatchObject({ ok: true, equipment: { weapon: 5, armor: 1, weaponPlus: 6 } });
  });

  it('브라우저는 강화 함수를 부를 수 없다', async () => {
    const u = await newPlayer({ diamond: 5, silver_coin: 50 });
    await expect(
      pg.transaction(async (tx) => {
        await tx.exec('set local role authenticated');
        await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: u, role: 'authenticated' })]);
        return tx.query(`select public.lf_sword_enhance($1, $2, $3, 0, true)`, [u, villageId, randomUUID()]);
      }),
    ).rejects.toThrow();
    expect(await qty(u, 'diamond')).toBe(5);
  });
});
