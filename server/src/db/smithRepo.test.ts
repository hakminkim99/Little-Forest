/**
 * 업데이트 8-3C 대장간 DB — 로컬 PGlite 에서 실제 마이그레이션 SQL 을 그대로 실행해 확인한다.
 * (실제 운영 Supabase 가 아니다. 운영 DB 의 RLS·권한 상태는 이 테스트로 확인되지 않는다)
 */
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { EQUIPMENT_RECIPES, nextRecipe } from '@little-forest/shared';
import { openLocalDatabase } from './pgliteDb';
import { createLocalAuth, type LocalAuth } from '../dev/localAuth';
import { smithRepo, type SmithRepo } from './smithRepo';

let pg: PGlite;
let auth: LocalAuth;
let smith: SmithRepo;
let villageId = '';
let n = 0;

async function newPlayer(bag: Record<string, number> = {}, member = true): Promise<string> {
  const u = (await auth.createUser(`smith${++n}@test.local`, 'password-1234', `대장${n}`)).userId;
  if (member) await pg.query('insert into public.village_members (village_id, user_id) values ($1, $2)', [villageId, u]);
  await pg.query('insert into public.player_progress (user_id, currency) values ($1, 0)', [u]);
  for (const [item, q] of Object.entries(bag)) {
    await pg.query('insert into public.inventory_items (user_id, item_id, quantity) values ($1, $2, $3)', [u, item, q]);
  }
  return u;
}

const qty = async (u: string, item: string) =>
  (await pg.query<{ q: number }>('select quantity as q from public.inventory_items where user_id = $1 and item_id = $2', [u, item])).rows[0]?.q ?? 0;
const trades = async (u: string) => (await pg.query<{ c: number }>('select count(*)::int as c from public.smith_trades where user_id = $1', [u])).rows[0].c;
const setTier = (u: string, weapon: number, armor: number) =>
  pg.query('insert into public.player_equipment (user_id, weapon_tier, armor_tier) values ($1, $2, $3) on conflict (user_id) do update set weapon_tier = $2, armor_tier = $3', [u, weapon, armor]);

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
  smith = smithRepo(local.db);
  const owner = (await auth.createUser('smith-owner@test.local', 'password-1234', '촌장')).userId;
  villageId = (await pg.query<{ id: string }>(`insert into public.villages (name, owner_id) values ('대장간 마을', $1) returning id`, [owner])).rows[0].id;
});

describe('대장간 만드는 법 (smith_recipes)', () => {
  it('DB 표가 shared/src/data/equipment.ts 와 똑같다', async () => {
    const rows = (
      await pg.query<{ slot: string; to_tier: number; branch_qty: number; ore_item_id: string | null; ore_qty: number; coins: number }>(
        'select slot, to_tier, branch_qty, ore_item_id, ore_qty, coins from public.smith_recipes order by slot, to_tier',
      )
    ).rows;
    const expected = EQUIPMENT_RECIPES.map((r) => ({
      slot: r.slot,
      to_tier: r.toTier,
      branch_qty: r.branch,
      ore_item_id: r.ore?.itemId ?? null,
      ore_qty: r.ore?.quantity ?? 0,
      coins: r.coins,
    })).sort((a, b) => a.slot.localeCompare(b.slot) || a.to_tier - b.to_tier);
    expect(rows).toEqual(expected);
  });
});

