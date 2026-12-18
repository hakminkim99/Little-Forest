/**
 * 업데이트 21-C 방문 놀이 보상 DB — 로컬 PGlite 에서 실제 마이그레이션 SQL 을 그대로 실행해 확인한다.
 * (실제 운영 Supabase 가 아니다. 운영 DB 의 RLS·권한 상태는 이 테스트로 확인되지 않는다)
 */
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { VISIT_GAME_REWARD, VISIT_GAME_REWARD_DAILY_MAX } from '@little-forest/shared';
import { openLocalDatabase } from './pgliteDb';
import { createLocalAuth, type LocalAuth } from '../dev/localAuth';
import { visitGameRepo, type VisitGameRepo } from './visitGameRepo';

let pg: PGlite;
let auth: LocalAuth;
let games: VisitGameRepo;
let villageId = '';
let n = 0;

async function newPlayer(): Promise<string> {
  const u = (await auth.createUser(`visit${++n}@test.local`, 'password-1234', `놀이${n}`)).userId;
  await pg.query('insert into public.village_members (village_id, user_id) values ($1, $2)', [villageId, u]);
  await pg.query('insert into public.player_progress (user_id, currency) values ($1, 100)', [u]);
  return u;
}

const acorns = async (u: string) => (await pg.query<{ c: number }>('select currency as c from public.player_progress where user_id = $1', [u])).rows[0].c;
const daily = async (u: string) => (await pg.query<{ r: number }>('select coalesce(sum(rewarded), 0)::int as r from public.visit_game_daily where user_id = $1', [u])).rows[0].r;
const events = async (u: string) => (await pg.query<{ c: number }>('select count(*)::int as c from public.visit_game_events where user_id = $1', [u])).rows[0].c;

beforeAll(async () => {
  const local = await openLocalDatabase();
  pg = local.pg;
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  games = visitGameRepo(local.db);
  const owner = (await auth.createUser('visit-owner@test.local', 'password-1234', '촌장')).userId;
  villageId = (await pg.query<{ id: string }>(`insert into public.villages (name, owner_id) values ('놀이 마을', $1) returning id`, [owner])).rows[0].id;
});

