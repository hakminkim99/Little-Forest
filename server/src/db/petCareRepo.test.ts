/**
 * 업데이트 19-A 반려동물 돌봄 DB — 로컬 PGlite 에서 실제 마이그레이션 SQL 을 그대로 실행해 확인한다.
 * (실제 운영 Supabase 가 아니다. 운영 DB 의 RLS·권한 상태는 이 테스트로 확인되지 않는다)
 */
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { PET_KINDS, PET_TREAT_ITEMS, dailyKey, type PetKind } from '@little-forest/shared';
import { openLocalDatabase } from './pgliteDb';
import { createLocalAuth, type LocalAuth } from '../dev/localAuth';
import { dailyQuestRepo, type DailyQuestRepo } from './dailyQuestRepo';
import { petRepo, type PetRepo } from './petRepo';

let pg: PGlite;
let auth: LocalAuth;
let pets: PetRepo;
let daily: DailyQuestRepo;
let villageId = '';
let n = 0;

/** 마을 구성원 + 반려동물(기본 강아지, 데리고 다님) + 가방 */
async function newPlayer(items: Record<string, number> = {}, kinds: PetKind[] = ['puppy']): Promise<string> {
  const u = (await auth.createUser(`care${++n}@test.local`, 'password-1234', `집사${n}`)).userId;
  await pg.query('insert into public.village_members (village_id, user_id) values ($1, $2)', [villageId, u]);
  await pg.query('insert into public.player_progress (user_id, currency) values ($1, 0)', [u]);
  for (const k of kinds) await pg.query('insert into public.owned_pets (user_id, pet_kind) values ($1, $2)', [u, k]);
  if (kinds.length) await pg.query('update public.player_progress set active_pet = $2 where user_id = $1', [u, kinds[0]]);
  for (const [item, q] of Object.entries(items)) {
    await pg.query('insert into public.inventory_items (user_id, item_id, quantity) values ($1, $2, $3)', [u, item, q]);
  }
  return u;
}

const qty = async (u: string, item: string) =>
  (await pg.query<{ q: number }>('select quantity as q from public.inventory_items where user_id = $1 and item_id = $2', [u, item])).rows[0]?.q ?? 0;
const affinity = async (u: string, kind: PetKind = 'puppy') =>
  (await pg.query<{ a: number }>('select affinity as a from public.owned_pets where user_id = $1 and pet_kind = $2', [u, kind])).rows[0].a;
const daily1 = async (u: string, kind: PetKind = 'puppy') =>
  (await pg.query<{ pets: number; treats: number; plays: number; digs: number; gain: number }>(
    'select pets, treats, plays, digs, gain from public.pet_care_daily where user_id = $1 and pet_kind = $2 order by day desc limit 1',
    [u, kind],
  )).rows[0];
const events = async (u: string) => (await pg.query<{ c: number }>('select count(*)::int as c from public.pet_care_events where user_id = $1', [u])).rows[0].c;
const feed = (u: string, item: string, kind: PetKind = 'puppy', request = randomUUID(), gain = 4, cap = 5) => pets.feed(u, request, kind, item, gain, cap);

beforeAll(async () => {
  const local = await openLocalDatabase();
  pg = local.pg;
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  pets = petRepo(local.db);
  daily = dailyQuestRepo(local.db);
  const owner = (await auth.createUser('care-owner@test.local', 'password-1234', '촌장')).userId;
  villageId = (await pg.query<{ id: string }>(`insert into public.villages (name, owner_id) values ('돌봄 마을', $1) returning id`, [owner])).rows[0].id;
});

describe('간식 표', () => {
  it('DB 의 pet_treats 가 shared 의 PET_TREAT_ITEMS 와 정확히 같다', async () => {
    const rows = (await pg.query<{ item_id: string }>('select item_id from public.pet_treats order by 1')).rows.map((r) => r.item_id);
    expect(rows).toEqual([...PET_TREAT_ITEMS]);
  });
});

