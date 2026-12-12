/**
 * 업데이트 1 분수 소원 DB — 로컬 PGlite 에서 실제 마이그레이션 SQL 을 그대로 실행해 확인한다.
 * (실제 운영 Supabase 가 아니다. 운영 DB 의 RLS·권한 상태는 이 테스트로 확인되지 않는다)
 */
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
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

describe('분수에 은색 동전 던지기 (lf_throw_coin)', () => {
  it('던지면 동전이 1개 줄고, 마지막 하나를 던지면 가방에서 사라진다', async () => {
    const u = await newPlayer(2);
    const a = await wishes.throwCoin(u, villageId, { kind: 'none' });
    expect(a).toMatchObject({ ok: true, gift: { kind: 'none', amount: 0 }, newEntries: [] });
    expect(await qty(u, 'silver_coin')).toBe(1);
    if (a.ok) expect(a.progress.inventory.find((i) => i.itemId === 'silver_coin')?.quantity).toBe(1);
    expect((await wishes.throwCoin(u, villageId, { kind: 'none' })).ok).toBe(true);
    expect(await qty(u, 'silver_coin')).toBe(0);
    expect((await pg.query(`select 1 from public.inventory_items where user_id = $1 and item_id = 'silver_coin'`, [u])).rows).toHaveLength(0);
  });

  it('동전이 0개면 거절되고, 아무것도 바뀌지 않는다 (사건 기록·선물도 남지 않음)', async () => {
    const u = await newPlayer(0, 10);
    const r = await wishes.throwCoin(u, villageId, { kind: 'acorn', amount: 5 });
    expect(r).toEqual({ ok: false, code: 'no_coin' });
    expect(await currency(u)).toBe(10);
    expect(await events(u)).toBe(0);
  });

  it('같은 사건 id 로 두 번 와도 동전은 한 번만 줄고 선물도 한 번만 들어온다', async () => {
    const u = await newPlayer(3, 0);
    const event = randomUUID();
    const first = await wishes.throwCoin(u, villageId, { kind: 'acorn', amount: 7 }, event);
    expect(first).toMatchObject({ ok: true, gift: { kind: 'acorn', amount: 7 } });
    const again = await wishes.throwCoin(u, villageId, { kind: 'acorn', amount: 7 }, event);
    expect(again).toMatchObject({ ok: true, duplicate: true, gift: { kind: 'acorn', amount: 7 } });
    // 다른 선물로 같은 사건 id 를 보내도 앞 결과만
    const third = await wishes.throwCoin(u, villageId, { kind: 'clover' }, event);
    expect(third).toMatchObject({ ok: true, duplicate: true, gift: { kind: 'acorn', amount: 7 } });
    expect(await qty(u, 'silver_coin')).toBe(2);
    expect(await currency(u)).toBe(7);
    expect(await qty(u, 'clover')).toBe(0);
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

  it('분수의 선물은 같은 트랜잭션에서 지급된다: 도토리 n개 / 네잎클로버 1개 (도감에도 오름)', async () => {
    const u = await newPlayer(2, 1);
    expect(await wishes.throwCoin(u, villageId, { kind: 'acorn', amount: 3 })).toMatchObject({ ok: true, gift: { kind: 'acorn', amount: 3 } });
    expect(await currency(u)).toBe(4);
    const c = await wishes.throwCoin(u, villageId, { kind: 'clover' });
    expect(c).toMatchObject({ ok: true, gift: { kind: 'clover', amount: 0 }, newEntries: ['clover'] });
    expect(await qty(u, 'clover')).toBe(1);
    expect(await qty(u, 'silver_coin')).toBe(0);
  });

  it('정해진 범위 밖의 선물·잘못된 값은 거절 (동전도 그대로)', async () => {
    const u = await newPlayer(4, 0);
    for (const [kind, acorns] of [['acorn', 2], ['acorn', 9], ['acorn', 1000], ['clover', 3], ['none', 5], ['gold', 0]] as const) {
      expect(await rawThrow(u, randomUUID(), kind, acorns), `${kind} ${acorns}`).toEqual({ ok: false, code: 'bad_request' });
    }
    expect(await qty(u, 'silver_coin')).toBe(4);
    expect(await currency(u)).toBe(0);
  });

  it('마을 구성원이 아니면 거절', async () => {
    const u = await newPlayer(2, 0, false);
    expect(await wishes.throwCoin(u, villageId, { kind: 'none' })).toEqual({ ok: false, code: 'not_member' });
    expect(await qty(u, 'silver_coin')).toBe(2);
  });

  it('브라우저(anon·authenticated)는 함수를 부를 수 없고 기록을 읽을 수 없다', async () => {
    const u = await newPlayer(2);
    await wishes.throwCoin(u, villageId, { kind: 'none' });
    for (const role of ['anon', 'authenticated'] as const) {
      await expect(asBrowser(role, role === 'anon' ? null : u, `select public.lf_throw_coin('${u}', '${villageId}', '${randomUUID()}', 'none', 0)`)).rejects.toThrow();
      await expect(asBrowser(role, role === 'anon' ? null : u, 'select * from public.wish_events')).rejects.toThrow();
    }
    expect(await qty(u, 'silver_coin')).toBe(1);
  });
});