describe('방문 놀이 보상 (lf_visit_game_reward)', () => {
  it('도토리가 들어가고 하루 판 수·요청 기록이 남는다', async () => {
    const u = await newPlayer();
    const r = await games.reward(u, randomUUID(), VISIT_GAME_REWARD, VISIT_GAME_REWARD_DAILY_MAX);
    expect(r).toMatchObject({ ok: true, acorns: VISIT_GAME_REWARD });
    expect(await acorns(u)).toBe(100 + VISIT_GAME_REWARD);
    expect(await daily(u)).toBe(1);
    expect(await events(u)).toBe(1);
  });

  it('같은 요청 두 번 → 한 번만 (도토리·한도·기록)', async () => {
    const u = await newPlayer();
    const id = randomUUID();
    const a = await games.reward(u, id, 3, VISIT_GAME_REWARD_DAILY_MAX);
    const b = await games.reward(u, id, 3, VISIT_GAME_REWARD_DAILY_MAX);
    expect(a).toMatchObject({ ok: true });
    expect(b).toMatchObject({ ok: true, duplicate: true });
    expect(await acorns(u)).toBe(103);
    expect(await daily(u)).toBe(1);
    expect(await events(u)).toBe(1);
  });

  it('하루 한도를 넘으면 아무것도 바뀌지 않는다 (도토리·기록)', async () => {
    const u = await newPlayer();
    for (let i = 0; i < VISIT_GAME_REWARD_DAILY_MAX; i++) expect((await games.reward(u, randomUUID(), 3, VISIT_GAME_REWARD_DAILY_MAX)).ok).toBe(true);
    const before = { a: await acorns(u), d: await daily(u), e: await events(u) };
    expect(await games.reward(u, randomUUID(), 3, VISIT_GAME_REWARD_DAILY_MAX)).toEqual({ ok: false, code: 'full' });
    expect({ a: await acorns(u), d: await daily(u), e: await events(u) }).toEqual(before);
    expect(before.a).toBe(100 + 3 * VISIT_GAME_REWARD_DAILY_MAX);
  });

  it('한도를 넘은 뒤에도 이미 처리한 요청을 다시 보내면 중복으로 답한다 (또 받지 않는다)', async () => {
    const u = await newPlayer();
    const first = randomUUID();
    await games.reward(u, first, 3, 1);
    expect(await games.reward(u, randomUUID(), 3, 1)).toEqual({ ok: false, code: 'full' });
    expect(await games.reward(u, first, 3, 1)).toMatchObject({ ok: true, duplicate: true });
    expect(await acorns(u)).toBe(103);
  });

  it('날짜가 바뀌면 한도가 새로 시작한다', async () => {
    const u = await newPlayer();
    for (let i = 0; i < VISIT_GAME_REWARD_DAILY_MAX; i++) await games.reward(u, randomUUID(), 3, VISIT_GAME_REWARD_DAILY_MAX);
    expect(await games.reward(u, randomUUID(), 3, VISIT_GAME_REWARD_DAILY_MAX)).toEqual({ ok: false, code: 'full' });
    await pg.query(`update public.visit_game_daily set day = day - 1 where user_id = $1`, [u]);
    expect((await games.reward(u, randomUUID(), 3, VISIT_GAME_REWARD_DAILY_MAX)).ok).toBe(true);
  });

  it('터무니없는 값(0·너무 큰 도토리·잘못된 한도)은 거절하고 아무것도 바뀌지 않는다', async () => {
    const u = await newPlayer();
    for (const [a, cap] of [[0, 5], [11, 5], [-3, 5], [3, 0], [3, 99]] as const) {
      expect(await games.reward(u, randomUUID(), a, cap), `${a}/${cap}`).toEqual({ ok: false, code: 'bad_request' });
    }
    expect(await acorns(u)).toBe(100);
    expect(await events(u)).toBe(0);
  });

  it('진행 정보가 없는 사용자는 거절', async () => {
    const u = (await auth.createUser(`visit-np${++n}@test.local`, 'password-1234', '없음')).userId;
    expect(await games.reward(u, randomUUID(), 3, 5)).toEqual({ ok: false, code: 'no_progress' });
  });

  it('두 사람의 하루 한도는 서로 따로다 (같은 요청 id 를 써도 사용자마다 한 번)', async () => {
    const a = await newPlayer();
    const b = await newPlayer();
    const id = randomUUID();
    expect((await games.reward(a, id, 3, 5)).ok).toBe(true);
    expect(await games.reward(b, id, 3, 5)).toMatchObject({ ok: true });
    expect(await acorns(a)).toBe(103);
    expect(await acorns(b)).toBe(103);
  });

  it('반환에 바뀐 도토리가 담긴 progress 가 들어 있다', async () => {
    const u = await newPlayer();
    const r = await games.reward(u, randomUUID(), 3, 5);
    expect(r.ok && r.progress.currency).toBe(103);
  });
});

describe('권한', () => {
  it('lf_visit_game_reward 는 게임 서버(service_role)만 부를 수 있고 브라우저 역할은 못 부른다', async () => {
    const r = (
      await pg.query<{ server: boolean; browser: boolean; definer: boolean; cfg: string[] | null }>(
        `select has_function_privilege('service_role', p.oid, 'execute') as server,
                (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute')) as browser,
                p.prosecdef as definer, p.proconfig as cfg
           from pg_proc p join pg_namespace s on s.oid = p.pronamespace
          where s.nspname = 'public' and p.proname = 'lf_visit_game_reward'`,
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
        `select public.lf_visit_game_reward('${u}', '${randomUUID()}', 10, 20)`,
        'select * from public.visit_game_daily',
        'select * from public.visit_game_events',
        `insert into public.visit_game_daily (user_id, day, rewarded) values ('${u}', now(), 0)`,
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