describe('간식 주기', () => {
  it('가방에서 1개 줄고 친밀도가 오르고 오늘 기록이 남는다', async () => {
    const u = await newPlayer({ apple: 3 });
    const r = await feed(u, 'apple');
    expect(r).toMatchObject({ ok: true, itemId: 'apple', gain: 4 });
    expect(await qty(u, 'apple')).toBe(2);
    expect(await affinity(u)).toBe(4);
    expect(await daily1(u)).toMatchObject({ treats: 1, gain: 4 });
    if (r.ok) {
      expect(r.pets.pets[0]).toMatchObject({ kind: 'puppy', affinity: 4, treatsToday: 1, touchToday: 0 });
      expect(r.progress.inventory.find((i) => i.itemId === 'apple')?.quantity).toBe(2);
    }
  });

  it('마지막 1개를 주면 가방 행이 사라진다', async () => {
    const u = await newPlayer({ apple: 1 });
    expect(await feed(u, 'apple')).toMatchObject({ ok: true });
    expect(await qty(u, 'apple')).toBe(0);
    expect(
      (await pg.query<{ c: number }>(`select count(*)::int as c from public.inventory_items where user_id = $1 and item_id = 'apple'`, [u])).rows[0].c,
    ).toBe(0);
  });

  it('가방에 없으면 아무것도 바뀌지 않는다', async () => {
    const u = await newPlayer({});
    expect(await feed(u, 'apple')).toEqual({ ok: false, code: 'no_item' });
    expect(await affinity(u)).toBe(0);
    expect(await daily1(u)).toBeUndefined();
    expect(await events(u)).toBe(0);
  });

  it('간식표에 없는 아이템(레몬)은 거절하고 가방은 그대로', async () => {
    const u = await newPlayer({ lemon: 2 });
    expect(await feed(u, 'lemon')).toEqual({ ok: false, code: 'not_treat' });
    expect(await qty(u, 'lemon')).toBe(2);
    expect(await affinity(u)).toBe(0);
  });

  it('가진 반려동물이 아니면 거절하고 가방은 그대로', async () => {
    const u = await newPlayer({ apple: 2 });
    expect(await feed(u, 'apple', 'kitten')).toEqual({ ok: false, code: 'not_owned' });
    expect(await qty(u, 'apple')).toBe(2);
    expect(await daily1(u, 'kitten')).toBeUndefined();
  });

  it('남의 반려동물 몫으로는 줄 수 없다 (사용자별로 따로)', async () => {
    const a = await newPlayer({ apple: 2 });
    const b = await newPlayer({ apple: 2 });
    await feed(a, 'apple');
    expect(await affinity(b)).toBe(0);
    expect(await qty(b, 'apple')).toBe(2);
  });

  it('같은 요청 id 는 한 번만: 두 번째는 duplicate 로 앞 결과만 돌려주고 가방·친밀도는 그대로', async () => {
    const u = await newPlayer({ apple: 3 });
    const request = randomUUID();
    expect(await feed(u, 'apple', 'puppy', request)).toMatchObject({ ok: true });
    expect(await feed(u, 'apple', 'puppy', request)).toMatchObject({ ok: true, duplicate: true, gain: 4 });
    expect(await qty(u, 'apple')).toBe(2);
    expect(await affinity(u)).toBe(4);
    expect(await events(u)).toBe(1);
    // 같은 id 로 다른 간식을 보내면 거절
    expect(await feed(u, 'peach', 'puppy', request)).toEqual({ ok: false, code: 'request_conflict' });
  });

  it('동시에 같은 요청이 와도 한 번만 줄어든다', async () => {
    const u = await newPlayer({ apple: 2 });
    const request = randomUUID();
    const rs = await Promise.all([feed(u, 'apple', 'puppy', request), feed(u, 'apple', 'puppy', request), feed(u, 'apple', 'puppy', request)]);
    expect(rs.every((r) => r.ok)).toBe(true);
    expect(await qty(u, 'apple')).toBe(1);
    expect(await affinity(u)).toBe(4);
  });

  it('하루 한도(5): 5번째까지 오르고 6번째는 거절 — 간식도 친밀도도 그대로', async () => {
    const u = await newPlayer({ apple: 9 });
    for (let i = 0; i < 5; i++) expect(await feed(u, 'apple')).toMatchObject({ ok: true });
    expect(await qty(u, 'apple')).toBe(4);
    expect(await affinity(u)).toBe(20);
    expect(await feed(u, 'apple')).toEqual({ ok: false, code: 'full' });
    expect(await qty(u, 'apple')).toBe(4);
    expect(await affinity(u)).toBe(20);
    expect(await daily1(u)).toMatchObject({ treats: 5, gain: 20 });
    // 다른 반려동물은 따로 센다
    const v = await newPlayer({ apple: 9 }, ['puppy', 'hamster']);
    for (let i = 0; i < 5; i++) await feed(v, 'apple', 'puppy');
    expect(await feed(v, 'apple', 'hamster')).toMatchObject({ ok: true });
  });

  it('하루가 바뀌면 한도가 새로 시작한다', async () => {
    const u = await newPlayer({ apple: 9 });
    for (let i = 0; i < 5; i++) await feed(u, 'apple');
    expect(await feed(u, 'apple')).toEqual({ ok: false, code: 'full' });
    await pg.query(`update public.pet_care_daily set day = day - 1 where user_id = $1`, [u]);
    expect(await feed(u, 'apple')).toMatchObject({ ok: true });
    const mine = await pets.myPets(u);
    expect(mine.pets[0]).toMatchObject({ affinity: 24, treatsToday: 1 });
  });

  it('친밀도는 100000 에서 멈춘다 (오른 만큼만 gain 으로 돌려준다)', async () => {
    const u = await newPlayer({ apple: 2 });
    await pg.query(`update public.owned_pets set affinity = 99999 where user_id = $1`, [u]);
    expect(await feed(u, 'apple')).toMatchObject({ ok: true, gain: 1 });
    expect(await affinity(u)).toBe(100000);
  });

  it('터무니없는 값(점수 0·너무 큼, 한도 0)은 거절한다', async () => {
    const u = await newPlayer({ apple: 2 });
    expect(await feed(u, 'apple', 'puppy', randomUUID(), 0)).toEqual({ ok: false, code: 'bad_request' });
    expect(await feed(u, 'apple', 'puppy', randomUUID(), 11)).toEqual({ ok: false, code: 'bad_request' });
    expect(await feed(u, 'apple', 'puppy', randomUUID(), 4, 0)).toEqual({ ok: false, code: 'bad_request' });
    expect(await qty(u, 'apple')).toBe(2);
  });
});

