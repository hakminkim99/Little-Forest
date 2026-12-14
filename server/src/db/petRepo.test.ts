/**
 * 업데이트 6-1A 반려동물 DB — 로컬 PGlite 에서 실제 마이그레이션 SQL 을 그대로 실행해 확인한다.
 * (실제 운영 Supabase 가 아니다. 운영 DB 의 RLS·권한 상태는 이 테스트로 확인되지 않는다)
 */
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { QUESTS, type Reward } from '@little-forest/shared';
import { openLocalDatabase } from './pgliteDb';
import { createLocalAuth, type LocalAuth } from '../dev/localAuth';
import { activityRepo } from './activityRepo';
import { petRepo, type PetRepo } from './petRepo';
import { questRepo, type QuestRepo } from './questRepo';
import { shopRepo, type ShopRepo } from './shopRepo';

let pg: PGlite;
let auth: LocalAuth;
let pets: PetRepo;
let shop: ShopRepo;
let quests: QuestRepo;
let acts: ReturnType<typeof activityRepo>;
let villageId = '';
let n = 0;

async function newPlayer(currency = 0): Promise<string> {
  const u = (await auth.createUser(`pet${++n}@test.local`, 'password-1234', `집사${n}`)).userId;
  await pg.query('insert into public.village_members (village_id, user_id) values ($1, $2)', [villageId, u]);
  await pg.query('insert into public.player_progress (user_id, currency) values ($1, $2)', [u, currency]);
  return u;
}

const currency = async (u: string) => (await pg.query<{ c: number }>('select currency as c from public.player_progress where user_id = $1', [u])).rows[0].c;
const ownedKinds = async (u: string) =>
  (await pg.query<{ k: string }>('select pet_kind as k from public.owned_pets where user_id = $1 order by 1', [u])).rows.map((r) => r.k);
const trades = async (u: string) => (await pg.query<{ c: number }>('select count(*)::int as c from public.shop_trades where user_id = $1', [u])).rows[0].c;

/** 브라우저처럼 anon / authenticated 역할로 SQL 실행 */
async function asBrowser(role: 'anon' | 'authenticated', userId: string | null, sql: string) {
  return pg.transaction(async (tx) => {
    await tx.exec(`set local role ${role}`);
    if (userId) await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: userId, role })]);
    return (await tx.query(sql)).rows;
  });
}

let spotN = 0;
/** 1번부터 차례로 끝내 놓는다 (보상까지) */
async function finishUpTo(u: string, last: number) {
  for (const q of QUESTS.filter((x) => x.order <= last)) {
    expect(await quests.start(u, villageId, q.giver)).toMatchObject({ ok: true, questId: q.id });
    for (const o of q.objectives) {
      for (let i = 0; i < o.target; i++) {
        if (o.event === 'gather') {
          await acts.gather(u, villageId, `p-spot-${++spotN}`, { items: [{ itemId: o.itemId as Reward['items'][number]['itemId'], quantity: 1 }], currency: 0 }, 60);
        } else if (o.event === 'sell') {
          await pg.query(
            `insert into public.inventory_items (user_id, item_id, quantity) values ($1, 'branch', 1)
             on conflict (user_id, item_id) do update set quantity = public.inventory_items.quantity + 1`,
            [u],
          );
          await shop.sell(u, villageId, randomUUID(), 'branch', 1);
        } else throw new Error(`이 테스트에서 쓰지 않는 사건: ${o.event}`);
      }
    }
    expect(await quests.claim(u, villageId, q.giver)).toMatchObject({ ok: true, questId: q.id });
  }
}

beforeAll(async () => {
  const local = await openLocalDatabase();
  pg = local.pg;
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  pets = petRepo(local.db);
  shop = shopRepo(local.db);
  quests = questRepo(local.db);
  acts = activityRepo(local.db);
  const owner = (await auth.createUser('pet-owner@test.local', 'password-1234', '촌장')).userId;
  villageId = (await pg.query<{ id: string }>(`insert into public.villages (name, owner_id) values ('반려동물 마을', $1) returning id`, [owner])).rows[0].id;
});

