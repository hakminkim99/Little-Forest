/**
 * 업데이트 26-B 주민 친밀도 DB — 로컬 PGlite 에서 실제 마이그레이션 SQL 을 그대로 실행해 확인한다.
 * (실제 운영 Supabase 가 아니다. PGlite 는 연결이 하나라 진짜 동시 실행은 볼 수 없고, 겹쳐 온 요청이 차례로 처리된 결과를 본다)
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import {
  FRIEND_DAILY_GAIN,
  FRIEND_GIFT_GAIN,
  FRIEND_LEVELS,
  FRIEND_QUEST_GAIN,
  FRIEND_REWARD_LEVELS,
  FRIEND_TALK_GAIN,
  FRIEND_TITLES,
  VILLAGER_FAVORITES,
  VILLAGER_GIFT_BLOCKED,
  VILLAGER_IDS,
  dailyKey,
  friendLevelReward,
  type VillagerId,
} from '@little-forest/shared';
import { openLocalDatabase } from './pgliteDb';
import { createLocalAuth, type LocalAuth } from '../dev/localAuth';
import { friendshipRepo, type FriendshipRepo } from './friendshipRepo';
import { collectionRepo } from './collectionRepo';
import { activityRepo } from './activityRepo';
import type { Db } from './db';

let pg: PGlite;
let db: Db;
let auth: LocalAuth;
let friends: FriendshipRepo;
let villageId = '';
let otherVillage = '';
let n = 0;

async function newPlayer(items: Record<string, number> = {}): Promise<string> {
  const u = (await auth.createUser(`friend${++n}@test.local`, 'password-1234', `친구${n}`)).userId;
  for (const v of [villageId, otherVillage]) await pg.query('insert into public.village_members (village_id, user_id) values ($1, $2)', [v, u]);
  await pg.query('insert into public.player_progress (user_id, currency) values ($1, 0)', [u]);
  for (const [item, q] of Object.entries(items)) {
    await pg.query('insert into public.inventory_items (user_id, item_id, quantity) values ($1, $2, $3)', [u, item, q]);
  }
  return u;
}
const acorns = async (u: string) => (await pg.query<{ c: number }>('select currency as c from public.player_progress where user_id = $1', [u])).rows[0].c;
const qty = async (u: string, item: string) =>
  (await pg.query<{ q: number }>('select quantity as q from public.inventory_items where user_id = $1 and item_id = $2', [u, item])).rows[0]?.q ?? 0;
const points = async (u: string, villager: VillagerId, village = villageId) => (await friends.state(u, village)).find((f) => f.villagerId === villager)?.points ?? 0;
const setPoints = (u: string, villager: VillagerId, p: number, village = villageId) =>
  pg.query(
    `insert into public.villager_friendship (user_id, village_id, villager_id, points) values ($1, $2, $3, $4)
     on conflict (user_id, village_id, villager_id) do update set points = excluded.points`,
    [u, village, villager, p],
  );
/** 받은 날을 하루 전으로 (날이 바뀐 것과 같다) */
const nextDay = (u: string) => pg.query('update public.villager_friendship set talk_day = talk_day - 1, gift_day = gift_day - 1 where user_id = $1', [u]);
const claim = (u: string, villager: VillagerId, level: number, village = villageId) => {
  const { reward, titleId } = friendLevelReward(villager, level);
  return friends.claim(u, village, villager, level, reward, titleId);
};

beforeAll(async () => {
  const local = await openLocalDatabase();
  pg = local.pg;
  db = local.db;
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  friends = friendshipRepo(db);
  for (const name of ['친구 마을', '다른 마을']) {
    const owner = (await auth.createUser(`friend-owner${++n}@test.local`, 'password-1234', '촌장')).userId;
    const id = (await pg.query<{ id: string }>('insert into public.villages (name, owner_id) values ($1, $2) returning id', [name, owner])).rows[0].id;
    if (!villageId) villageId = id;
    else otherVillage = id;
  }
});