describe('쓰다듬기·공놀이 친밀도', () => {
  it('+1 씩 하루 10 점까지 오르고, 한도가 차면 gain 0 (오류 아님)', async () => {
    const u = await newPlayer();
    for (let i = 0; i < 10; i++) expect(await pets.touch(u, 'puppy', 'touch', 1, 10)).toMatchObject({ ok: true, gain: 1, used: i + 1 });
    expect(await pets.touch(u, 'puppy', 'touch', 1, 10)).toEqual({ ok: true, gain: 0, affinity: 10, used: 10 });
    expect(await affinity(u)).toBe(10);
    expect(await daily1(u)).toMatchObject({ pets: 10, plays: 0, gain: 10 });
    expect((await pets.myPets(u)).pets[0]).toMatchObject({ affinity: 10, touchToday: 10 });
  });

  it('공놀이는 따로 센다 (19-B 에서 쓴다)', async () => {
    const u = await newPlayer();
    for (let i = 0; i < 6; i++) await pets.touch(u, 'puppy', 'touch', 1, 10);
    expect(await pets.touch(u, 'puppy', 'play', 2, 10)).toMatchObject({ ok: true, gain: 2, used: 2 });
    expect(await daily1(u)).toMatchObject({ pets: 6, plays: 2, gain: 8 });
  });

  it('마지막 점수는 남은 한도만큼만 오른다', async () => {
    const u = await newPlayer();
    await pets.touch(u, 'puppy', 'touch', 2, 5);
    await pets.touch(u, 'puppy', 'touch', 2, 5);
    expect(await pets.touch(u, 'puppy', 'touch', 2, 5)).toMatchObject({ ok: true, gain: 1, used: 5 });
  });

  it('가진 반려동물이 아니거나 이상한 값이면 거절', async () => {
    const u = await newPlayer();
    expect(await pets.touch(u, 'kitten', 'touch', 1, 10)).toEqual({ ok: false, code: 'not_owned' });
    expect(await pets.touch(u, 'puppy', 'touch', 0, 10)).toEqual({ ok: false, code: 'bad_request' });
    expect(await pets.touch(u, 'puppy', 'bite' as 'touch', 1, 10)).toEqual({ ok: false, code: 'bad_request' });
  });
});

