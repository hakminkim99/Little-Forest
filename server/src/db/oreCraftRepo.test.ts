/**
 * 업데이트 25-B 구리·철 도구·장식물 DB — 로컬 PGlite 에서 실제 마이그레이션 SQL 을 그대로 실행해 확인한다.
 * (실제 운영 Supabase 가 아니다)
 */
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { ORE_CRAFTS } from '@little-forest/shared';
import { openLocalDatabase } from './pgliteDb';
import { createLocalAuth, type LocalAuth } from '../dev/localAuth';
import { smithRepo, type SmithRepo } from './smithRepo';

let pg: PGlite;
let auth: LocalAuth;
let smith: SmithRepo;
let villageId = '';
let n = 0;

async function newPlayer(bag: Record<string, number> = {}, member = true): Promise<string> {
  const u = (await auth.createUser(`ore${++n}@test.local`, 'password-1234', `광부${n}`)).userId;
  if (member) await pg.query('insert into public.village_members (village_id, user_id) values ($1, $2)', [villageId, u]);
  await pg.query('insert into public.player_progress (user_id, currency) values ($1, 0)', [u]);
  for (const [item, q] of Object.entries(bag)) {
    await pg.query('insert into public.inventory_items (user_id, item_id, quantity) values ($1, $2, $3)', [u, item, q]);
  }
  return u;
}
const qty = async (u: string, item: string) =>
  (await pg.query<{ q: number }>('select quantity as q from public.inventory_items where user_id = $1 and item_id = $2', [u, item])).rows[0]?.q ?? 0;
const decos = async (u: string, item: string) =>
  (await pg.query<{ q: number }>('select quantity as q from public.owned_decorations where user_id = $1 and item_id = $2', [u, item])).rows[0]?.q ?? 0;
const events = async (u: string) => (await pg.query<{ c: number }>('select count(*)::int as c from public.smith_make_events where user_id = $1', [u])).rows[0].c;

const PICKAXE_BAG = { iron_ore: 8, copper_ore: 4, branch: 4, silver_coin: 25 };

beforeAll(async () => {
  const local = await openLocalDatabase();
  pg = local.pg;
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  smith = smithRepo(local.db);
  const owner = (await auth.createUser('ore-owner@test.local', 'password-1234', '촌장')).userId;
  villageId = (await pg.query<{ id: string }>(`insert into public.villages (name, owner_id) values ('광석 마을', $1) returning id`, [owner])).rows[0].id;
});

describe('구리·철 만드는 법 (smith_make_items · smith_make_costs)', () => {
  it('DB 표가 shared/src/data/oreCrafts.ts 와 똑같다', async () => {
    const items = (await pg.query<{ item_id: string; kind: string }>('select item_id, kind from public.smith_make_items order by item_id')).rows;
    expect(items).toEqual(ORE_CRAFTS.map((c) => ({ item_id: c.id, kind: c.kind })).sort((a, b) => a.item_id.localeCompare(b.item_id)));
    const costs = (
      await pg.query<{ item_id: string; material_id: string; qty: number }>('select item_id, material_id, qty from public.smith_make_costs order by item_id, material_id')
    ).rows;
    const expected = ORE_CRAFTS.flatMap((c) => c.costs.map((x) => ({ item_id: c.id, material_id: x.itemId, qty: x.quantity }))).sort(
      (a, b) => a.item_id.localeCompare(b.item_id) || a.material_id.localeCompare(b.material_id),
    );
    expect(costs).toEqual(expected);
  });
});

