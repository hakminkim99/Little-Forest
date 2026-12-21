/**
 * 업데이트 1 분수 소원 DB — 로컬 PGlite 에서 실제 마이그레이션 SQL 을 그대로 실행해 확인한다.
 * 업데이트 24-C: 서버는 lf_throw_coin2(_tracked) 를 쓴다 (선물 표·다이아·58초 쿨타임). 예전 lf_throw_coin 도 그대로 동작하는지 함께 본다.
 * (실제 운영 Supabase 가 아니다. 운영 DB 의 RLS·권한 상태는 이 테스트로 확인되지 않는다)
 */
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { WISH, WISH_GIFT_ITEMS } from '@little-forest/shared';
import type { PGlite } from '@electric-sql/pglite';
import { openLocalDatabase } from './pgliteDb';
import { createLocalAuth, type LocalAuth } from '../dev/localAuth';
import { wishRepo, type WishRepo } from './wishRepo';

let pg: PGlite;
let auth: LocalAuth;
let wishes: WishRepo;
let villageId = '';
let n = 0;

async function newPlayer(coins: number, currency = 0, member = true): Promise<string> {
  const u = (await auth.createUser(`wish${++n}@test.local`, 'password-1234', `소원${n}`)).userId;
  if (member) await pg.query('insert into public.village_members (village_id, user_id) values ($1, $2)', [villageId, u]);
  await pg.query('insert into public.player_progress (user_id, currency) values ($1, $2)', [u, currency]);
  if (coins > 0) await pg.query(`insert into public.inventory_items (user_id, item_id, quantity) values ($1, 'silver_coin', $2)`, [u, coins]);
  return u;
}

const qty = async (u: string, item: string) =>
  (await pg.query<{ q: number }>('select quantity as q from public.inventory_items where user_id = $1 and item_id = $2', [u, item])).rows[0]?.q ?? 0;
const currency = async (u: string) => (await pg.query<{ c: number }>('select currency as c from public.player_progress where user_id = $1', [u])).rows[0].c;
const events = async (u: string) => (await pg.query<{ c: number }>('select count(*)::int as c from public.wish_events where user_id = $1', [u])).rows[0].c;
/** 쿨타임 없이 다시 던질 수 있게 이 사람의 던지기 기록을 2분 앞으로 당긴다 (1분 기다린 것과 같다) */
const cool = (u: string) => pg.query(`update public.wish_events set created_at = created_at - interval '2 minutes' where user_id = $1`, [u]);
const rawThrow2 = (u: string, event: string, reward: unknown) =>
  pg.query<{ r: Record<string, unknown> }>('select public.lf_throw_coin2($1, $2, $3, $4) as r', [u, villageId, event, reward === null ? null : JSON.stringify(reward)]).then((x) => x.rows[0].r);
const rawThrow = (u: string, event: string, kind: string, acorns: number) =>
  pg.query<{ r: Record<string, unknown> }>('select public.lf_throw_coin($1, $2, $3, $4, $5) as r', [u, villageId, event, kind, acorns]).then((x) => x.rows[0].r);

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
  wishes = wishRepo(local.db);
  const owner = (await auth.createUser('wish-owner@test.local', 'password-1234', '촌장')).userId;
  villageId = (await pg.query<{ id: string }>(`insert into public.villages (name, owner_id) values ('분수 마을', $1) returning id`, [owner])).rows[0].id;
});

