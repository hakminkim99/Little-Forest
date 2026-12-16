/**
 * 업데이트 19-B 반려동물 보물 찾기 DB — 로컬 PGlite 에서 실제 마이그레이션 SQL 을 그대로 실행해 확인한다.
 * (실제 운영 Supabase 가 아니다. 운영 DB 의 RLS·권한 상태는 이 테스트로 확인되지 않는다)
 */
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { PET_TREASURE_GAIN, treasureDailyCap, type PetKind, type TreasureReward } from '@little-forest/shared';
import { openLocalDatabase } from './pgliteDb';
import { createLocalAuth, type LocalAuth } from '../dev/localAuth';
import { petRepo, type PetRepo } from './petRepo';

let pg: PGlite;
let auth: LocalAuth;
let pets: PetRepo;
let villageId = '';
let n = 0;

async function newPlayer(kinds: PetKind[] = ['puppy']): Promise<string> {
  const u = (await auth.createUser(`treasure${++n}@test.local`, 'password-1234', `탐험가${n}`)).userId;
  await pg.query('insert into public.village_members (village_id, user_id) values ($1, $2)', [villageId, u]);
  await pg.query('insert into public.player_progress (user_id, currency) values ($1, 100)', [u]);
  for (const k of kinds) await pg.query('insert into public.owned_pets (user_id, pet_kind) values ($1, $2)', [u, k]);
  return u;
}

const qty = async (u: string, item: string) =>
  (await pg.query<{ q: number }>('select quantity as q from public.inventory_items where user_id = $1 and item_id = $2', [u, item])).rows[0]?.q ?? 0;
const acorns = async (u: string) => (await pg.query<{ c: number }>('select currency as c from public.player_progress where user_id = $1', [u])).rows[0].c;
const affinity = async (u: string, kind: PetKind = 'puppy') =>
  (await pg.query<{ a: number }>('select affinity as a from public.owned_pets where user_id = $1 and pet_kind = $2', [u, kind])).rows[0].a;
const digs = async (u: string, kind: PetKind = 'puppy') =>
  (await pg.query<{ digs: number }>('select digs from public.pet_care_daily where user_id = $1 and pet_kind = $2 order by day desc limit 1', [u, kind])).rows[0]?.digs ?? 0;
const events = async (u: string) => (await pg.query<{ c: number }>('select count(*)::int as c from public.pet_care_events where user_id = $1', [u])).rows[0].c;

const SEED: TreasureReward = { items: [{ itemId: 'flower_seed', quantity: 1 }], currency: 0 };
const ACORNS: TreasureReward = { items: [], currency: 20 };
const dig = (u: string, reward: TreasureReward = SEED, kind: PetKind = 'puppy', request = randomUUID(), cap = 3) =>
  pets.treasure(u, request, kind, reward, cap, PET_TREASURE_GAIN);

beforeAll(async () => {
  const local = await openLocalDatabase();
  pg = local.pg;
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  pets = petRepo(local.db);
  const owner = (await auth.createUser('treasure-owner@test.local', 'password-1234', '촌장')).userId;
  villageId = (await pg.query<{ id: string }>(`insert into public.villages (name, owner_id) values ('보물 마을', $1) returning id`, [owner])).rows[0].id;
});