describe('정의가 shared 와 같다', () => {
  it('좋아하는 것 · 단계 · 칭호', async () => {
    const rows = (await pg.query<{ villager_id: VillagerId; item_id: string }>('select villager_id, item_id from public.villager_favorites')).rows;
    for (const id of VILLAGER_IDS) {
      expect(rows.filter((r) => r.villager_id === id).map((r) => r.item_id).sort(), id).toEqual([...VILLAGER_FAVORITES[id]].sort());
    }
    expect(rows).toHaveLength(Object.values(VILLAGER_FAVORITES).flat().length);

    const level = async (p: number) => (await pg.query<{ l: number }>('select public.lf_villager_friend_level($1) as l', [p])).rows[0].l;
    for (let i = 0; i < FRIEND_LEVELS.length; i++) {
      expect(await level(FRIEND_LEVELS[i])).toBe(i + 1);
      if (i > 0) expect(await level(FRIEND_LEVELS[i] - 1)).toBe(i);
    }

    const titles = (await pg.query<{ id: string; need: number }>(`select reward_id as id, need_count as need from public.collection_rewards where reward_id like 'friend\\_%'`)).rows;
    expect(titles.map((t) => t.id).sort()).toEqual(FRIEND_TITLES.map((t) => t.id).sort());
    expect(titles.every((t) => t.need === 999)).toBe(true);
  });

  it('브라우저 역할은 새 표와 함수를 쓸 수 없다', async () => {
    for (const role of ['anon', 'authenticated']) {
      for (const table of ['villager_favorites', 'villager_friend_events', 'villager_friend_rewards']) {
        const r = await pg.query<{ ok: boolean }>(`select has_table_privilege($1, $2, 'select') as ok`, [role, `public.${table}`]);
        expect(r.rows[0].ok, `${role} ${table}`).toBe(false);
      }
      const fns = await pg.query<{ name: string; ok: boolean }>(
        `select p.proname as name, has_function_privilege($1, p.oid, 'execute') as ok from pg_proc p join pg_namespace s on s.oid = p.pronamespace
         where s.nspname = 'public' and p.proname like 'lf\\_villager\\_friend\\_%'`,
        [role],
      );
      expect(fns.rows).toHaveLength(8);
      for (const f of fns.rows) expect(f.ok, `${role} ${f.name}`).toBe(false);
    }
  });

  it('처음 점수: 만난 횟수 3번마다 1점, 최대 10점 (마이그레이션의 update 문 그대로)', async () => {
    const sql = readFileSync(new URL('../../../supabase/migrations/20270118000000_villager_friendship_points.sql', import.meta.url), 'utf8');
    const update = /^update public\.villager_friendship set points = .*;$/m.exec(sql)![0];
    const u = await newPlayer();
    const visits: [VillagerId, number, number][] = [['momo', 2, 0], ['gomdol', 3, 1], ['yeoul', 29, 9], ['naru', 500, 10]];
    for (const [v, count] of visits) {
      await pg.query('insert into public.villager_friendship (user_id, village_id, villager_id, visits) values ($1, $2, $3, $4)', [u, villageId, v, count]);
    }
    // 다른 테스트의 행은 건드리지 않게 이 사람에게만
    await pg.query(update.replace(/;$/, ` and user_id = '${u}'`));
    for (const [v, , want] of visits) expect(await points(u, v), v).toBe(want);
  });
});

describe('이야기', () => {
  it('하루에 한 번만 +2, 날이 바뀌면 다시. 주민마다 따로', async () => {
    const u = await newPlayer();
    expect(await friends.talk(u, villageId, 'momo')).toMatchObject({ ok: true, gain: FRIEND_TALK_GAIN, friend: { points: 2, talkDay: dailyKey(Date.now()) } });
    expect(await friends.talk(u, villageId, 'momo')).toMatchObject({ ok: true, gain: 0, friend: { points: 2 } });
    expect(await friends.talk(u, villageId, 'gomdol')).toMatchObject({ ok: true, gain: 2 });
    await nextDay(u);
    expect(await friends.talk(u, villageId, 'momo')).toMatchObject({ ok: true, gain: 2, friend: { points: 4 } });
  });

  it('구성원이 아니거나 모르는 주민이면 거절', async () => {
    const outsider = (await auth.createUser(`friend-out${++n}@test.local`, 'password-1234', '손님')).userId;
    expect(await friends.talk(outsider, villageId, 'momo')).toEqual({ ok: false, code: 'not_member' });
    expect(await friends.talk(await newPlayer(), villageId, 'nobody' as VillagerId)).toEqual({ ok: false, code: 'bad_request' });
  });

  it('lf_talk_villager 는 전과 같다: 첫 선물 한 번, visits 는 점수와 따로', async () => {
    const u = await newPlayer();
    const acts = activityRepo(db);
    const gift = { items: [], currency: 30 };
    expect(await acts.talkVillager(u, villageId, 'momo', gift, null)).toMatchObject({ ok: true, visitsBefore: 0, gift });
    // 친밀도 행이 먼저 생겨도(선물·부탁) 첫 만남 선물은 그대로 받는다
    await friends.talk(u, villageId, 'coco');
    expect(await acts.talkVillager(u, villageId, 'coco', gift, null)).toMatchObject({ ok: true, visitsBefore: 0, gift });
    expect(await acts.talkVillager(u, villageId, 'coco', gift, null)).toMatchObject({ ok: true, visitsBefore: 1, gift: null });
    expect(await acorns(u)).toBe(60);
    expect(await points(u, 'momo')).toBe(0);
  });
});