describe('분수에 은색 동전 던지기 (업데이트 24-C: lf_throw_coin2)', () => {
  it('던지면 동전이 1개 줄고, 마지막 하나를 던지면 가방에서 사라진다', async () => {
    const u = await newPlayer(2);
    const a = await wishes.throwCoin(u, villageId, { kind: 'none' });
    expect(a).toMatchObject({ ok: true, gift: { kind: 'none', amount: 0 }, reward: null, newEntries: [] });
    expect(await qty(u, 'silver_coin')).toBe(1);
    if (a.ok) expect(a.progress.inventory.find((i) => i.itemId === 'silver_coin')?.quantity).toBe(1);
    await cool(u);
    expect((await wishes.throwCoin(u, villageId, { kind: 'none' })).ok).toBe(true);
    expect(await qty(u, 'silver_coin')).toBe(0);
    expect((await pg.query(`select 1 from public.inventory_items where user_id = $1 and item_id = 'silver_coin'`, [u])).rows).toHaveLength(0);
  });

  it('동전이 0개면 거절되고, 아무것도 바뀌지 않는다 (사건 기록·선물도 남지 않음)', async () => {
    const u = await newPlayer(0, 10);
    const r = await wishes.throwCoin(u, villageId, { kind: 'diamond' });
    expect(r).toEqual({ ok: false, code: 'no_coin' });
    expect(await currency(u)).toBe(10);
    expect(await qty(u, 'diamond')).toBe(0);
    expect(await events(u)).toBe(0);
  });

  it('선물은 같은 트랜잭션에서 지급된다: 다이아 1개 · 아이템 n개(도감에도 오름) · 도토리 묶음', async () => {
    const u = await newPlayer(3, 1);
    expect(await wishes.throwCoin(u, villageId, { kind: 'diamond' })).toMatchObject({
      ok: true,
      gift: { kind: 'diamond' },
      reward: { items: [{ itemId: 'diamond', quantity: 1 }], currency: 0 },
    });
    expect(await qty(u, 'diamond')).toBe(1);
    await cool(u);
    const p = await wishes.throwCoin(u, villageId, { kind: 'item', itemId: 'peach', quantity: 2 });
    expect(p).toMatchObject({ ok: true, gift: { kind: 'item' }, newEntries: ['peach'] });
    expect(await qty(u, 'peach')).toBe(2);
    await cool(u);
    expect(await wishes.throwCoin(u, villageId, { kind: 'acorn', amount: 3 })).toMatchObject({ ok: true, gift: { kind: 'acorn', amount: 3 } });
    expect(await currency(u)).toBe(4);
    expect(await qty(u, 'silver_coin')).toBe(0);
  });

  it('같은 사건 id 로 두 번 와도 동전은 한 번만 줄고 선물도 한 번만 들어온다 (쿨타임보다 먼저 확인)', async () => {
    const u = await newPlayer(3, 0);
    const event = randomUUID();
    const first = await wishes.throwCoin(u, villageId, { kind: 'diamond' }, event);
    expect(first).toMatchObject({ ok: true, gift: { kind: 'diamond' } });
    const again = await wishes.throwCoin(u, villageId, { kind: 'diamond' }, event);
    expect(again).toMatchObject({ ok: true, duplicate: true, gift: { kind: 'diamond' } });
    // 다른 선물로 같은 사건 id 를 보내도 앞 결과만
    const third = await wishes.throwCoin(u, villageId, { kind: 'item', itemId: 'apple', quantity: 3 }, event);
    expect(third).toMatchObject({ ok: true, duplicate: true, gift: { kind: 'diamond' }, reward: { items: [{ itemId: 'diamond', quantity: 1 }] } });
    expect(await qty(u, 'silver_coin')).toBe(2);
    expect(await qty(u, 'diamond')).toBe(1);
    expect(await qty(u, 'apple')).toBe(0);
    expect(await events(u)).toBe(1);
  });

  it('동시에 같은 사건 id 가 와도 한 번만 차감된다', async () => {
    const u = await newPlayer(5);
    const event = randomUUID();
    const rs = await Promise.all([1, 2, 3].map(() => wishes.throwCoin(u, villageId, { kind: 'none' }, event)));
    expect(rs.every((r) => r.ok)).toBe(true);
    expect(rs.filter((r) => r.ok && !r.duplicate)).toHaveLength(1);
    expect(await qty(u, 'silver_coin')).toBe(4);
  });

  it('쿨타임: 58초 안의 두 번째 던지기는 cooldown (아무것도 안 바뀜), 기다린 뒤에는 된다', async () => {
    const u = await newPlayer(5);
    expect((await wishes.throwCoin(u, villageId, { kind: 'none' })).ok).toBe(true);
    const second = await wishes.throwCoin(u, villageId, { kind: 'diamond' });
    expect(second).toMatchObject({ ok: false, code: 'cooldown' });
    if (!second.ok) {
      expect(second.retryInMs).toBeGreaterThan(50_000);
      expect(second.retryInMs).toBeLessThanOrEqual(WISH.dbCooldownMs);
    }
    // 동시에 다른 사건 둘이 와도 하나만 통과
    await cool(u);
    const rs = await Promise.all([1, 2].map(() => wishes.throwCoin(u, villageId, { kind: 'none' })));
    expect(rs.filter((r) => r.ok)).toHaveLength(1);
    expect(rs.filter((r) => !r.ok && r.code === 'cooldown')).toHaveLength(1);
    expect(await qty(u, 'silver_coin')).toBe(3);
    expect(await qty(u, 'diamond')).toBe(0);
    // 57초 전 기록 → 아직 cooldown, 59초 전 → 된다 (DB 쿨타임 58초 = WISH.dbCooldownMs)
    await pg.query(`update public.wish_events set created_at = now() - interval '57 seconds' where user_id = $1`, [u]);
    expect(await wishes.throwCoin(u, villageId, { kind: 'none' })).toMatchObject({ ok: false, code: 'cooldown' });
    await pg.query(`update public.wish_events set created_at = now() - interval '59 seconds' where user_id = $1`, [u]);
    expect((await wishes.throwCoin(u, villageId, { kind: 'none' })).ok).toBe(true);
    expect(WISH.dbCooldownMs).toBe(58_000);
  });

  it('표 밖 아이템·범위 밖 개수·다이아 2개·여러 종류·잘못된 값은 bad_request (동전도 그대로)', async () => {
    const u = await newPlayer(4, 0);
    const bad: unknown[] = [
      { items: [{ itemId: 'diamond', quantity: 2 }], currency: 0 },
      { items: [{ itemId: 'gold_ore', quantity: 1 }], currency: 0 },
      { items: [{ itemId: 'silver_coin', quantity: 1 }], currency: 0 },
      { items: [{ itemId: 'koi', quantity: 1 }], currency: 0 },
      { items: [{ itemId: 'apple', quantity: 4 }], currency: 0 },
      { items: [{ itemId: 'apple', quantity: 0 }], currency: 0 },
      { items: [{ itemId: 'clover', quantity: 2 }], currency: 0 },
      { items: [{ itemId: 'acorn', quantity: 5 }], currency: 0 },
      { items: [{ itemId: 'apple', quantity: 1 }, { itemId: 'peach', quantity: 1 }], currency: 0 },
      { items: [{ itemId: 'apple', quantity: 1 }], currency: 3 },
      { items: [], currency: 2 },
      { items: [], currency: 9 },
      { items: [], currency: 'many' },
      { items: 'apple', currency: 0 },
      [1, 2],
    ];
    for (const r of bad) expect(await rawThrow2(u, randomUUID(), r), JSON.stringify(r)).toEqual({ ok: false, code: 'bad_request' });
    expect(await qty(u, 'silver_coin')).toBe(4);
    expect(await currency(u)).toBe(0);
    expect(await events(u)).toBe(0);
  });

  it('표 일치: wish_gift_items == WISH_GIFT_ITEMS (shared)', async () => {
    const rows = (await pg.query<{ item_id: string; min_qty: number; max_qty: number }>('select item_id, min_qty, max_qty from public.wish_gift_items order by item_id')).rows;
    expect(rows.map((r) => ({ itemId: r.item_id, min: r.min_qty, max: r.max_qty }))).toEqual(
      [...WISH_GIFT_ITEMS].map((r) => ({ itemId: r.itemId, min: r.min, max: r.max })).sort((a, b) => (a.itemId < b.itemId ? -1 : 1)),
    );
    // 표의 모든 아이템은 범위의 끝값으로 받을 수 있다
    const u = await newPlayer(WISH_GIFT_ITEMS.length * 2);
    for (const r of WISH_GIFT_ITEMS) {
      for (const n of [r.min, r.max]) {
        await cool(u);
        const reward = r.itemId === 'acorn' ? { items: [], currency: n } : { items: [{ itemId: r.itemId, quantity: n }], currency: 0 };
        expect(await rawThrow2(u, randomUUID(), reward), `${r.itemId} ${n}`).toMatchObject({ ok: true });
      }
    }
  });

  it('마을 구성원이 아니면 거절', async () => {
    const u = await newPlayer(2, 0, false);
    expect(await wishes.throwCoin(u, villageId, { kind: 'none' })).toEqual({ ok: false, code: 'not_member' });
    expect(await qty(u, 'silver_coin')).toBe(2);
  });

  it('브라우저(anon·authenticated)는 함수를 부를 수 없고 기록·선물 표를 읽을 수 없다', async () => {
    const u = await newPlayer(2);
    await wishes.throwCoin(u, villageId, { kind: 'none' });
    for (const role of ['anon', 'authenticated'] as const) {
      const who = role === 'anon' ? null : u;
      await expect(asBrowser(role, who, `select public.lf_throw_coin('${u}', '${villageId}', '${randomUUID()}', 'none', 0)`)).rejects.toThrow();
      await expect(asBrowser(role, who, `select public.lf_throw_coin2('${u}', '${villageId}', '${randomUUID()}', null)`)).rejects.toThrow();
      await expect(asBrowser(role, who, `select public.lf_throw_coin2_tracked('${u}', '${villageId}', '${randomUUID()}', null)`)).rejects.toThrow();
      await expect(asBrowser(role, who, 'select * from public.wish_events')).rejects.toThrow();
      await expect(asBrowser(role, who, 'select * from public.wish_gift_items')).rejects.toThrow();
    }
    expect(await qty(u, 'silver_coin')).toBe(1);
  });
});

