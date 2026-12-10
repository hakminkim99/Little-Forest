/**
 * Stage 5-6 채집 저장 결과 확인 — 로컬 PGlite 에서 실제 마이그레이션 SQL 을 그대로 실행해 확인한다.
 * (실제 운영 Supabase 가 아니다)
 */
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import type { Reward } from '@little-forest/shared';
import { openLocalDatabase } from './pgliteDb';
import { createLocalAuth, type LocalAuth } from '../dev/localAuth';
import { activityRepo } from './activityRepo';
import { questRepo, type QuestRepo } from './questRepo';

let pg: PGlite;
let auth: LocalAuth;
let acts: ReturnType<typeof activityRepo>;
let quests: QuestRepo;
let villageId = '';
let n = 0;

async function newPlayer(): Promise<string> {
  const u = (await auth.createUser(`gev${++n}@test.local`, 'password-1234', `채집가${n}`)).userId;
  await pg.query('insert into public.village_members (village_id, user_id) values ($1, $2)', [villageId, u]);
  await pg.query('insert into public.player_progress (user_id, currency) values ($1, 0)', [u]);
  return u;
}

const flower: Reward = { items: [{ itemId: 'wildflower', quantity: 1 }], currency: 0 };
const qty = async (u: string, item = 'wildflower') =>
  (await pg.query<{ q: number }>('select quantity as q from public.inventory_items where user_id = $1 and item_id = $2', [u, item])).rows[0]?.q ?? 0;
const status = async (u: string, ev: string) =>
  (await pg.query<{ s: string }>('select status as s from public.gather_events where user_id = $1 and event_id = $2', [u, ev])).rows[0]?.s ?? null;
let spotN = 0;
const spot = () => `ev-spot-${++spotN}`;

beforeAll(async () => {
  const local = await openLocalDatabase();
  pg = local.pg;
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  acts = activityRepo(local.db);
  quests = questRepo(local.db);
  const owner = (await auth.createUser('gev-owner@test.local', 'password-1234', '촌장')).userId;
  villageId = (await pg.query<{ id: string }>(`insert into public.villages (name, owner_id) values ('채집 마을', $1) returning id`, [owner])).rows[0].id;
});

describe('채집 사건 기록', () => {
  it('정상 채집: 지급하고 사건을 "저장됨"으로 남긴다 (퀘스트가 없어도)', async () => {
    const a = await newPlayer();
    const ev = randomUUID();
    expect(await acts.gather(a, villageId, spot(), flower, 1, ev)).toMatchObject({ ok: true, progress: expect.any(Object) });
    expect(await status(a, ev)).toBe('saved');
    expect(await qty(a)).toBe(1);
  });

  it('같은 사건 id 로 다시 불러도 아이템·퀘스트 진행도는 그대로 (duplicate)', async () => {
    const a = await newPlayer();
    await quests.start(a, villageId, 'bori');
    const ev = randomUUID();
    const s = spot();
    expect(await acts.gather(a, villageId, s, flower, 1, ev)).toMatchObject({ ok: true, quest: { current: { progress: { wildflower: 1 } } } });
    for (let i = 0; i < 3; i++) {
      const again = await acts.gather(a, villageId, s, flower, 1, ev);
      expect(again).toMatchObject({ ok: true, duplicate: true, newEntries: [] });
      expect(again.ok && again.quest).toBeUndefined();
    }
    expect(await qty(a)).toBe(1);
    expect((await quests.getState(a)).current?.progress).toEqual({ wildflower: 1 });
    // 같은 사건 id 라도 다른 사람의 사건과는 따로다
    const b = await newPlayer();
    expect(await acts.gather(b, villageId, s, flower, 1, ev)).toMatchObject({ ok: true });
    expect(await qty(b)).toBe(1);
  });

  it('거절(쿨타임)된 사건은 "지급 안 함"으로 남고, 같은 id 로 다시 와도 지급하지 않는다', async () => {
    const a = await newPlayer();
    const s = spot();
    await acts.gather(a, villageId, s, flower, 60, randomUUID());
    const ev = randomUUID();
    expect(await acts.gather(a, villageId, s, flower, 60, ev)).toMatchObject({ ok: false, code: 'cooldown' });
    expect(await status(a, ev)).toBe('void');
    expect(await acts.gather(a, villageId, s, flower, 60, ev)).toEqual({ ok: false, code: 'void' });
    expect(await acts.resolveGather(a, ev, s)).toEqual({ ok: true, status: 'void' });
    expect(await qty(a)).toBe(1);
  });

  it('구성원이 아니면 거절 + "지급 안 함"', async () => {
    const outsider = (await auth.createUser(`gev-out@test.local`, 'password-1234', '나그네')).userId;
    const ev = randomUUID();
    expect(await acts.gather(outsider, villageId, spot(), flower, 1, ev)).toEqual({ ok: false, code: 'not_member' });
    expect(await status(outsider, ev)).toBe('void');
  });

  it('사건 id 가 없으면 아무것도 하지 않는다', async () => {
    const a = await newPlayer();
    const r = await pg.query<{ r: unknown }>(`select public.lf_gather_tracked($1, $2, 'x', '{"items":[{"itemId":"wildflower","quantity":1}]}', 1, null) as r`, [a, villageId]);
    expect(r.rows[0].r).toEqual({ ok: false, code: 'bad_request' });
    expect(await qty(a)).toBe(0);
  });
});

