/**
 * 업데이트 23-C 수정 동굴 DB — 로컬 PGlite 에서 실제 마이그레이션 SQL 을 그대로 실행해 확인한다.
 * (실제 운영 Supabase 가 아니다. 운영 DB 의 RLS·권한 상태는 이 테스트로 확인되지 않는다)
 *  - lf_monster_reward2 / lf_boss_reward2 (한도만 넓힘 + 처음 잡으면 칭호)
 *  - 예전 함수(lf_monster_reward / lf_boss_reward)는 예전 한도 그대로
 */
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { bossDayKey, bossReward, bossRewardFor, monsterReward, type Reward } from '@little-forest/shared';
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
  const u = (await auth.createUser(`cave${++n}@test.local`, 'password-1234', `동굴${n}`)).userId;
  if (member) await pg.query('insert into public.village_members (village_id, user_id) values ($1, $2)', [villageId, u]);
  await pg.query('insert into public.player_progress (user_id, currency) values ($1, 0)', [u]);
  return u;
}

const qty = async (u: string, item: string) =>
  (await pg.query<{ q: number }>('select quantity as q from public.inventory_items where user_id = $1 and item_id = $2', [u, item])).rows[0]?.q ?? 0;
const acorns = async (u: string) => (await pg.query<{ c: number }>('select currency as c from public.player_progress where user_id = $1', [u])).rows[0].c;
const activeTitle = async (u: string) => (await pg.query<{ t: string | null }>('select active_title as t from public.player_progress where user_id = $1', [u])).rows[0].t;
const claims = async (u: string) =>
  (await pg.query<{ reward_id: string }>('select reward_id from public.collection_reward_claims where user_id = $1 order by reward_id', [u])).rows.map((r) => r.reward_id);
const boss2 = (u: string, kind: string, reward: unknown, title: string | null, day = today) =>
  pg
    .query<{ r: Record<string, unknown> }>('select public.lf_boss_reward2($1, $2, $3::date, $4, $5, $6, false, $7) as r', [u, villageId, day, randomUUID(), kind, JSON.stringify(reward), title])
    .then((x) => x.rows[0].r);
const monster2 = (u: string, kind: string, reward: unknown) =>
  pg
    .query<{ r: Record<string, unknown> }>('select public.lf_monster_reward2($1, $2, $3, $4, $5) as r', [u, villageId, randomUUID(), kind, JSON.stringify(reward)])
    .then((x) => x.rows[0].r);
const monster1 = (u: string, kind: string, reward: unknown) =>
  pg
    .query<{ r: Record<string, unknown> }>('select public.lf_monster_reward($1, $2, $3, $4, $5) as r', [u, villageId, randomUUID(), kind, JSON.stringify(reward)])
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
  const owner = (await auth.createUser('cave-owner@test.local', 'password-1234', '촌장')).userId;
  villageId = (await pg.query<{ id: string }>(`insert into public.villages (name, owner_id) values ('동굴 마을', $1) returning id`, [owner])).rows[0].id;
});