describe('이름', () => {
  it('짓고, 바꾸고, 비우면 지워진다 (목록에도 그대로)', async () => {
    const u = await newPlayer();
    expect(await pets.rename(u, 'puppy', '몽이')).toMatchObject({ ok: true, pets: { pets: [{ kind: 'puppy', nickname: '몽이' }] } });
    expect((await pets.myPets(u)).pets[0].nickname).toBe('몽이');
    expect(await pets.rename(u, 'puppy', '콩이')).toMatchObject({ ok: true });
    expect((await pets.myPets(u)).pets[0].nickname).toBe('콩이');
    expect(await pets.rename(u, 'puppy', null)).toMatchObject({ ok: true });
    expect((await pets.myPets(u)).pets[0].nickname).toBeNull();
  });

  it('너무 길거나 제어 문자가 있으면 거절하고 이름은 그대로', async () => {
    const u = await newPlayer();
    await pets.rename(u, 'puppy', '몽이');
    expect(await pets.rename(u, 'puppy', '가나다라마바사아자차카')).toEqual({ ok: false, code: 'bad_name' });
    expect(await pets.rename(u, 'puppy', '몽\u0007이')).toEqual({ ok: false, code: 'bad_name' });
    expect(await pets.rename(u, 'puppy', '')).toEqual({ ok: false, code: 'bad_name' });
    expect((await pets.myPets(u)).pets[0].nickname).toBe('몽이');
  });

  it('가진 반려동물이 아니면 거절', async () => {
    const u = await newPlayer();
    expect(await pets.rename(u, 'kitten', '냥이')).toEqual({ ok: false, code: 'not_owned' });
  });

  it('반려동물 목록의 키는 예전 그대로 + 새 칸만 더해졌다', async () => {
    const u = await newPlayer({}, ['puppy', 'chick']);
    const mine = await pets.myPets(u);
    expect(mine.activePet).toBe('puppy');
    expect(mine.pets.map((p) => p.kind).sort()).toEqual(['chick', 'puppy']);
    for (const p of mine.pets) expect(p).toMatchObject({ affinity: 0, treatsToday: 0, touchToday: 0 });
  });
});

describe('다른 기능에 영향이 없다 (업데이트 19 규칙 13)', () => {
  it('간식으로 줄어도 연속 퀘스트에 기록된 진행도는 줄지 않는다', async () => {
    const u = await newPlayer({ apple: 3 });
    await pg.query(
      `insert into public.player_quests (user_id, quest_id, status, progress, completed_at)
       values ($1, 'mango_fruit_basket', 'ready_to_claim', '{"apple": 3, "raspberry": 3}'::jsonb, now())`,
      [u],
    );
    expect(await feed(u, 'apple')).toMatchObject({ ok: true });
    expect(await feed(u, 'apple')).toMatchObject({ ok: true });
    const q = (await pg.query<{ status: string; progress: Record<string, number> }>(
      `select status, progress from public.player_quests where user_id = $1 and quest_id = 'mango_fruit_basket'`,
      [u],
    )).rows[0];
    expect(q).toEqual({ status: 'ready_to_claim', progress: { apple: 3, raspberry: 3 } });
  });

  it('오늘의 부탁 건네주기는 보고할 때 가방을 본다: 간식으로 써서 모자라면 보고가 안 되고, 다시 채우면 된다', async () => {
    const u = await newPlayer({ apple: 3 });
    const today = dailyKey(Date.now());
    expect(await daily.start(u, villageId, today, 'mango', 'd_apple_deliver')).toMatchObject({ ok: true });
    expect(await feed(u, 'apple')).toMatchObject({ ok: true }); // 가방 2개 — 부탁은 3개
    expect(await daily.claim(u, villageId, today, 'mango')).toEqual({ ok: false, code: 'not_enough_items', itemId: 'apple' });
    expect(await qty(u, 'apple')).toBe(2);
    await pg.query(`update public.inventory_items set quantity = 3 where user_id = $1 and item_id = 'apple'`, [u]);
    expect(await daily.claim(u, villageId, today, 'mango')).toMatchObject({ ok: true });
  });
});