describe('결과 확인 (lf_gather_resolve)', () => {
  it('저장된 사건 → saved + 지금 진행 상태·퀘스트 상태. 몇 번 물어도 같고 아무것도 더 지급하지 않는다', async () => {
    const a = await newPlayer();
    await quests.start(a, villageId, 'bori');
    const ev = randomUUID();
    const s = spot();
    await acts.gather(a, villageId, s, flower, 1, ev);
    for (let i = 0; i < 2; i++) {
      const r = await acts.resolveGather(a, ev, s);
      expect(r).toMatchObject({ ok: true, status: 'saved', quest: { current: { progress: { wildflower: 1 } } } });
      if (r.ok && r.status === 'saved') expect(r.progress.inventory).toContainEqual({ itemId: 'wildflower', quantity: 1 });
    }
    expect(await qty(a)).toBe(1);
  });

  it('DB 에 닿지 않은 사건 → void 로 확정. 늦게 도착한 원래 요청은 지급·퀘스트·쿨타임 모두 하지 않는다', async () => {
    const a = await newPlayer();
    await quests.start(a, villageId, 'bori');
    const ev = randomUUID();
    const s = spot();
    expect(await acts.resolveGather(a, ev, s)).toEqual({ ok: true, status: 'void' });
    expect(await acts.gather(a, villageId, s, flower, 60, ev)).toEqual({ ok: false, code: 'void' });
    expect(await qty(a)).toBe(0);
    expect((await quests.getState(a)).current?.progress).toEqual({ wildflower: 0 });
    expect((await pg.query('select count(*)::int as c from public.gather_cooldowns where user_id = $1', [a])).rows[0]).toEqual({ c: 0 });
    // 새 사건 id 의 다음 채집은 정상
    expect(await acts.gather(a, villageId, s, flower, 60, randomUUID())).toMatchObject({ ok: true });
    expect(await qty(a)).toBe(1);
  });

  it('채집 트랜잭션이 통째로 취소되면 사건 기록도 없다 → 확인 결과 void', async () => {
    const a = await newPlayer();
    await quests.start(a, villageId, 'bori');
    await pg.exec(`
      create function public.test_block_quest_event() returns trigger language plpgsql as $$ begin raise exception 'blocked for test'; end; $$;
      create trigger test_block_quest_event before insert on public.quest_events for each row execute function public.test_block_quest_event();
    `);
    const ev = randomUUID();
    const s = spot();
    try {
      await expect(acts.gather(a, villageId, s, flower, 1, ev)).rejects.toThrow(/blocked for test/);
    } finally {
      await pg.exec(`drop trigger test_block_quest_event on public.quest_events; drop function public.test_block_quest_event();`);
    }
    expect(await status(a, ev)).toBeNull();
    expect(await acts.resolveGather(a, ev, s)).toEqual({ ok: true, status: 'void' });
    expect(await qty(a)).toBe(0);
    expect((await quests.getState(a)).current?.progress).toEqual({ wildflower: 0 });
  });

  it('하루 지난 사건 기록은 그 사람의 다음 채집 때 정리된다 (다른 사람 기록은 그대로)', async () => {
    const a = await newPlayer();
    const b = await newPlayer();
    const oldA = randomUUID();
    const oldB = randomUUID();
    await pg.query(`insert into public.gather_events (user_id, event_id, spot_id, status, created_at) values ($1, $2, 'x', 'saved', now() - interval '2 days')`, [a, oldA]);
    await pg.query(`insert into public.gather_events (user_id, event_id, spot_id, status, created_at) values ($1, $2, 'x', 'saved', now() - interval '2 days')`, [b, oldB]);
    await acts.gather(a, villageId, spot(), flower, 1, randomUUID());
    expect(await status(a, oldA)).toBeNull();
    expect(await status(b, oldB)).toBe('saved');
  });
});