describe('장비 만들기 (lf_smith_craft)', () => {
  it('처음엔 장비 없음 (0/0)', async () => {
    const u = await newPlayer();
    expect(await smith.equipment(u)).toEqual({ weapon: 0, armor: 0, weaponPlus: 0, tools: [] });
  });

  it('나무 칼: 나뭇가지 10 + 🪙 5 가 줄고 칼이 1 등급이 된다', async () => {
    const u = await newPlayer({ branch: 13, silver_coin: 5 });
    const r = await smith.craft(u, villageId, randomUUID(), 'weapon', 1);
    expect(r).toMatchObject({ ok: true, slot: 'weapon', tier: 1, equipment: { weapon: 1, armor: 0 } });
    if (r.ok) {
      expect(r.progress.inventory.find((i) => i.itemId === 'branch')?.quantity).toBe(3);
      expect(r.progress.inventory.find((i) => i.itemId === 'silver_coin')).toBeUndefined();
    }
    expect(await qty(u, 'branch')).toBe(3);
    expect(await qty(u, 'silver_coin')).toBe(0);
    expect(await smith.equipment(u)).toEqual({ weapon: 1, armor: 0, weaponPlus: 0, tools: [] });
  });

  it('업그레이드: 아래 등급 장비가 사라지고 위 등급이 된다 (구리 갑옷)', async () => {
    const r2 = nextRecipe('armor', 1)!;
    const u = await newPlayer({ branch: r2.branch, copper_ore: r2.ore!.quantity + 1, silver_coin: r2.coins });
    await setTier(u, 0, 1);
    const r = await smith.craft(u, villageId, randomUUID(), 'armor', 2);
    expect(r).toMatchObject({ ok: true, tier: 2, equipment: { weapon: 0, armor: 2 } });
    expect(await qty(u, 'copper_ore')).toBe(1);
    expect(await qty(u, 'branch')).toBe(0);
  });

  it('재료가 하나라도 모자라면 거절하고 아무것도 줄지 않는다', async () => {
    const r2 = nextRecipe('weapon', 1)!; // 구리 칼
    const u = await newPlayer({ branch: 99, copper_ore: r2.ore!.quantity - 1, silver_coin: 999 });
    await setTier(u, 1, 0);
    expect(await smith.craft(u, villageId, randomUUID(), 'weapon', 2)).toEqual({ ok: false, code: 'not_enough_items' });
    expect(await qty(u, 'branch')).toBe(99);
    expect(await qty(u, 'copper_ore')).toBe(r2.ore!.quantity - 1);
    expect(await qty(u, 'silver_coin')).toBe(999);
    expect(await smith.equipment(u)).toEqual({ weapon: 1, armor: 0, weaponPlus: 0, tools: [] });
    expect(await trades(u)).toBe(0);
  });

  it('같은 요청을 두 번 (동시에) 보내도 한 번만 만든다', async () => {
    const u = await newPlayer({ branch: 100, silver_coin: 100 });
    const req = randomUUID();
    const rs = await Promise.all([1, 2, 3].map(() => smith.craft(u, villageId, req, 'weapon', 1)));
    expect(rs.every((r) => r.ok)).toBe(true);
    expect(rs.filter((r) => r.ok && !r.duplicate)).toHaveLength(1);
    expect(await qty(u, 'branch')).toBe(90);
    expect(await qty(u, 'silver_coin')).toBe(95);
    expect(await trades(u)).toBe(1);
    // 같은 id 로 다른 내용이면 거절
    expect(await smith.craft(u, villageId, req, 'armor', 1)).toEqual({ ok: false, code: 'request_conflict' });
  });

  it('등급은 건너뛸 수 없다 (나무 칼에서 바로 철 칼 X), 최고 등급 위로는 안 된다', async () => {
    const u = await newPlayer({ branch: 999, copper_ore: 99, iron_ore: 99, gold_ore: 99, diamond: 99, silver_coin: 9999 });
    await setTier(u, 1, 5);
    expect(await smith.craft(u, villageId, randomUUID(), 'weapon', 3)).toEqual({ ok: false, code: 'wrong_tier' });
    expect(await smith.craft(u, villageId, randomUUID(), 'weapon', 1)).toEqual({ ok: false, code: 'wrong_tier' });
    expect(await smith.craft(u, villageId, randomUUID(), 'armor', 5)).toEqual({ ok: false, code: 'max_tier' });
    expect(await smith.equipment(u)).toEqual({ weapon: 1, armor: 5, weaponPlus: 0, tools: [] });
    expect(await qty(u, 'silver_coin')).toBe(9999);
  });

  it('마을 구성원이 아니거나 값이 이상하면 거절', async () => {
    const outsider = await newPlayer({ branch: 99, silver_coin: 99 }, false);
    expect(await smith.craft(outsider, villageId, randomUUID(), 'weapon', 1)).toEqual({ ok: false, code: 'not_member' });
    const u = await newPlayer({ branch: 99, silver_coin: 99 });
    expect(await smith.craft(u, villageId, randomUUID(), 'shield' as never, 1)).toEqual({ ok: false, code: 'bad_request' });
    expect(await smith.craft(u, villageId, randomUUID(), 'weapon', 6)).toEqual({ ok: false, code: 'bad_request' });
    expect(await qty(u, 'branch')).toBe(99);
  });

  it('브라우저는 함수를 부를 수 없고, 장비 표는 내 것만 읽는다', async () => {
    const u = await newPlayer({ branch: 99, silver_coin: 99 });
    const other = await newPlayer();
    await setTier(u, 2, 1);
    await setTier(other, 3, 3);
    await expect(asBrowser('authenticated', u, `select public.lf_smith_craft('${u}', '${villageId}', '${randomUUID()}', 'weapon', 3)`)).rejects.toThrow();
    await expect(asBrowser('authenticated', u, `select public.lf_my_equipment('${u}')`)).rejects.toThrow();
    await expect(asBrowser('anon', null, 'select * from public.player_equipment')).rejects.toThrow();
    const mine = await asBrowser('authenticated', u, 'select user_id, weapon_tier from public.player_equipment');
    expect(mine).toEqual([{ user_id: u, weapon_tier: 2 }]);
    await expect(asBrowser('authenticated', u, `update public.player_equipment set weapon_tier = 5 where user_id = '${u}'`)).rejects.toThrow();
    await expect(asBrowser('authenticated', u, 'select * from public.smith_trades')).rejects.toThrow();
  });
});