describe('반려동물 사기', () => {
  it('사면 도토리가 가격만큼 줄고, 처음 산 반려동물은 바로 데리고 다닌다. 두 번째는 쉬는 중으로', async () => {
    const u = await newPlayer(500);
    expect(await pets.myPets(u)).toEqual({ pets: [], activePet: null });
    const a = await shop.buyPet(u, villageId, randomUUID(), 'puppy');
    expect(a).toMatchObject({
      ok: true,
      trade: { type: 'pet', productId: 'pet_puppy', quantity: 1, unitPrice: 200, total: 200, duplicate: false },
      progress: { currency: 300 },
      pets: { pets: [{ kind: 'puppy', nickname: null }], activePet: 'puppy' },
    });
    expect(a.ok && a.quest).toBeFalsy();
    expect(await shop.buyPet(u, villageId, randomUUID(), 'chick')).toMatchObject({ ok: true, pets: { activePet: 'puppy' } });
    expect(await currency(u)).toBe(180);
    expect(await ownedKinds(u)).toEqual(['chick', 'puppy']);
    expect((await pets.myPets(u)).pets.map((p) => p.kind)).toEqual(['puppy', 'chick']);
  });

  it('같은 요청 id 를 다시 보내면 결과만 다시 받고, 도토리는 한 번만 준다', async () => {
    const u = await newPlayer(500);
    const id = randomUUID();
    expect(await shop.buyPet(u, villageId, id, 'kitten')).toMatchObject({ ok: true, trade: { duplicate: false } });
    expect(await shop.buyPet(u, villageId, id, 'kitten')).toMatchObject({ ok: true, trade: { duplicate: true }, pets: { activePet: 'kitten' } });
    // 같은 요청 id 로 다른 반려동물을 사려 하면 거절
    expect(await shop.buyPet(u, villageId, id, 'hamster')).toEqual({ ok: false, code: 'request_conflict' });
    expect(await currency(u)).toBe(300);
    expect(await trades(u)).toBe(1);
  });

  it('같은 종류는 두 번 살 수 없다 (도토리·기록 그대로). 동시에 보내도 한 마리만', async () => {
    const u = await newPlayer(1000);
    const results = await Promise.all([1, 2, 3].map(() => shop.buyPet(u, villageId, randomUUID(), 'duckling')));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok)).toEqual([
      { ok: false, code: 'already_owned' },
      { ok: false, code: 'already_owned' },
    ]);
    expect(await shop.buyPet(u, villageId, randomUUID(), 'duckling')).toEqual({ ok: false, code: 'already_owned' });
    expect(await currency(u)).toBe(820);
    expect(await trades(u)).toBe(1);
  });

  it('도토리가 모자라면 DB 가 거절한다 (딱 맞으면 살 수 있다)', async () => {
    const u = await newPlayer(119);
    expect(await shop.buyPet(u, villageId, randomUUID(), 'chick')).toEqual({ ok: false, code: 'not_enough_currency' });
    expect(await ownedKinds(u)).toEqual([]);
    expect(await currency(u)).toBe(119);
    expect(await trades(u)).toBe(0);
    await pg.query('update public.player_progress set currency = 120 where user_id = $1', [u]);
    expect(await shop.buyPet(u, villageId, randomUUID(), 'chick')).toMatchObject({ ok: true });
    expect(await currency(u)).toBe(0);
  });

  it('없는 종류·구성원이 아닌 사람은 거절, 가구 구매 함수로는 반려동물 상품을 살 수 없다', async () => {
    const u = await newPlayer(1000);
    expect(await shop.buyPet(u, villageId, randomUUID(), 'dragon' as never)).toEqual({ ok: false, code: 'not_for_sale' });
    expect(await shop.buy(u, villageId, randomUUID(), 'pet_puppy', 1)).toEqual({ ok: false, code: 'not_for_sale' });
    const outsider = (await auth.createUser(`pet-out${++n}@test.local`, 'password-1234', '나그네')).userId;
    await pg.query('insert into public.player_progress (user_id, currency) values ($1, 1000)', [outsider]);
    expect(await shop.buyPet(outsider, villageId, randomUUID(), 'puppy')).toEqual({ ok: false, code: 'not_member' });
    expect(await currency(u)).toBe(1000);
    expect(await currency(outsider)).toBe(1000);
  });

  it('4번 "새로운 가구 들이기" 를 하는 중에 반려동물을 사도 진행도가 오르지 않는다', async () => {
    const u = await newPlayer(0);
    await finishUpTo(u, 3);
    const q4 = QUESTS.find((q) => q.order === 4)!;
    expect(await quests.start(u, villageId, q4.giver)).toMatchObject({ ok: true, questId: q4.id });
    const before = (await quests.getState(u)).current;
    await pg.query('update public.player_progress set currency = 1000 where user_id = $1', [u]);
    expect(await shop.buyPet(u, villageId, randomUUID(), 'puppy')).toMatchObject({ ok: true });
    expect(await shop.buyPet(u, villageId, randomUUID(), 'kitten')).toMatchObject({ ok: true });
    expect((await quests.getState(u)).current).toEqual(before);
    // 가구를 사면 그때 오른다 (퀘스트 연결은 그대로)
    expect(await shop.buy(u, villageId, randomUUID(), 'rug', 1)).toMatchObject({ ok: true, quest: { current: { questId: q4.id } } });
    expect((await quests.getState(u)).current).not.toEqual(before);
  });
});