describe('보안', () => {
  async function asBrowser(role: 'anon' | 'authenticated', userId: string | null, sql: string) {
    return pg.transaction(async (tx) => {
      await tx.exec(`set local role ${role}`);
      if (userId) await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: userId, role })]);
      return (await tx.query(sql)).rows;
    });
  }

  it('브라우저 역할은 결과 확인 함수·사건 표를 쓸 수 없다', async () => {
    const a = await newPlayer();
    for (const role of ['anon', 'authenticated'] as const) {
      for (const sql of [
        `select public.lf_gather_resolve('${a}', gen_random_uuid(), 'x')`,
        `select public.lf_gather_tracked('${a}', '${villageId}', 'x', '{"items":[{"itemId":"wildflower","quantity":5}]}', 1, gen_random_uuid())`,
        `select * from public.gather_events`,
        `insert into public.gather_events (user_id, event_id, spot_id, status) values ('${a}', gen_random_uuid(), 'x', 'saved')`,
      ]) {
        await expect(asBrowser(role, role === 'authenticated' ? a : null, sql), `${role}: ${sql}`).rejects.toThrow(/permission denied/);
      }
    }
  });

  it('두 함수는 SECURITY DEFINER + search_path="" + service_role 만 실행. 사건 표는 RLS 켜짐', async () => {
    const r = (
      await pg.query<{ name: string; definer: boolean; cfg: string[] | null; svc: boolean; anon: boolean; authed: boolean }>(
        `select p.proname as name, p.prosecdef as definer, p.proconfig as cfg,
                has_function_privilege('service_role', p.oid, 'execute') as svc,
                has_function_privilege('anon', p.oid, 'execute') as anon,
                has_function_privilege('authenticated', p.oid, 'execute') as authed
           from pg_proc p join pg_namespace s on s.oid = p.pronamespace
          where s.nspname = 'public' and p.proname in ('lf_gather_tracked', 'lf_gather_resolve') order by 1`,
      )
    ).rows;
    expect(r).toEqual([
      { name: 'lf_gather_resolve', definer: true, cfg: ['search_path=""'], svc: true, anon: false, authed: false },
      { name: 'lf_gather_tracked', definer: true, cfg: ['search_path=""'], svc: true, anon: false, authed: false },
    ]);
    expect((await pg.query(`select relrowsecurity as on from pg_class where relname = 'gather_events'`)).rows).toEqual([{ on: true }]);
  });
});