describe('업데이트 23-C: 수정 동굴 몬스터 보상 (lf_monster_reward2)', () => {
  it('수정거북 동전 20개처럼 예전 한도(10)를 넘는 보상도 들어간다 — 예전 함수는 여전히 거절', async () => {
    const u = await newPlayer();
    // 동전은 가장 많이 (첫 난수), 드롭은 모두 (나머지 난수 0)
    let first = true;
    const reward = monsterReward('crystalturtle', () => (first ? ((first = false), 0.999999) : 0));
    expect(reward.items[0]).toEqual({ itemId: 'silver_coin', quantity: 20 });
    expect(await monster1(u, 'crystalturtle', reward)).toMatchObject({ ok: false, code: 'bad_request' });
    const r = await monsters.grantReward(u, villageId, 'crystalturtle', reward);
    expect(r).toMatchObject({ ok: true });
    expect(await qty(u, 'silver_coin')).toBe(20);
    expect(await qty(u, 'diamond')).toBe(1);
  });

  it('같은 사건 두 번 → 한 번만', async () => {
    const u = await newPlayer();
    const reward: Reward = { items: [{ itemId: 'silver_coin', quantity: 12 }], currency: 0 };
    const event = randomUUID();
    const rs = await Promise.all([1, 2, 3].map(() => monsters.grantReward(u, villageId, 'bluegolem', reward, event)));
    expect(rs.filter((r) => r.ok && !r.duplicate)).toHaveLength(1);
    expect(await qty(u, 'silver_coin')).toBe(12);
  });

  it('잘못된 값은 거절 (도토리·개수 31·9가지·이상한 종류·구성원 아님)', async () => {
    const u = await newPlayer();
    const bad: [string, unknown][] = [
      ['glowbat', { items: [{ itemId: 'silver_coin', quantity: 31 }], currency: 0 }],
      ['glowbat', { items: [{ itemId: 'silver_coin', quantity: 0 }], currency: 0 }],
      ['glowbat', { items: [{ itemId: 'silver_coin', quantity: 1 }], currency: 5 }],
      ['glowbat', { items: Array.from({ length: 9 }, (_, i) => ({ itemId: `item${i}`, quantity: 1 })), currency: 0 }],
      ['Glow_bat', { items: [{ itemId: 'silver_coin', quantity: 1 }], currency: 0 }],
    ];
    for (const [kind, reward] of bad) expect(await monster2(u, kind, reward), JSON.stringify(reward)).toEqual({ ok: false, code: 'bad_request' });
    const outsider = await newPlayer(false);
    expect(await monster2(outsider, 'glowbat', { items: [{ itemId: 'silver_coin', quantity: 1 }], currency: 0 })).toEqual({ ok: false, code: 'not_member' });
    expect(await qty(u, 'silver_coin')).toBe(0);
  });
});