describe('도구·장식물 만들기 (lf_smith_make)', () => {
  it('철 곡괭이: 재료가 딱 맞게 줄고(0 이 되면 지움) 도구가 생긴다. 장비 정보에 tools', async () => {
    const u = await newPlayer({ ...PICKAXE_BAG, iron_ore: 10 });
    expect((await smith.equipment(u)).tools).toEqual([]);
    const r = await smith.make(u, villageId, randomUUID(), 'iron_pickaxe');
    expect(r).toMatchObject({ ok: true, itemId: 'iron_pickaxe', kind: 'tool', equipment: { tools: ['iron_pickaxe'] } });
    expect(await qty(u, 'iron_ore')).toBe(2);
    expect(await qty(u, 'copper_ore')).toBe(0);
    expect(await qty(u, 'branch')).toBe(0);
    expect(await qty(u, 'silver_coin')).toBe(0);
    expect(await smith.equipment(u)).toEqual({ weapon: 0, armor: 0, weaponPlus: 0, tools: ['iron_pickaxe'] });
  });

  it('도구를 두 번 만들면 거절 (재료 그대로)', async () => {
    const u = await newPlayer({ iron_ore: 16, copper_ore: 8, branch: 8, silver_coin: 50 });
    expect((await smith.make(u, villageId, randomUUID(), 'iron_pickaxe')).ok).toBe(true);
    expect(await smith.make(u, villageId, randomUUID(), 'iron_pickaxe')).toEqual({ ok: false, code: 'already_have' });
    expect(await qty(u, 'iron_ore')).toBe(8);
    expect(await events(u)).toBe(1);
  });

  it('재료가 하나라도 모자라면 아무것도 안 바뀐다', async () => {
    const u = await newPlayer({ ...PICKAXE_BAG, silver_coin: 24 });
    expect(await smith.make(u, villageId, randomUUID(), 'iron_pickaxe')).toEqual({ ok: false, code: 'not_enough_items' });
    expect(await qty(u, 'iron_ore')).toBe(8);
    expect(await qty(u, 'silver_coin')).toBe(24);
    expect((await smith.equipment(u)).tools).toEqual([]);
    expect(await events(u)).toBe(0);
  });

  it('같은 요청 두 번 → 한 번만 (두 번째는 duplicate), 같은 id 로 다른 물건이면 거절', async () => {
    const u = await newPlayer({ copper_ore: 20, silver_coin: 20 });
    const id = randomUUID();
    expect(await smith.make(u, villageId, id, 'copper_lantern')).toMatchObject({ ok: true, kind: 'decoration' });
    expect(await smith.make(u, villageId, id, 'copper_lantern')).toMatchObject({ ok: true, duplicate: true, itemId: 'copper_lantern' });
    expect(await decos(u, 'copper_lantern')).toBe(1);
    expect(await qty(u, 'copper_ore')).toBe(16);
    expect(await smith.make(u, villageId, id, 'iron_weathervane')).toEqual({ ok: false, code: 'request_conflict' });
  });

  it('장식물은 여러 번 만들 수 있고, 진행 정보의 장식물에 보인다', async () => {
    const u = await newPlayer({ iron_ore: 6, copper_ore: 4, silver_coin: 8 });
    expect((await smith.make(u, villageId, randomUUID(), 'iron_weathervane')).ok).toBe(true);
    const r = await smith.make(u, villageId, randomUUID(), 'iron_weathervane');
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.progress.decorations.find((d) => d.itemId === 'iron_weathervane')?.quantity).toBe(2);
    expect(await decos(u, 'iron_weathervane')).toBe(2);
    expect(await qty(u, 'iron_ore')).toBe(0);
  });

  it('모르는 물건·형식 오류·마을 사람이 아님은 거절', async () => {
    const u = await newPlayer({ diamond: 5 });
    expect(await smith.make(u, villageId, randomUUID(), 'diamond' as never)).toEqual({ ok: false, code: 'unknown_item' });
    expect(await smith.make(u, villageId, randomUUID(), 'DROP TABLE' as never)).toEqual({ ok: false, code: 'bad_request' });
    const outsider = await newPlayer(PICKAXE_BAG, false);
    expect(await smith.make(outsider, villageId, randomUUID(), 'iron_pickaxe')).toEqual({ ok: false, code: 'not_member' });
    expect(await qty(outsider, 'iron_ore')).toBe(8);
  });

  it('장식물이 999 개면 더 만들지 않는다 (재료 그대로)', async () => {
    const u = await newPlayer({ copper_ore: 4, silver_coin: 3 });
    await pg.query(`insert into public.owned_decorations (user_id, item_id, quantity) values ($1, 'copper_lantern', 999)`, [u]);
    expect(await smith.make(u, villageId, randomUUID(), 'copper_lantern')).toEqual({ ok: false, code: 'too_many' });
    expect(await qty(u, 'copper_ore')).toBe(4);
  });

  it('브라우저(anon·authenticated)는 함수를 부를 수 없다', async () => {
    const u = await newPlayer(PICKAXE_BAG);
    for (const role of ['anon', 'authenticated'] as const) {
      await expect(
        pg.transaction(async (tx) => {
          await tx.exec(`set local role ${role}`);
          await tx.query(`select public.lf_smith_make($1, $2, $3, 'iron_pickaxe')`, [u, villageId, randomUUID()]);
        }),
      ).rejects.toThrow();
    }
    expect(await qty(u, 'iron_ore')).toBe(8);
  });
});
