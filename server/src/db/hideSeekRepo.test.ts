/**
 * 업데이트 20-C 숨바꼭질 보상 DB — 로컬 PGlite 에서 실제 마이그레이션 SQL 을 그대로 실행해 확인한다.
 * (실제 운영 Supabase 가 아니다. 운영 DB 의 RLS·권한 상태는 이 테스트로 확인되지 않는다)
 */
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { COLLECTION_REWARDS, HIDE_REWARD_DAILY_MAX, HIDE_REWARD_MAX, HIDE_TITLE_ID, SPECIAL_TITLES } from '@little-forest/shared';
import { openLocalDatabase } from './pgliteDb';
import { createLocalAuth, type LocalAuth } from '../dev/localAuth';
import { hideSeekRepo, type HideSeekRepo } from './hideSeekRepo';
import { collectionRepo, type CollectionRepo } from './collectionRepo';

let pg: PGlite;
let auth: LocalAuth;
let hide: HideSeekRepo;
let collection: CollectionRepo;
let villageId = '';
let n = 0;

async function newPlayer(): Promise<string> {
  const u = (await auth.createUser(`hide${++n}@test.local`, 'password-1234', `숨는이${n}`)).userId;
  await pg.query('insert into public.village_members (village_id, user_id) values ($1, $2)', [villageId, u]);
  await pg.query('insert into public.player_progress (user_id, currency) values ($1, 100)', [u]);
  return u;
}

const acorns = async (u: string) => (await pg.query<{ c: number }>('select currency as c from public.player_progress where user_id = $1', [u])).rows[0].c;
const title = async (u: string) => (await pg.query<{ t: string | null }>('select active_title as t from public.player_progress where user_id = $1', [u])).rows[0].t;
const claims = async (u: string) => (await pg.query<{ c: number }>(`select count(*)::int as c from public.collection_reward_claims where user_id = $1 and reward_id = 'hide_seek_dreamer'`, [u])).rows[0].c;
const daily = async (u: string) => (await pg.query<{ r: number }>('select coalesce(sum(rewarded), 0)::int as r from public.hide_seek_daily where user_id = $1', [u])).rows[0].r;
const events = async (u: string) => (await pg.query<{ c: number }>('select count(*)::int as c from public.hide_seek_events where user_id = $1', [u])).rows[0].c;

beforeAll(async () => {
  const local = await openLocalDatabase();
  pg = local.pg;
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  hide = hideSeekRepo(local.db);
  collection = collectionRepo(local.db);
  const owner = (await auth.createUser('hide-owner@test.local', 'password-1234', '촌장')).userId;
  villageId = (await pg.query<{ id: string }>(`insert into public.villages (name, owner_id) values ('숨바꼭질 마을', $1) returning id`, [owner])).rows[0].id;
});

describe('숨바꼭질 보상 (lf_hide_seek_reward)', () => {
  it('도토리가 들어가고, 처음 한 판이면 칭호 "숨바꼭질 꿈나무"가 달린다', async () => {
    const u = await newPlayer();
    const r = await hide.reward(u, randomUUID(), 13, HIDE_REWARD_DAILY_MAX);
    expect(r).toMatchObject({ ok: true, acorns: 13, first: true });
    expect(await acorns(u)).toBe(113);
    expect(await claims(u)).toBe(1);
    expect(await title(u)).toBe(HIDE_TITLE_ID);
    expect(await daily(u)).toBe(1);
  });

  it('두 번째 판은 칭호를 또 주지 않고, 이미 달고 있는 다른 칭호를 바꾸지도 않는다', async () => {
    const u = await newPlayer();
    await pg.query(`update public.player_progress set active_title = 'sprout_collector' where user_id = $1`, [u]);
    const a = await hide.reward(u, randomUUID(), 5, HIDE_REWARD_DAILY_MAX);
    expect(a).toMatchObject({ ok: true, first: true });
    expect(await title(u)).toBe('sprout_collector'); // 달고 있던 칭호는 그대로
    expect(await claims(u)).toBe(1);
    const b = await hide.reward(u, randomUUID(), 5, HIDE_REWARD_DAILY_MAX);
    expect(b).toMatchObject({ ok: true, first: false });
    expect(await claims(u)).toBe(1);
    expect(await acorns(u)).toBe(110);
  });

  it('같은 요청 두 번 → 한 번만 (도토리·한도·기록)', async () => {
    const u = await newPlayer();
    const id = randomUUID();
    const a = await hide.reward(u, id, 8, HIDE_REWARD_DAILY_MAX);
    const b = await hide.reward(u, id, 8, HIDE_REWARD_DAILY_MAX);
    expect(a).toMatchObject({ ok: true, first: true });
    expect(b).toMatchObject({ ok: true, duplicate: true });
    expect(await acorns(u)).toBe(108);
    expect(await daily(u)).toBe(1);
    expect(await events(u)).toBe(1);
  });

  it('하루 한도를 넘으면 아무것도 바뀌지 않는다 (도토리·기록·칭호)', async () => {
    const u = await newPlayer();
    for (let i = 0; i < HIDE_REWARD_DAILY_MAX; i++) expect((await hide.reward(u, randomUUID(), 5, HIDE_REWARD_DAILY_MAX)).ok).toBe(true);
    const before = { a: await acorns(u), d: await daily(u), e: await events(u) };
    const r = await hide.reward(u, randomUUID(), 13, HIDE_REWARD_DAILY_MAX);
    expect(r).toEqual({ ok: false, code: 'full' });
    expect({ a: await acorns(u), d: await daily(u), e: await events(u) }).toEqual(before);
    expect(before.a).toBe(100 + 5 * HIDE_REWARD_DAILY_MAX);
  });

  it('날짜가 바뀌면 한도가 새로 시작한다', async () => {
    const u = await newPlayer();
    for (let i = 0; i < HIDE_REWARD_DAILY_MAX; i++) await hide.reward(u, randomUUID(), 5, HIDE_REWARD_DAILY_MAX);
    expect(await hide.reward(u, randomUUID(), 5, HIDE_REWARD_DAILY_MAX)).toEqual({ ok: false, code: 'full' });
    // "어제 한 것"으로 돌린다
    await pg.query(`update public.hide_seek_daily set day = day - 1 where user_id = $1`, [u]);
    expect((await hide.reward(u, randomUUID(), 5, HIDE_REWARD_DAILY_MAX)).ok).toBe(true);
  });

  it('터무니없는 값(0·너무 큰 도토리·잘못된 한도)은 거절하고 아무것도 바뀌지 않는다', async () => {
    const u = await newPlayer();
    for (const [a, cap] of [[0, 6], [31, 6], [-5, 6], [5, 0], [5, 99]] as const) {
      expect(await hide.reward(u, randomUUID(), a, cap), `${a}/${cap}`).toEqual({ ok: false, code: 'bad_request' });
    }
    expect(await acorns(u)).toBe(100);
    expect(await events(u)).toBe(0);
  });

  it('진행 정보가 없는 사용자는 거절', async () => {
    const u = (await auth.createUser(`hide-np${++n}@test.local`, 'password-1234', '없음')).userId;
    expect(await hide.reward(u, randomUUID(), 5, 6)).toEqual({ ok: false, code: 'no_progress' });
  });

  it('한 판 최대 보상 상수가 DB 가 받는 범위 안', () => {
    expect(HIDE_REWARD_MAX).toBeLessThanOrEqual(30);
  });
});