describe('보물 줍기', () => {
  it('보상(아이템)이 가방과 도감에 들어가고 친밀도 +3, 오늘 줍기 기록이 남는다', async () => {
    const u = await newPlayer();
    const r = await dig(u);
    expect(r).toMatchObject({ ok: true, gain: PET_TREASURE_GAIN, reward: SEED });
    expect(await qty(u, 'flower_seed')).toBe(1);
    expect(await affinity(u)).toBe(3);
    expect(await digs(u)).toBe(1);
    if (r.ok) {
      expect(r.fresh).toContain('flower_seed');
      expect(r.pets.pets[0]).toMatchObject({ kind: 'puppy', affinity: 3, digsToday: 1 });
    }
    const col = await pg.query('select 1 from public.collection_entries where user_id = $1 and item_id = $2', [u, 'flower_seed']);
    expect(col.rows).toHaveLength(1);
  });

  it('도토리 보상은 잔액에 더해진다', async () => {
    const u = await newPlayer();
    expect(await dig(u, ACORNS)).toMatchObject({ ok: true });
    expect(await acorns(u)).toBe(120);
  });

  it('하루 한도: 한도까지 줍고 그다음은 거절 — 보상도 친밀도도 그대로', async () => {
    const u = await newPlayer();
    for (let i = 0; i < 3; i++) expect(await dig(u)).toMatchObject({ ok: true });
    expect(await qty(u, 'flower_seed')).toBe(3);
    expect(await affinity(u)).toBe(9);
    const before = await events(u);
    expect(await dig(u)).toEqual({ ok: false, code: 'full' });
    expect(await qty(u, 'flower_seed')).toBe(3);
    expect(await affinity(u)).toBe(9);
    expect(await digs(u)).toBe(3);
    expect(await events(u)).toBe(before);
    expect(treasureDailyCap(1)).toBe(3);
  });

  it('하루가 바뀌면 한도가 새로 시작한다', async () => {
    const u = await newPlayer();
    for (let i = 0; i < 3; i++) await dig(u);
    expect(await dig(u)).toEqual({ ok: false, code: 'full' });
    await pg.query(`update public.pet_care_daily set day = day - 1 where user_id = $1`, [u]);
    expect(await dig(u)).toMatchObject({ ok: true });
    expect((await pets.myPets(u)).pets[0]).toMatchObject({ digsToday: 1 });
  });

  it('같은 요청 id 는 한 번만: 두 번째는 앞 보상을 그대로 돌려주고 아무것도 더 바뀌지 않는다', async () => {
    const u = await newPlayer();
    const request = randomUUID();
    const first = await dig(u, ACORNS, 'puppy', request);
    const again = await dig(u, { items: [{ itemId: 'clover', quantity: 1 }], currency: 0 }, 'puppy', request);
    expect(first).toMatchObject({ ok: true });
    expect(again).toMatchObject({ ok: true, duplicate: true, reward: ACORNS });
    expect(await acorns(u)).toBe(120);
    expect(await qty(u, 'clover')).toBe(0);
    expect(await affinity(u)).toBe(3);
    expect(await digs(u)).toBe(1);
  });

  it('같은 요청 id 를 다른 반려동물로 보내면 거절', async () => {
    const u = await newPlayer(['puppy', 'chick']);
    const request = randomUUID();
    await dig(u, ACORNS, 'puppy', request);
    expect(await dig(u, ACORNS, 'chick', request)).toEqual({ ok: false, code: 'request_conflict' });
  });

  it('동시에 같은 요청이 와도 한 번만 처리된다', async () => {
    const u = await newPlayer();
    const request = randomUUID();
    const rs = await Promise.all([dig(u, ACORNS, 'puppy', request), dig(u, ACORNS, 'puppy', request)]);
    expect(rs.every((r) => r.ok)).toBe(true);
    expect(await acorns(u)).toBe(120);
    expect(await digs(u)).toBe(1);
  });

  it('가진 반려동물이 아니면 거절하고 아무것도 바뀌지 않는다', async () => {
    const u = await newPlayer(['puppy']);
    expect(await dig(u, ACORNS, 'kitten')).toEqual({ ok: false, code: 'not_owned' });
    expect(await acorns(u)).toBe(100);
    expect(await events(u)).toBe(0);
  });

  it('이상한 보상(아이템 둘·수량 많음·도토리 많음·비어 있음·이상한 id)은 거절한다', async () => {
    const u = await newPlayer();
    const bad: TreasureReward[] = [
      { items: [{ itemId: 'clover', quantity: 1 }, { itemId: 'shell', quantity: 1 }], currency: 0 },
      { items: [{ itemId: 'clover', quantity: 50 }], currency: 0 },
      { items: [], currency: 5000 },
      { items: [], currency: 0 },
      { items: [{ itemId: 'Bad Id;' as never, quantity: 1 }], currency: 0 },
    ];
    for (const reward of bad) expect(await dig(u, reward), JSON.stringify(reward)).toEqual({ ok: false, code: 'bad_reward' });
    expect(await acorns(u)).toBe(100);
    expect(await affinity(u)).toBe(0);
    expect(await events(u)).toBe(0);
  });

  it('터무니없는 한도·점수는 거절한다', async () => {
    const u = await newPlayer();
    expect(await pets.treasure(u, randomUUID(), 'puppy', SEED, 0, 3)).toEqual({ ok: false, code: 'bad_request' });
    expect(await pets.treasure(u, randomUUID(), 'puppy', SEED, 3, 99)).toEqual({ ok: false, code: 'bad_request' });
  });

  it('보물 줍기는 간식·쓰다듬기·공놀이 한도와 따로 센다', async () => {
    const u = await newPlayer();
    await dig(u);
    const t = await pets.touch(u, 'puppy', 'play', 2, 10);
    expect(t).toMatchObject({ ok: true, gain: 2, used: 2 });
    const mine = (await pets.myPets(u)).pets[0];
    expect(mine).toMatchObject({ digsToday: 1, playsToday: 2, touchToday: 0, treatsToday: 0, affinity: 5 });
  });
});

describe('목록·보안', () => {
  it('반려동물 목록의 기존 키는 그대로이고 digsToday·playsToday 만 더해졌다', async () => {
    const u = await newPlayer(['puppy']);
    const row = (await pg.query<{ j: Record<string, unknown> }>('select (public.lf_pets_json($1) -> \'pets\' -> 0) as j', [u])).rows[0].j;
    expect(Object.keys(row).sort()).toEqual(['acquiredAt', 'affinity', 'digsToday', 'kind', 'nickname', 'playsToday', 'touchToday', 'treatsToday']);
  });

  it('lf_pet_treasure 는 게임 서버(service_role)만 부를 수 있고 브라우저 역할은 못 부른다', async () => {
    const r = (
      await pg.query<{ server: boolean; browser: boolean; definer: boolean; cfg: string[] | null }>(
        `select has_function_privilege('service_role', p.oid, 'execute') as server,
                (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute')) as browser,
                p.prosecdef as definer, p.proconfig as cfg
           from pg_proc p join pg_namespace s on s.oid = p.pronamespace
          where s.nspname = 'public' and p.proname = 'lf_pet_treasure'`,
      )
    ).rows;
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ server: true, browser: false, definer: true });
    expect(r[0].cfg).toContain('search_path=""');
  });

  it('브라우저 역할은 lf_pet_treasure 를 직접 부르거나 이벤트·친밀도를 건드릴 수 없다', async () => {
    const u = await newPlayer();
    for (const role of ['anon', 'authenticated']) {
      for (const sql of [
        `select public.lf_pet_treasure('${u}', '${randomUUID()}', 'puppy', '{"items":[],"currency":50}'::jsonb, 3, 3)`,
        'select * from public.pet_care_events',
        `update public.owned_pets set affinity = 100000 where user_id = '${u}'`,
      ]) {
        await expect(
          pg.transaction(async (tx) => {
            await tx.exec(`set local role ${role}`);
            return tx.query(sql);
          }),
          `${role}: ${sql}`,
        ).rejects.toThrow();
      }
    }
    expect(await acorns(u)).toBe(100);
  });
});