describe('선물', () => {
  it('좋아하는 것 +5 · 보통 +2, 1개만 줄고, 좋아하는 것은 알아낸 목록에 남는다', async () => {
    const u = await newPlayer({ tulip: 2, stone: 1 });
    expect(await friends.gift(u, villageId, randomUUID(), 'momo', 'tulip')).toMatchObject({ ok: true, gain: FRIEND_GIFT_GAIN.love, love: true, friend: { points: 5, found: ['tulip'] } });
    expect(await qty(u, 'tulip')).toBe(1);
    expect(await friends.gift(u, villageId, randomUUID(), 'gomdol', 'stone')).toMatchObject({ ok: true, gain: FRIEND_GIFT_GAIN.ok, love: false, friend: { points: 2, found: [] } });
    expect(await qty(u, 'stone')).toBe(0);
  });

  it('주민마다 하루 1번. 한도를 넘으면 가방은 그대로, 날이 바뀌면 다시', async () => {
    const u = await newPlayer({ tulip: 5 });
    expect((await friends.gift(u, villageId, randomUUID(), 'momo', 'tulip')).ok).toBe(true);
    expect(await friends.gift(u, villageId, randomUUID(), 'momo', 'tulip')).toEqual({ ok: false, code: 'already_today' });
    expect(await qty(u, 'tulip')).toBe(4);
    await nextDay(u);
    expect(await friends.gift(u, villageId, randomUUID(), 'momo', 'tulip')).toMatchObject({ ok: true, friend: { points: 10 } });
  });

  it('없는 물건·줄 수 없는 물건은 거절하고 아무것도 바뀌지 않는다', async () => {
    const u = await newPlayer(Object.fromEntries(VILLAGER_GIFT_BLOCKED.map((i) => [i, 3])));
    expect(await friends.gift(u, villageId, randomUUID(), 'momo', 'tulip')).toEqual({ ok: false, code: 'no_item' });
    for (const item of VILLAGER_GIFT_BLOCKED) {
      expect(await friends.gift(u, villageId, randomUUID(), 'momo', item)).toEqual({ ok: false, code: 'not_giftable' });
      expect(await qty(u, item)).toBe(3);
    }
    expect(await points(u, 'momo')).toBe(0);
  });

  it('같은 요청이 두 번 오면 한 번만, 같은 id 로 다른 것을 보내면 거절', async () => {
    const u = await newPlayer({ tulip: 3, stone: 3 });
    const id = randomUUID();
    const [a, b] = await Promise.all([friends.gift(u, villageId, id, 'momo', 'tulip'), friends.gift(u, villageId, id, 'momo', 'tulip')]);
    expect([a, b].filter((r) => r.ok && r.duplicate)).toHaveLength(1);
    expect(await qty(u, 'tulip')).toBe(2);
    expect(await points(u, 'momo')).toBe(5);
    expect(await friends.gift(u, villageId, id, 'momo', 'stone')).toEqual({ ok: false, code: 'request_conflict' });
    expect(await friends.gift(u, villageId, id, 'gomdol', 'tulip')).toEqual({ ok: false, code: 'request_conflict' });
    expect(await friends.gift(u, otherVillage, id, 'momo', 'tulip')).toEqual({ ok: false, code: 'request_conflict' });
    expect(await qty(u, 'stone')).toBe(3);
  });
});