describe('업데이트 23-C: 수정 골렘왕 보상 (lf_boss_reward2)', () => {
  it('큰 보상이 들어가고, 처음 잡으면 칭호 "동굴 정복자"를 받아 바로 단다 (두 번째 날은 칭호 없이)', async () => {
    const u = await newPlayer();
    const reward = bossRewardFor('crystalking', true, () => 0.999999);
    const r = await monsters.grantBossReward(u, villageId, today, 'crystalking', reward, true, randomUUID(), reward.title ?? null);
    expect(r).toMatchObject({ ok: true, title: 'cave_conqueror' });
    expect(await qty(u, 'silver_coin')).toBe(70);
    expect(await qty(u, 'diamond')).toBe(4);
    expect(await acorns(u)).toBe(400);
    expect(await claims(u)).toEqual(['cave_conqueror']);
    expect(await activeTitle(u)).toBe('cave_conqueror');
    expect(await monsters.bossDefeated(villageId, today, 'crystalking')).toBe(true);

    // 다음 날: 보상은 또 받지만 칭호는 이미 있다
    const tomorrow = bossDayKey(Date.now() + 24 * 3600_000);
    const again = await monsters.grantBossReward(u, villageId, tomorrow, 'crystalking', reward, false, randomUUID(), 'cave_conqueror');
    expect(again).toMatchObject({ ok: true });
    if (again.ok) expect(again.title).toBeUndefined();
    expect(await claims(u)).toEqual(['cave_conqueror']);
  });

  it('달고 있는 칭호가 있으면 바꾸지 않는다 (받기만)', async () => {
    const u = await newPlayer();
    await pg.query(`insert into public.collection_reward_claims (user_id, reward_id) values ($1, 'hide_seek_dreamer')`, [u]);
    await pg.query(`update public.player_progress set active_title = 'hide_seek_dreamer' where user_id = $1`, [u]);
    const reward = bossRewardFor('crystalking', false, () => 0);
    expect(await monsters.grantBossReward(u, villageId, today, 'crystalking', reward, false, randomUUID(), 'cave_conqueror')).toMatchObject({ ok: true, title: 'cave_conqueror' });
    expect(await activeTitle(u)).toBe('hide_seek_dreamer');
    expect(await claims(u)).toEqual(['cave_conqueror', 'hide_seek_dreamer']);
  });

  it('하루 한 번은 보스마다 따로: 같은 날 고목왕과 골렘왕 둘 다 받을 수 있고, 같은 보스는 한 번만', async () => {
    const u = await newPlayer();
    const oak = bossReward(false, () => 0);
    expect(await monsters.grantBossReward(u, villageId, today, 'elderoak', oak, false)).toMatchObject({ ok: true });
    const king = bossRewardFor('crystalking', false, () => 0);
    const rs = await Promise.all([1, 2, 3].map(() => monsters.grantBossReward(u, villageId, today, 'crystalking', king, false, randomUUID(), 'cave_conqueror')));
    expect(rs.filter((r) => r.ok && !r.already)).toHaveLength(1);
    expect(rs.filter((r) => r.ok && r.already)).toHaveLength(2);
    expect(await qty(u, 'silver_coin')).toBe(oak.coins + king.coins);
    expect(await claims(u)).toEqual(['cave_conqueror']);
  });

  it('칭호는 특별 칭호 자리 표시 행만 (도감 보상 칭호·없는 칭호는 거절) · 한도 밖도 거절', async () => {
    const u = await newPlayer();
    const ok: Reward = { items: [{ itemId: 'silver_coin', quantity: 5 }], currency: 10 };
    const collectable = (await pg.query<{ id: string }>('select reward_id as id from public.collection_rewards where need_count < 999 limit 1')).rows[0].id;
    expect(await boss2(u, 'crystalking', ok, collectable)).toMatchObject({ ok: false, code: 'bad_request' });
    expect(await boss2(u, 'crystalking', ok, 'no_such_title')).toMatchObject({ ok: false, code: 'bad_request' });
    expect(await boss2(u, 'crystalking', { items: [], currency: 601 }, null)).toMatchObject({ ok: false, code: 'bad_request' });
    expect(await boss2(u, 'crystalking', { items: [{ itemId: 'silver_coin', quantity: 100 }], currency: 0 }, null)).toMatchObject({ ok: false, code: 'bad_request' });
    expect(await boss2(u, 'crystalking', { items: Array.from({ length: 11 }, (_, i) => ({ itemId: `item${i}`, quantity: 1 })), currency: 0 }, null)).toMatchObject({ ok: false, code: 'bad_request' });
    expect(await boss2(u, 'crystalking', ok, null, '2020-01-01')).toMatchObject({ ok: false, code: 'bad_request' });
    expect(await boss2(u, 'crystal_king', ok, null)).toMatchObject({ ok: false, code: 'bad_request' });
    expect(await qty(u, 'silver_coin')).toBe(0);
    expect(await claims(u)).toEqual([]);
    const outsider = await newPlayer(false);
    expect(await boss2(outsider, 'crystalking', ok, 'cave_conqueror')).toMatchObject({ ok: false, code: 'not_member' });
    expect(await claims(outsider)).toEqual([]);
  });

  it('브라우저(anon/authenticated)는 새 함수를 부를 수 없다', async () => {
    const u = await newPlayer();
    for (const role of ['anon', 'authenticated'] as const) {
      const id = role === 'authenticated' ? u : null;
      await expect(
        asBrowser(role, id, `select public.lf_boss_reward2('${u}', '${villageId}', current_date, gen_random_uuid(), 'crystalking', '{"items":[],"currency":0}', false, 'cave_conqueror')`),
      ).rejects.toThrow();
      await expect(asBrowser(role, id, `select public.lf_monster_reward2('${u}', '${villageId}', gen_random_uuid(), 'glowbat', '{"items":[],"currency":0}')`)).rejects.toThrow();
    }
    expect(await claims(u)).toEqual([]);
  });
});