describe('특별 칭호 (도감과 별개)', () => {
  it('collection_rewards 의 자리 표시 행은 일반 도감으로는 받을 수 없고, 도감 보상 9개 목록은 그대로다', async () => {
    const rows = (await pg.query<{ reward_id: string; need_count: number }>(`select reward_id, need_count from public.collection_rewards where reward_id = 'hide_seek_dreamer'`)).rows;
    expect(rows).toEqual([{ reward_id: 'hide_seek_dreamer', need_count: 999 }]);
    expect(SPECIAL_TITLES.map((t) => t.id)).toEqual(['hide_seek_dreamer', 'cave_conqueror']);
    expect(COLLECTION_REWARDS.map((r) => r.id)).not.toContain('hide_seek_dreamer');
    const u = await newPlayer();
    await pg.query(`insert into public.collection_entries (user_id, item_id) select $1, item_id from public.collection_reward_items where reward_id = 'forest_legend'`, [u]);
    const r = await collection.claim(u, villageId, 'hide_seek_dreamer');
    expect(r.ok).toBe(false);
    expect(await claims(u)).toBe(0);
  });

  it('받은 특별 칭호는 이름표에 달 수 있다 (lf_set_title)', async () => {
    const u = await newPlayer();
    await hide.reward(u, randomUUID(), 5, 6);
    await pg.query(`update public.player_progress set active_title = null where user_id = $1`, [u]);
    const r = await collection.setTitle(u, HIDE_TITLE_ID);
    expect(r.ok).toBe(true);
    expect(await title(u)).toBe(HIDE_TITLE_ID);
  });
});

describe('권한', () => {
  it('lf_hide_seek_reward 는 게임 서버(service_role)만 부를 수 있고 브라우저 역할은 못 부른다', async () => {
    const r = (
      await pg.query<{ server: boolean; browser: boolean; definer: boolean; cfg: string[] | null }>(
        `select has_function_privilege('service_role', p.oid, 'execute') as server,
                (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute')) as browser,
                p.prosecdef as definer, p.proconfig as cfg
           from pg_proc p join pg_namespace s on s.oid = p.pronamespace
          where s.nspname = 'public' and p.proname = 'lf_hide_seek_reward'`,
      )
    ).rows;
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ server: true, browser: false, definer: true });
    expect(r[0].cfg).toContain('search_path=""');
  });

  it('브라우저 역할은 함수를 직접 부르거나 새 표를 읽고 쓸 수 없다', async () => {
    const u = await newPlayer();
    for (const role of ['anon', 'authenticated']) {
      for (const sql of [
        `select public.lf_hide_seek_reward('${u}', '${randomUUID()}', 30, 20)`,
        'select * from public.hide_seek_daily',
        'select * from public.hide_seek_events',
        `insert into public.hide_seek_daily (user_id, day, rewarded) values ('${u}', now(), 0)`,
        `update public.player_progress set currency = 99999 where user_id = '${u}'`,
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