describe('부탁', () => {
  const today = dailyKey(Date.now());
  const addDaily = (u: string, status: 'active' | 'completed') =>
    pg.query(
      `insert into public.player_daily_quests (user_id, day, villager_id, template_id, status, claimed_at) values ($1, $2, 'gomdol', 'd_branch', $3, case when $3 = 'completed' then now() end)
       on conflict (user_id, day, villager_id) do update set status = excluded.status, claimed_at = excluded.claimed_at, completed_at = now()`,
      [u, today, status],
    );

  it('오늘의 부탁 +4: 끝낸 것만, 두 번 보고해도 한 번', async () => {
    const u = await newPlayer();
    expect(await friends.quest(u, villageId, 'gomdol', { day: today })).toEqual({ ok: false, code: 'not_completed' });
    await addDaily(u, 'active');
    expect(await friends.quest(u, villageId, 'gomdol', { day: today })).toEqual({ ok: false, code: 'not_completed' });
    await addDaily(u, 'completed');
    expect(await friends.quest(u, villageId, 'gomdol', { day: today })).toMatchObject({ ok: true, gain: FRIEND_DAILY_GAIN, friend: { points: 4 } });
    expect(await friends.quest(u, villageId, 'gomdol', { day: today })).toMatchObject({ ok: true, gain: 0, friend: { points: 4 } });
    // 다른 마을에 보고해도 또 오르지 않는다
    expect(await friends.quest(u, otherVillage, 'gomdol', { day: today })).toMatchObject({ ok: true, gain: 0, friend: { points: 0 } });
    expect(await friends.quest(u, villageId, 'momo', { day: today })).toEqual({ ok: false, code: 'not_completed' });
  });

  it('이야기 퀘스트 +10: 부탁한 주민에게만, 퀘스트마다 한 번', async () => {
    const u = await newPlayer();
    const q = { questId: 'gather_wildflowers' };
    expect(await friends.quest(u, villageId, 'bori', q)).toEqual({ ok: false, code: 'not_completed' });
    await pg.query(`insert into public.player_quests (user_id, quest_id, status, completed_at, claimed_at) values ($1, $2, 'completed', now(), now())`, [u, q.questId]);
    expect(await friends.quest(u, villageId, 'naru', q)).toEqual({ ok: false, code: 'not_completed' });
    expect(await friends.quest(u, villageId, 'bori', q)).toMatchObject({ ok: true, gain: FRIEND_QUEST_GAIN, friend: { points: 10 } });
    expect(await friends.quest(u, villageId, 'bori', q)).toMatchObject({ ok: true, gain: 0, friend: { points: 10 } });
  });
});

describe('단계 보상', () => {
  it('점수가 모자라면 거절', async () => {
    const u = await newPlayer();
    await setPoints(u, 'momo', FRIEND_LEVELS[2] - 1);
    expect(await claim(u, 'momo', 3)).toEqual({ ok: false, code: 'not_reached' });
    expect(await qty(u, 'daisy')).toBe(0);
  });

  it('단계를 건너뛰어도 모두 받고, 두 번은 못 받는다. 칭호는 달 수 있다', async () => {
    const u = await newPlayer();
    await setPoints(u, 'momo', 250);
    for (const level of FRIEND_REWARD_LEVELS) expect((await claim(u, 'momo', level)).ok, `♥${level}`).toBe(true);
    expect((await friends.state(u, villageId))[0].claimed).toEqual([2, 3, 4, 5]);
    expect([await qty(u, 'daisy'), await qty(u, 'carrot_seed'), await acorns(u)]).toEqual([3, 2, 50]);
    for (const level of FRIEND_REWARD_LEVELS) expect(await claim(u, 'momo', level)).toEqual({ ok: false, code: 'already' });
    expect([await qty(u, 'daisy'), await acorns(u)]).toEqual([3, 50]);

    const titles = collectionRepo(db);
    expect(await titles.state(u)).toEqual({ claimed: ['friend_momo'], activeTitle: 'friend_momo' });
  });

  it('다른 마을에서 또 받을 수 없다 (계정마다 한 번)', async () => {
    const u = await newPlayer();
    for (const v of [villageId, otherVillage]) await setPoints(u, 'mango', 60, v);
    expect((await claim(u, 'mango', 3)).ok).toBe(true);
    expect(await claim(u, 'mango', 3, otherVillage)).toEqual({ ok: false, code: 'already' });
    expect(await qty(u, 'apple')).toBe(5);
    expect((await friends.state(u, otherVillage))[0].claimed).toEqual([3]);
  });

  it('모든 주민의 보상을 DB 가 받아들이고, 이상한 보상은 거절한다', async () => {
    const u = await newPlayer();
    for (const id of VILLAGER_IDS) {
      await setPoints(u, id, 200);
      for (const level of FRIEND_REWARD_LEVELS) expect((await claim(u, id, level)).ok, `${id} ♥${level}`).toBe(true);
    }
    const v = await newPlayer();
    await setPoints(v, 'momo', 200);
    expect(await friends.claim(v, villageId, 'momo', 5, { items: [], currency: 51 }, null)).toEqual({ ok: false, code: 'bad_request' });
    expect(await friends.claim(v, villageId, 'momo', 5, null, 'friend_gomdol')).toEqual({ ok: false, code: 'bad_request' });
    expect(await friends.claim(v, villageId, 'momo', 4, null, 'friend_momo')).toEqual({ ok: false, code: 'bad_request' });
    expect(await friends.claim(v, villageId, 'momo', 6, null, null)).toEqual({ ok: false, code: 'bad_request' });
  });
});