describe('예전 lf_throw_coin (DB 에 그대로 남음, 서버는 쓰지 않음)', () => {
  it('예전 선물(도토리·네잎클로버)도 그대로 동작한다', async () => {
    const u = await newPlayer(2, 1);
    expect(await rawThrow(u, randomUUID(), 'acorn', 3)).toMatchObject({ ok: true, gift: { kind: 'acorn', amount: 3 } });
    expect(await currency(u)).toBe(4);
    expect(await rawThrow(u, randomUUID(), 'clover', 0)).toMatchObject({ ok: true, gift: { kind: 'clover', amount: 0 }, newEntries: ['clover'] });
    expect(await qty(u, 'clover')).toBe(1);
    expect(await qty(u, 'silver_coin')).toBe(0);
  });

  it('정해진 범위 밖의 선물·잘못된 값은 거절 (동전도 그대로)', async () => {
    const u = await newPlayer(4, 0);
    for (const [kind, acorns] of [['acorn', 2], ['acorn', 9], ['acorn', 1000], ['clover', 3], ['none', 5], ['gold', 0], ['item', 0], ['diamond', 0]] as const) {
      expect(await rawThrow(u, randomUUID(), kind, acorns), `${kind} ${acorns}`).toEqual({ ok: false, code: 'bad_request' });
    }
    expect(await qty(u, 'silver_coin')).toBe(4);
    expect(await currency(u)).toBe(0);
  });
});
