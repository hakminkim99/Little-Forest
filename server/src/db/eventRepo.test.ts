/**
 * 업데이트 21-B 마을 이벤트 DB — 로컬 PGlite 에서 실제 마이그레이션 SQL 을 그대로 실행해 확인한다.
 * (실제 운영 Supabase 가 아니다. 운영 DB 의 RLS·권한 상태는 이 테스트로 확인되지 않는다)
 */
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { openLocalDatabase } from './pgliteDb';
import { createLocalAuth, type LocalAuth } from '../dev/localAuth';
import { eventRepo, type EventRepo } from './eventRepo';

let pg: PGlite;
let auth: LocalAuth;
let ev: EventRepo;
let villageId = '';
let n = 0;

const EVENT_ID = 'weekend_fishing';
const PERIOD = '2026-12-19';
const DAY = '2026-12-19';

async function newPlayer(): Promise<string> {
  const u = (await auth.createUser(`event${++n}@test.local`, 'password-1234', `이벤트${n}`)).userId;
  await pg.query('insert into public.village_members (village_id, user_id) values ($1, $2)', [villageId, u]);
  await pg.query('insert into public.player_progress (user_id, currency) values ($1, 100)', [u]);
  return u;
}

const acorns = async (u: string) => (await pg.query<{ c: number }>('select currency as c from public.player_progress where user_id = $1', [u])).rows[0].c;
const owned = async (u: string, item: string) =>
  (await pg.query<{ q: number }>('select coalesce(sum(quantity), 0)::int as q from public.owned_decorations where user_id = $1 and item_id = $2', [u, item])).rows[0].q;
const claimed = async (u: string, period = PERIOD) =>
  (await pg.query<{ s: number }>('select coalesce(max(claimed_stage), 0)::int as s from public.event_progress where user_id = $1 and event_id = $2 and period = $3', [u, EVENT_ID, period])).rows[0].s;
const claims = async (u: string) => (await pg.query<{ c: number }>('select count(*)::int as c from public.event_claims where user_id = $1', [u])).rows[0].c;

/** 단계 보상을 받는다 (낚시 대회 표: 1단계 5점 🌰15, 2단계 12점 🌰25, 3단계 20점 🌰40 + 낚시 깃발 / 이미 있으면 +30) */
const STAGES = [
  { need: 5, acorns: 15, deco: null as string | null, dup: 0 },
  { need: 12, acorns: 25, deco: null as string | null, dup: 0 },
  { need: 20, acorns: 40, deco: 'fishing_flag', dup: 30 },
];
const claim = (u: string, stage: 1 | 2 | 3, points: number, request = randomUUID(), period = PERIOD) => {
  const s = STAGES[stage - 1]!;
  return ev.reward(u, request, EVENT_ID, period, stage, points, s.need, s.acorns, s.deco, s.dup);
};

beforeAll(async () => {
  const local = await openLocalDatabase();
  pg = local.pg;
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  ev = eventRepo(local.db);
  const owner = (await auth.createUser('event-owner@test.local', 'password-1234', '촌장')).userId;
  villageId = (await pg.query<{ id: string }>(`insert into public.villages (name, owner_id) values ('이벤트 마을', $1) returning id`, [owner])).rows[0].id;
});

describe('이벤트 진행 읽기·저장 (lf_event_progress_get / save)', () => {
  it('처음에는 모두 0 이다', async () => {
    const u = await newPlayer();
    expect(await ev.get(u, EVENT_ID, PERIOD)).toEqual({ points: 0, day: null, dayPoints: 0, claimedStage: 0 });
  });

  it('저장한 점수·오늘 점수를 다시 읽는다', async () => {
    const u = await newPlayer();
    expect(await ev.save(u, EVENT_ID, PERIOD, 7, DAY, 7)).toBe(true);
    expect(await ev.get(u, EVENT_ID, PERIOD)).toMatchObject({ points: 7, day: DAY, dayPoints: 7, claimedStage: 0 });
  });

  it('점수와 오늘 점수는 줄어들지 않는다 (낡은 값이 늦게 와도)', async () => {
    const u = await newPlayer();
    await ev.save(u, EVENT_ID, PERIOD, 10, DAY, 10);
    await ev.save(u, EVENT_ID, PERIOD, 4, DAY, 4);
    expect(await ev.get(u, EVENT_ID, PERIOD)).toMatchObject({ points: 10, dayPoints: 10 });
  });

  it('날짜가 바뀌면 오늘 점수는 새로 시작하고, 옛 날짜 값은 새 날짜를 덮지 못한다', async () => {
    const u = await newPlayer();
    await ev.save(u, EVENT_ID, PERIOD, 10, '2026-12-19', 10);
    await ev.save(u, EVENT_ID, PERIOD, 13, '2026-12-20', 3);
    expect(await ev.get(u, EVENT_ID, PERIOD)).toMatchObject({ points: 13, day: '2026-12-20', dayPoints: 3 });
    await ev.save(u, EVENT_ID, PERIOD, 13, '2026-12-19', 10);
    expect(await ev.get(u, EVENT_ID, PERIOD)).toMatchObject({ day: '2026-12-20', dayPoints: 3 });
  });

  it('회차마다 점수가 따로다', async () => {
    const u = await newPlayer();
    await ev.save(u, EVENT_ID, '2026-12-19', 9, DAY, 9);
    await ev.save(u, EVENT_ID, '2026-12-26', 2, '2026-12-26', 2);
    expect((await ev.get(u, EVENT_ID, '2026-12-19')).points).toBe(9);
    expect((await ev.get(u, EVENT_ID, '2026-12-26')).points).toBe(2);
  });

  it('말이 안 되는 값은 거절한다', async () => {
    const u = await newPlayer();
    expect(await ev.save(u, 'Bad Id!', PERIOD, 1, DAY, 1)).toBe(false);
    expect(await ev.save(u, EVENT_ID, PERIOD, -1, DAY, 0)).toBe(false);
    expect(await ev.save(u, EVENT_ID, PERIOD, 1, DAY, 5000)).toBe(false);
  });
});