describe('데리고 다닐 반려동물', () => {
  it('가진 반려동물·null 만 고를 수 있고, 다시 읽어도(재접속) 그대로', async () => {
    const u = await newPlayer(1000);
    await shop.buyPet(u, villageId, randomUUID(), 'puppy');
    await shop.buyPet(u, villageId, randomUUID(), 'hamster');
    expect(await pets.setActive(u, 'hamster')).toMatchObject({ ok: true, pets: { activePet: 'hamster' } });
    expect((await pets.myPets(u)).activePet).toBe('hamster');
    expect(await pets.setActive(u, 'kitten')).toEqual({ ok: false, code: 'not_owned' });
    expect((await pets.myPets(u)).activePet).toBe('hamster');
    expect(await pets.setActive(u, null)).toMatchObject({ ok: true, pets: { activePet: null } });
    expect((await pets.myPets(u)).activePet).toBeNull();
    // 모두 쉬는 중이면 새로 사도 바로 데리고 다닌다 (처음 산 것과 같은 규칙: 비어 있으면 채운다)
    expect(await shop.buyPet(u, villageId, randomUUID(), 'chick')).toMatchObject({ ok: true, pets: { activePet: 'chick' } });
  });

  it('DB 제약: 가지지 않은 반려동물을 직접 넣을 수도 없다', async () => {
    const u = await newPlayer(0);
    await expect(pg.query(`update public.player_progress set active_pet = 'puppy' where user_id = $1`, [u])).rejects.toThrow(/foreign key/);
    await expect(pg.query(`insert into public.owned_pets (user_id, pet_kind) values ($1, 'dragon')`, [u])).rejects.toThrow(/check/);
  });

  it('진행 데이터가 없는 사용자는 거절', async () => {
    const u = (await auth.createUser(`pet-np${++n}@test.local`, 'password-1234', '새내기')).userId;
    expect(await pets.setActive(u, null)).toEqual({ ok: false, code: 'no_progress' });
  });
});

describe('보안 (RLS·권한)', () => {
  it('브라우저 역할은 반려동물 함수를 부를 수 없고, owned_pets 는 내 것만 읽는다 (쓰기 불가)', async () => {
    const a = await newPlayer(500);
    const b = await newPlayer(500);
    await shop.buyPet(a, villageId, randomUUID(), 'puppy');
    await shop.buyPet(b, villageId, randomUUID(), 'kitten');
    for (const role of ['anon', 'authenticated'] as const) {
      const who = role === 'authenticated' ? a : null;
      for (const sql of [
        `select public.lf_shop_buy_pet('${a}', '${villageId}', gen_random_uuid(), 'chick')`,
        `select public.lf_set_active_pet('${a}', null)`,
        `select public.lf_my_pets('${b}')`,
        `select public.lf_pets_json('${b}')`,
        `insert into public.owned_pets (user_id, pet_kind) values ('${a}', 'chick')`,
        `update public.owned_pets set nickname = '해킹' where user_id = '${a}'`,
        `delete from public.owned_pets where user_id = '${a}'`,
      ]) {
        await expect(asBrowser(role, who, sql), `${role}: ${sql}`).rejects.toThrow(/permission denied/);
      }
    }
    expect(await asBrowser('anon', null, 'select 1')).toEqual([{ '?column?': 1 }]);
    await expect(asBrowser('anon', null, 'select * from public.owned_pets')).rejects.toThrow(/permission denied/);
    expect((await asBrowser('authenticated', a, 'select pet_kind from public.owned_pets')).map((r: any) => r.pet_kind)).toEqual(['puppy']);
    expect(await ownedKinds(a)).toEqual(['puppy']);
    expect(await currency(a)).toBe(300);
  });

  it('게임 서버(service_role)는 세 함수만 (도우미 불가), 모두 SECURITY DEFINER + search_path="". owned_pets 는 RLS 켜짐', async () => {
    const r = (
      await pg.query<{ name: string; ok: boolean; definer: boolean; cfg: string[] | null }>(
        `select p.proname as name, has_function_privilege('service_role', p.oid, 'execute') as ok, p.prosecdef as definer, p.proconfig as cfg
           from pg_proc p join pg_namespace s on s.oid = p.pronamespace
          where s.nspname = 'public' and p.proname in ('lf_my_pets', 'lf_pets_json', 'lf_set_active_pet', 'lf_shop_buy_pet') order by 1`,
      )
    ).rows;
    expect(r.map(({ name, ok, definer }) => ({ name, ok, definer }))).toEqual([
      { name: 'lf_my_pets', ok: true, definer: true },
      { name: 'lf_pets_json', ok: false, definer: true },
      { name: 'lf_set_active_pet', ok: true, definer: true },
      { name: 'lf_shop_buy_pet', ok: true, definer: true },
    ]);
    for (const f of r) expect(f.cfg, f.name).toContain('search_path=""');
    expect((await pg.query(`select relrowsecurity as on from pg_class where relname = 'owned_pets'`)).rows).toEqual([{ on: true }]);
  });
});