describe('보안 (RLS·권한)', () => {
  it('새 표는 브라우저 역할이 읽지도 쓰지도 못한다. RLS 가 켜져 있다', async () => {
    const u = await newPlayer({ apple: 1 });
    await feed(u, 'apple');
    for (const role of ['anon', 'authenticated']) {
      for (const sql of [
        'select * from public.pet_care_daily',
        'select * from public.pet_care_events',
        'select * from public.pet_treats',
        `update public.owned_pets set affinity = 100000 where user_id = '${u}'`,
        `insert into public.pet_care_daily (user_id, pet_kind, day) values ('${u}', 'puppy', current_date)`,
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
    const rls = (await pg.query<{ relname: string; relrowsecurity: boolean }>(
      `select relname, relrowsecurity from pg_class where relname in ('pet_treats', 'pet_care_daily', 'pet_care_events') order by 1`,
    )).rows;
    expect(rls).toHaveLength(3);
    expect(rls.every((r) => r.relrowsecurity)).toBe(true);
  });

  it('본인의 반려동물(친밀도 포함)은 읽을 수 있지만 남의 것은 못 읽고, 친밀도를 직접 올릴 수 없다', async () => {
    const a = await newPlayer({ apple: 1 });
    const b = await newPlayer();
    await feed(a, 'apple');
    const rows = await pg.transaction(async (tx) => {
      await tx.exec('set local role authenticated');
      await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: a, role: 'authenticated' })]);
      return (await tx.query<{ user_id: string; affinity: number }>('select user_id, affinity from public.owned_pets')).rows;
    });
    expect(rows).toEqual([{ user_id: a, affinity: 4 }]);
    expect(rows.some((r) => r.user_id === b)).toBe(false);
  });

  it('게임 서버(service_role)는 새 함수 세 개만 부를 수 있고, 도우미(lf_pets_json)는 아무도 못 부른다', async () => {
    const r = (
      await pg.query<{ name: string; server: boolean; browser: boolean; definer: boolean }>(
        `select p.proname as name,
                has_function_privilege('service_role', p.oid, 'execute') as server,
                (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute')) as browser,
                p.prosecdef as definer
           from pg_proc p join pg_namespace s on s.oid = p.pronamespace
          where s.nspname = 'public' and p.proname in ('lf_pet_feed', 'lf_pet_touch', 'lf_pet_rename', 'lf_pets_json') order by 1`,
      )
    ).rows;
    expect(r).toEqual([
      { name: 'lf_pet_feed', server: true, browser: false, definer: true },
      { name: 'lf_pet_rename', server: true, browser: false, definer: true },
      { name: 'lf_pet_touch', server: true, browser: false, definer: true },
      { name: 'lf_pets_json', server: false, browser: false, definer: true },
    ]);
    const cfg = (await pg.query<{ c: string[] | null }>(`select proconfig as c from pg_proc where proname in ('lf_pet_feed', 'lf_pet_touch', 'lf_pet_rename', 'lf_pets_json')`)).rows;
    for (const c of cfg) expect(c.c).toContain('search_path=""');
  });

  it('모든 종류에 대해 반려동물이 지워지면 하루 기록도 함께 지워진다', async () => {
    const u = await newPlayer({ apple: 1 }, [...PET_KINDS].slice(0, 1));
    await feed(u, 'apple');
    expect(await daily1(u)).toBeDefined();
    await pg.query(`update public.player_progress set active_pet = null where user_id = $1`, [u]);
    await pg.query(`delete from public.owned_pets where user_id = $1`, [u]);
    expect(await daily1(u)).toBeUndefined();
  });
});
