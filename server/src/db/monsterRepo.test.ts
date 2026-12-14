/**
 * 업데이트 8-3B 몬스터 보상 DB — 로컬 PGlite 에서 실제 마이그레이션 SQL 을 그대로 실행해 확인한다.
 * (실제 운영 Supabase 가 아니다. 운영 DB 의 RLS·권한 상태는 이 테스트로 확인되지 않는다)
 */
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { QUESTS, type Reward } from '@little-forest/shared';
import { openLocalDatabase } from './pgliteDb';
import { createLocalAuth, type LocalAuth } from '../dev/localAuth';
import { monsterRepo, type MonsterRepo } from './monsterRepo';

let pg: PGlite;
let auth: LocalAuth;
let monsters: MonsterRepo;
let villageId = '';
let n = 0;

async function newPlayer(member = true): Promise<string> {
  const u = (await auth.createUser(`hunt${++n}@test.local`, 'password-1234', `사냥${n}`)).userId;
  if (member) await pg.query('insert into public.village_members (village_id, user_id) values ($1, $2)', [villageId, u]);
  await pg.query('insert into public.player_progress (user_id, currency) values ($1, 0)', [u]);
  return u;
}

const qty = async (u: string, item: string) =>
  (await pg.query<{ q: number }>('select quantity as q from public.inventory_items where user_id = $1 and item_id = $2', [u, item])).rows[0]?.q ?? 0;
const kills = async (u: string) => (await pg.query<{ c: number }>('select count(*)::int as c from public.monster_kills where user_id = $1', [u])).rows[0].c;
const raw = (u: string, kind: string, reward: unknown) =>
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

const jellyReward: Reward = { items: [{ itemId: 'silver_coin', quantity: 1 }, { itemId: 'flower_seed', quantity: 1 }], currency: 0 };

beforeAll(async () => {
  const local = await openLocalDatabase();
  pg = local.pg;
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  monsters = monsterRepo(local.db);
  const owner = (await auth.createUser('hunt-owner@test.local', 'password-1234', '촌장')).userId;
  villageId = (await pg.query<{ id: string }>(`insert into public.villages (name, owner_id) values ('모험 마을', $1) returning id`, [owner])).rows[0].id;
});

describe('몬스터 보상 (lf_monster_reward)', () => {
  it('은색 동전과 재료가 가방에 들어가고 도감에도 오른다', async () => {
    const u = await newPlayer();
    const r = await monsters.grantReward(u, villageId, 'jelly', jellyReward);
    expect(r).toMatchObject({ ok: true });
    if (r.ok) {
      expect(r.newEntries.sort()).toEqual(['flower_seed', 'silver_coin']);
      expect(r.progress.inventory.find((i) => i.itemId === 'silver_coin')?.quantity).toBe(1);
      expect(r.duplicate).toBeUndefined();
    }
    expect(await qty(u, 'silver_coin')).toBe(1);
    expect(await qty(u, 'flower_seed')).toBe(1);
    expect(await kills(u)).toBe(1);
  });

  it('같은 사건 id 로 두 번 와도 보상은 한 번만 (동시에 와도)', async () => {
    const u = await newPlayer();
    const event = randomUUID();
    const reward: Reward = { items: [{ itemId: 'silver_coin', quantity: 3 }], currency: 0 };
    const rs = await Promise.all([1, 2, 3].map(() => monsters.grantReward(u, villageId, 'pebblem', reward, event)));
    expect(rs.every((r) => r.ok)).toBe(true);
    expect(rs.filter((r) => r.ok && !r.duplicate)).toHaveLength(1);
    expect(await monsters.grantReward(u, villageId, 'pebblem', reward, event)).toMatchObject({ ok: true, duplicate: true });
    expect(await qty(u, 'silver_coin')).toBe(3);
    expect(await kills(u)).toBe(1);
  });

  it('같은 몬스터라도 사람마다 각자 받는다 (사건 id 는 사람마다 하나)', async () => {
    const a = await newPlayer();
    const b = await newPlayer();
    await monsters.grantReward(a, villageId, 'thornbean', { items: [{ itemId: 'silver_coin', quantity: 2 }], currency: 0 });
    await monsters.grantReward(b, villageId, 'thornbean', { items: [{ itemId: 'silver_coin', quantity: 1 }], currency: 0 });
    expect(await qty(a, 'silver_coin')).toBe(2);
    expect(await qty(b, 'silver_coin')).toBe(1);
  });

  it("퀘스트 사건 'hunt' 를 받지만, 'hunt' 목표가 없는 진행 중 퀘스트는 바뀌지 않는다", async () => {
    const u = await newPlayer();
    await pg.query(`insert into public.player_quests (user_id, quest_id, status) values ($1, $2, 'active')`, [u, QUESTS[0].id]);
    const r = await monsters.grantReward(u, villageId, 'jelly', jellyReward);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.quest).toBeUndefined();
    const row = (await pg.query<{ progress: unknown; status: string }>('select progress, status from public.player_quests where user_id = $1', [u])).rows[0];
    expect(row).toEqual({ progress: {}, status: 'active' });
    // 사건 종류 'hunt' 는 이제 허용된다
    await pg.query(
      `insert into public.quest_events (user_id, event_id, quest_id, event_type, amount) values ($1, $2, $3, 'hunt', 1)`,
      [u, randomUUID(), QUESTS[0].id],
    );
  });

  it('잘못된 보상 값·도토리·형식이 틀린 종류는 거절 (아무것도 안 들어감)', async () => {
    const u = await newPlayer();
    const bad: [string, unknown][] = [
      ['jelly', { items: [{ itemId: 'silver_coin', quantity: 11 }], currency: 0 }],
      ['jelly', { items: [{ itemId: 'silver_coin', quantity: 0 }], currency: 0 }],
      ['jelly', { items: [{ itemId: 'silver_coin', quantity: 1 }], currency: 50 }],
      ['jelly', { items: [{ itemId: 'bad id!', quantity: 1 }], currency: 0 }],
      ['jelly', { items: 'silver_coin', currency: 0 }],
      ['Jelly!', { items: [{ itemId: 'silver_coin', quantity: 1 }], currency: 0 }],
      ['jelly', { items: Array.from({ length: 7 }, () => ({ itemId: 'branch', quantity: 1 })), currency: 0 }],
    ];
    for (const [kind, reward] of bad) expect(await raw(u, kind, reward), JSON.stringify(reward)).toEqual({ ok: false, code: 'bad_request' });
    expect(await qty(u, 'silver_coin')).toBe(0);
    expect(await kills(u)).toBe(0);
  });

  it('마을 구성원이 아니면 거절', async () => {
    const u = await newPlayer(false);
    expect(await monsters.grantReward(u, villageId, 'jelly', jellyReward)).toEqual({ ok: false, code: 'not_member' });
    expect(await qty(u, 'silver_coin')).toBe(0);
  });

  it('브라우저(anon·authenticated)는 함수를 부를 수 없고 기록을 읽을 수 없다', async () => {
    const u = await newPlayer();
    await monsters.grantReward(u, villageId, 'jelly', jellyReward);
    for (const role of ['anon', 'authenticated'] as const) {
      await expect(
        asBrowser(role, role === 'anon' ? null : u, `select public.lf_monster_reward('${u}', '${villageId}', '${randomUUID()}', 'jelly', '{"items":[],"currency":0}')`),
      ).rejects.toThrow();
      await expect(asBrowser(role, role === 'anon' ? null : u, 'select * from public.monster_kills')).rejects.toThrow();
    }
    expect(await qty(u, 'silver_coin')).toBe(1);
  });
});