describe('단계 보상 (lf_event_reward)', () => {
  it('1단계: 도토리가 들어가고 받은 단계가 기록된다 (점수는 요청에 실린 값도 저장)', async () => {
    const u = await newPlayer();
    const r = await claim(u, 1, 5);
    expect(r).toMatchObject({ ok: true, stage: 1, acorns: 15, decoration: null });
    expect(await acorns(u)).toBe(115);
    expect(await claimed(u)).toBe(1);
    expect((await ev.get(u, EVENT_ID, PERIOD)).points).toBe(5);
    expect(r.ok && r.progress.currency).toBe(115);
  });

  it('3단계: 한정 장식이 가방에 들어온다 (장식이 없던 사람)', async () => {
    const u = await newPlayer();
    await claim(u, 1, 20);
    await claim(u, 2, 20);
    const r = await claim(u, 3, 20);
    expect(r).toMatchObject({ ok: true, stage: 3, acorns: 40, decoration: 'given' });
    expect(await owned(u, 'fishing_flag')).toBe(1);
    expect(await acorns(u)).toBe(100 + 15 + 25 + 40);
    expect(await claimed(u)).toBe(3);
    if (r.ok) expect(r.progress.decorations.find((d) => d.itemId === 'fishing_flag')?.quantity).toBe(1);
  });

  it('이미 그 장식을 가졌으면 장식 대신 도토리를 더 받는다 (장식 개수는 그대로)', async () => {
    const u = await newPlayer();
    await pg.query(`insert into public.owned_decorations (user_id, item_id, quantity) values ($1, 'fishing_flag', 1)`, [u]);
    await claim(u, 1, 20);
    await claim(u, 2, 20);
    const r = await claim(u, 3, 20);
    expect(r).toMatchObject({ ok: true, acorns: 70, decoration: 'dup' });
    expect(await owned(u, 'fishing_flag')).toBe(1);
    expect(await acorns(u)).toBe(100 + 15 + 25 + 70);
  });

  it('마을에 이미 놓은 장식도 "가진 것"으로 본다 (가방에는 없어도)', async () => {
    const u = await newPlayer();
    await pg.query(`insert into public.placed_decorations (village_id, placed_by, item_id, x, z, rot_y) values ($1, $2, 'fishing_flag', 3, 3, 0)`, [villageId, u]);
    await claim(u, 1, 20);
    await claim(u, 2, 20);
    const r = await claim(u, 3, 20);
    expect(r).toMatchObject({ ok: true, decoration: 'dup', acorns: 70 });
    expect(await owned(u, 'fishing_flag')).toBe(0);
  });

  it('점수가 모자라면 아무것도 바뀌지 않는다', async () => {
    const u = await newPlayer();
    const r = await claim(u, 1, 4);
    expect(r).toEqual({ ok: false, code: 'not_enough_points' });
    expect(await acorns(u)).toBe(100);
    expect(await claimed(u)).toBe(0);
    expect(await claims(u)).toBe(0);
  });

  it('DB 에 저장된 점수가 충분하면 요청의 점수가 작아도 받을 수 있고, 반대로 요청의 점수가 충분하면 저장 점수가 없어도 된다', async () => {
    const a = await newPlayer();
    await ev.save(a, EVENT_ID, PERIOD, 6, DAY, 6);
    expect(await claim(a, 1, 0)).toMatchObject({ ok: true });
    const b = await newPlayer();
    expect(await claim(b, 1, 6)).toMatchObject({ ok: true });
  });

  it('이미 받은 단계·건너뛰는 단계는 거절하고 아무것도 바뀌지 않는다', async () => {
    const u = await newPlayer();
    await claim(u, 1, 5);
    expect(await claim(u, 1, 5)).toEqual({ ok: false, code: 'already_claimed' });
    expect(await claim(u, 3, 99)).toEqual({ ok: false, code: 'wrong_stage' });
    expect(await acorns(u)).toBe(115);
    expect(await claimed(u)).toBe(1);
    expect(await claims(u)).toBe(1);
  });

  it('같은 요청 id 를 두 번 보내면 한 번만 준다', async () => {
    const u = await newPlayer();
    const id = randomUUID();
    expect(await claim(u, 1, 5, id)).toMatchObject({ ok: true, acorns: 15 });
    const again = await claim(u, 1, 5, id);
    expect(again).toMatchObject({ ok: true, duplicate: true });
    expect(await acorns(u)).toBe(115);
    expect(await claims(u)).toBe(1);
  });

  it('회차가 다르면 받은 단계도 따로다 (새 회차에서 1단계부터 다시)', async () => {
    const u = await newPlayer();
    await claim(u, 1, 5);
    expect(await claim(u, 1, 5, randomUUID(), '2026-12-26')).toMatchObject({ ok: true });
    expect(await claimed(u, '2026-12-19')).toBe(1);
    expect(await claimed(u, '2026-12-26')).toBe(1);
    expect(await acorns(u)).toBe(130);
  });

  it('두 번 동시에 눌러도 한 번만 받는다', async () => {
    const u = await newPlayer();
    const results = await Promise.all([claim(u, 1, 5), claim(u, 1, 5)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await acorns(u)).toBe(115);
  });

  it('말이 안 되는 값은 거절한다 (단계 0·4, 도토리 0·너무 큼, 장식 id 형식, 캐릭터 없음)', async () => {
    const u = await newPlayer();
    const base = [randomUUID(), EVENT_ID, PERIOD] as const;
    const call = (stage: number, need: number, ac: number, deco: string | null, dup: number, user = u) =>
      ev.reward(user, base[0], base[1], base[2], stage, 99, need, ac, deco, dup);
    expect(await call(0, 1, 15, null, 0)).toMatchObject({ ok: false, code: 'bad_request' });
    expect(await call(4, 1, 15, null, 0)).toMatchObject({ ok: false, code: 'bad_request' });
    expect(await call(1, 1, 0, null, 0)).toMatchObject({ ok: false, code: 'bad_request' });
    expect(await call(1, 1, 5000, null, 0)).toMatchObject({ ok: false, code: 'bad_request' });
    expect(await call(1, 1, 15, 'Bad Deco!', 0)).toMatchObject({ ok: false, code: 'bad_request' });
    const stranger = (await auth.createUser('event-stranger@test.local', 'password-1234', '없는이')).userId;
    expect(await call(1, 1, 15, null, 0, stranger)).toMatchObject({ ok: false, code: 'no_progress' });
    expect(await acorns(u)).toBe(100);
  });
});

describe('권한', () => {
  it('lf_event_* 함수는 게임 서버(service_role)만 부를 수 있고 브라우저 역할은 못 부른다', async () => {
    const r = (
      await pg.query<{ name: string; server: boolean; browser: boolean; definer: boolean; cfg: string[] | null }>(
        `select p.proname as name,
                has_function_privilege('service_role', p.oid, 'execute') as server,
                (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute')) as browser,
                p.prosecdef as definer, p.proconfig as cfg
           from pg_proc p join pg_namespace s on s.oid = p.pronamespace
          where s.nspname = 'public' and p.proname in ('lf_event_progress_get', 'lf_event_progress_save', 'lf_event_reward')
          order by p.proname`,
      )
    ).rows;
    expect(r.map((x) => x.name)).toEqual(['lf_event_progress_get', 'lf_event_progress_save', 'lf_event_reward']);
    for (const f of r) {
      expect(f, f.name).toMatchObject({ server: true, browser: false, definer: true });
      expect(f.cfg, f.name).toContain('search_path=""');
    }
  });

  it('브라우저 역할은 함수를 직접 부르거나 새 표를 읽고 쓸 수 없다', async () => {
    const u = await newPlayer();
    for (const role of ['anon', 'authenticated']) {
      for (const sql of [
        `select public.lf_event_reward('${u}', '${randomUUID()}', '${EVENT_ID}', '${PERIOD}', 1, 99, 5, 15, null, 0)`,
        `select public.lf_event_progress_save('${u}', '${EVENT_ID}', '${PERIOD}', 99, '${DAY}', 30)`,
        'select * from public.event_progress',
        'select * from public.event_claims',
        `insert into public.event_progress (user_id, event_id, period, points) values ('${u}', '${EVENT_ID}', 'x', 99)`,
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
  });
});
