/**
 * 업데이트 17 보스 보상 DB — 로컬 PGlite 에서 실제 마이그레이션 SQL 을 그대로 실행해 확인한다.
 * (실제 운영 Supabase 가 아니다. 운영 DB 의 RLS·권한 상태는 이 테스트로 확인되지 않는다)
 */
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { bossDayKey, bossReward, type Reward } from '@little-forest/shared';
import { openLocalDatabase } from './pgliteDb';
import { createLocalAuth, type LocalAuth } from '../dev/localAuth';
import { monsterRepo, type MonsterRepo } from './monsterRepo';

let pg: PGlite;
let auth: LocalAuth;
let monsters: MonsterRepo;
let villageId = '';
let n = 0;
const today = bossDayKey(Date.now());

async function newPlayer(member = true): Promise<string> {
  const u = (await auth.createUser(`boss${++n}@test.local`, 'password-1234', `보스${n}`)).userId;
  if (member) await pg.query('insert into public.village_members (village_id, user_id) values ($1, $2)', [villageId, u]);
  await pg.query('insert into public.player_progress (user_id, currency) values ($1, 0)', [u]);
  return u;
}

const qty = async (u: string, item: string) =>
  (await pg.query<{ q: number }>('select quantity as q from public.inventory_items where user_id = $1 and item_id = $2', [u, item])).rows[0]?.q ?? 0;
const acorns = async (u: string) => (await pg.query<{ c: number }>('select currency as c from public.player_progress where user_id = $1', [u])).rows[0].c;
const raw = (u: string, day: string, reward: unknown) =>
  pg
    .query<{ r: Record<string, unknown> }>('select public.lf_boss_reward($1, $2, $3::date, $4, $5, $6, false) as r', [u, villageId, day, randomUUID(), 'elderoak', JSON.stringify(reward)])
    .then((x) => x.rows[0].r);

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
  monsters = monsterRepo(local.db);
  const owner = (await auth.createUser('boss-owner@test.local', 'password-1234', '촌장')).userId;
  villageId = (await pg.query<{ id: string }>(`insert into public.villages (name, owner_id) values ('보스 마을', $1) returning id`, [owner])).rows[0].id;
});

describe('보스 보상 (lf_boss_reward · lf_boss_defeated)', () => {
  it('보상(은색 동전·도토리·재료)이 들어가고, 마을 보스는 오늘 잡힘으로 남는다', async () => {
    expect(await monsters.bossDefeated(villageId, today, 'elderoak')).toBe(false);
    const u = await newPlayer();
    const reward = bossReward(true, () => 0);
    const r = await monsters.grantBossReward(u, villageId, today, 'elderoak', reward, true);
    expect(r).toMatchObject({ ok: true });
    if (r.ok) expect(r.already).toBeUndefined();
    expect(await qty(u, 'silver_coin')).toBe(reward.coins);
    expect(await qty(u, 'diamond')).toBe(2);
    expect(await qty(u, 'gold_ore')).toBe(2);
    expect(await acorns(u)).toBe(250);
    expect(await monsters.bossDefeated(villageId, today, 'elderoak')).toBe(true);
  });

  it('한 사람은 하루에 한 번만 (동시에 여러 번 와도)', async () => {
    const u = await newPlayer();
    const reward = bossReward(false, () => 0.99);
    const rs = await Promise.all([1, 2, 3].map(() => monsters.grantBossReward(u, villageId, today, 'elderoak', reward, false)));
    expect(rs.every((r) => r.ok)).toBe(true);
    expect(rs.filter((r) => r.ok && !r.already)).toHaveLength(1);
    expect(await qty(u, 'silver_coin')).toBe(20);
    expect(await acorns(u)).toBe(150);
    // 다음 날이면 다시 받을 수 있다 (오늘 기준 앞뒤 하루까지만 받는다)
    const tomorrow = bossDayKey(Date.now() + 24 * 3600_000);
    expect(await monsters.grantBossReward(u, villageId, tomorrow, 'elderoak', reward, false)).toMatchObject({ ok: true });
    expect(await qty(u, 'silver_coin')).toBe(40);
  });

  it('같은 날 다른 사람은 각자 받는다', async () => {
    const [a, b] = [await newPlayer(), await newPlayer()];
    const reward = bossReward(true, () => 0.5);
    for (const u of [a, b]) expect(await monsters.grantBossReward(u, villageId, today, 'elderoak', reward, true)).toMatchObject({ ok: true });
    expect(await qty(a, 'silver_coin')).toBe(reward.coins);
    expect(await qty(b, 'silver_coin')).toBe(reward.coins);
  });

  it('잘못된 값은 거절: 너무 큰 보상·먼 날짜·마을 구성원 아님', async () => {
    const u = await newPlayer();
    const ok: Reward = { items: [{ itemId: 'silver_coin', quantity: 5 }], currency: 10 };
    expect(await raw(u, today, { items: [{ itemId: 'silver_coin', quantity: 31 }], currency: 0 })).toMatchObject({ ok: false, code: 'bad_request' });
    expect(await raw(u, today, { items: [], currency: 301 })).toMatchObject({ ok: false, code: 'bad_request' });
    expect(await raw(u, today, { items: Array.from({ length: 9 }, (_, i) => ({ itemId: `item${i}`, quantity: 1 })), currency: 0 })).toMatchObject({ ok: false, code: 'bad_request' });
    expect(await raw(u, '2020-01-01', ok)).toMatchObject({ ok: false, code: 'bad_request' });
    const outsider = await newPlayer(false);
    expect(await monsters.grantBossReward(outsider, villageId, today, 'elderoak', ok, false)).toMatchObject({ ok: false, code: 'not_member' });
    expect(await qty(u, 'silver_coin')).toBe(0);
  });

  it('브라우저(anon/authenticated)는 보스 기록을 읽거나 함수를 부를 수 없다', async () => {
    const u = await newPlayer();
    for (const role of ['anon', 'authenticated'] as const) {
      await expect(asBrowser(role, role === 'authenticated' ? u : null, 'select * from public.boss_rewards')).rejects.toThrow();
      await expect(asBrowser(role, role === 'authenticated' ? u : null, 'select * from public.boss_defeats')).rejects.toThrow();
      await expect(
        asBrowser(role, role === 'authenticated' ? u : null, `select public.lf_boss_reward('${u}', '${villageId}', current_date, gen_random_uuid(), 'elderoak', '{"items":[],"currency":0}', false)`),
      ).rejects.toThrow();
      await expect(asBrowser(role, role === 'authenticated' ? u : null, `select public.lf_boss_defeated('${villageId}', current_date, 'elderoak')`)).rejects.toThrow();
    }
  });
});
