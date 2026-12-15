/**
 * 업데이트 18 선물 · 마을 게시판 DB — 로컬 PGlite 에서 실제 마이그레이션 SQL 을 그대로 실행해 확인한다.
 * (실제 운영 Supabase 가 아니다. 운영 DB 의 RLS·권한 상태는 이 테스트로 확인되지 않는다)
 */
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { BOARD_DAILY_LIMIT, BOARD_MAX_POSTS, GIFT_DAILY_LIMIT } from '@little-forest/shared';
import { openLocalDatabase } from './pgliteDb';
import { createLocalAuth, type LocalAuth } from '../dev/localAuth';
import { friendsRepo, type FriendsRepo } from './friendsRepo';

let pg: PGlite;
let auth: LocalAuth;
let repo: FriendsRepo;
let villageId = '';
let ownerId = '';
let n = 0;

async function newPlayer(bag: Record<string, number> = {}, village = villageId): Promise<string> {
  const u = (await auth.createUser(`friend${++n}@test.local`, 'password-1234', `친구${n}`)).userId;
  await pg.query('insert into public.village_members (village_id, user_id) values ($1, $2)', [village, u]);
  await pg.query('insert into public.player_progress (user_id, currency) values ($1, 0)', [u]);
  for (const [item, q] of Object.entries(bag)) {
    await pg.query('insert into public.inventory_items (user_id, item_id, quantity) values ($1, $2, $3)', [u, item, q]);
  }
  return u;
}

const qty = async (u: string, item: string) =>
  (await pg.query<{ q: number }>('select quantity as q from public.inventory_items where user_id = $1 and item_id = $2', [u, item])).rows[0]?.q ?? 0;
const collected = async (u: string, item: string) =>
  (await pg.query('select 1 from public.collection_entries where user_id = $1 and item_id = $2', [u, item])).rows.length > 0;

beforeAll(async () => {
  const local = await openLocalDatabase();
  pg = local.pg;
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  repo = friendsRepo(local.db);
  ownerId = (await auth.createUser('friend-owner@test.local', 'password-1234', '촌장')).userId;
  villageId = (await pg.query<{ id: string }>(`insert into public.villages (name, owner_id) values ('친구 마을', $1) returning id`, [ownerId])).rows[0].id;
  await pg.query(`insert into public.village_members (village_id, user_id, role) values ($1, $2, 'owner')`, [villageId, ownerId]);
  await pg.query('insert into public.player_progress (user_id, currency) values ($1, 0)', [ownerId]);
}, 120_000);

describe('선물 (lf_send_gift)', () => {
  it('보낸 사람 가방에서 빼고 받는 사람 가방·도감에 넣는다', async () => {
    const a = await newPlayer({ peach: 3 });
    const b = await newPlayer();
    const r = await repo.sendGift(a, b, villageId, randomUUID(), 'peach', 2, '맛있게 먹어!');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(await qty(a, 'peach')).toBe(1);
    expect(await qty(b, 'peach')).toBe(2);
    expect(await collected(b, 'peach')).toBe(true);
    expect(r.newEntries).toEqual(['peach']);
    expect(r.giftsToday).toBe(1);
    expect(r.senderProgress.inventory.find((i) => i.itemId === 'peach')?.quantity).toBe(1);
    expect(r.receiverProgress?.inventory.find((i) => i.itemId === 'peach')?.quantity).toBe(2);
  });

  it('가진 개수를 모두 주면 가방에서 사라진다', async () => {
    const a = await newPlayer({ shell: 2 });
    const b = await newPlayer({ shell: 5 });
    await pg.query(`insert into public.collection_entries (user_id, item_id) values ($1, 'shell')`, [b]);
    const r = await repo.sendGift(a, b, villageId, randomUUID(), 'shell', 2, '');
    expect(r.ok).toBe(true);
    expect(await qty(a, 'shell')).toBe(0);
    expect(await qty(b, 'shell')).toBe(7);
    if (r.ok) expect(r.newEntries).toEqual([]);
  });

  it('같은 요청 id 는 한 번만 옮긴다', async () => {
    const a = await newPlayer({ apple: 5 });
    const b = await newPlayer();
    const req = randomUUID();
    expect((await repo.sendGift(a, b, villageId, req, 'apple', 2, '')).ok).toBe(true);
    const again = await repo.sendGift(a, b, villageId, req, 'apple', 2, '');
    expect(again.ok && again.duplicate).toBe(true);
    expect(await qty(a, 'apple')).toBe(3);
    expect(await qty(b, 'apple')).toBe(2);
    // 같은 id 에 다른 내용이면 거절
    const other = await repo.sendGift(a, b, villageId, req, 'apple', 3, '');
    expect(other).toEqual({ ok: false, code: 'request_conflict' });
  });

  it('모자라면·자기 자신·다른 마을·잘못된 개수는 거절하고 아무것도 바꾸지 않는다', async () => {
    const a = await newPlayer({ daisy: 1 });
    const b = await newPlayer();
    expect(await repo.sendGift(a, b, villageId, randomUUID(), 'daisy', 2, '')).toEqual({ ok: false, code: 'not_enough_items' });
    expect(await repo.sendGift(a, b, villageId, randomUUID(), 'koi', 1, '')).toEqual({ ok: false, code: 'not_enough_items' });
    expect(await repo.sendGift(a, a, villageId, randomUUID(), 'daisy', 1, '')).toEqual({ ok: false, code: 'self_gift' });
    expect(await repo.sendGift(a, b, villageId, randomUUID(), 'daisy', 0, '')).toEqual({ ok: false, code: 'bad_request' });
    expect(await repo.sendGift(a, b, villageId, randomUUID(), 'daisy', 11, '')).toEqual({ ok: false, code: 'bad_request' });
    expect(await repo.sendGift(a, b, villageId, randomUUID(), 'daisy', 1, '가'.repeat(41))).toEqual({ ok: false, code: 'bad_request' });
    const otherVillage = (await pg.query<{ id: string }>(`insert into public.villages (name, owner_id) values ('옆 마을', $1) returning id`, [ownerId])).rows[0].id;
    const stranger = await newPlayer({}, otherVillage);
    expect(await repo.sendGift(a, stranger, villageId, randomUUID(), 'daisy', 1, '')).toEqual({ ok: false, code: 'not_member' });
    expect(await qty(a, 'daisy')).toBe(1);
    expect(await qty(b, 'daisy')).toBe(0);
  });

  it(`하루에 ${GIFT_DAILY_LIMIT}번까지`, async () => {
    const a = await newPlayer({ pinecone: 99 });
    const b = await newPlayer();
    for (let i = 0; i < GIFT_DAILY_LIMIT; i++) expect((await repo.sendGift(a, b, villageId, randomUUID(), 'pinecone', 1, '')).ok).toBe(true);
    expect(await repo.sendGift(a, b, villageId, randomUUID(), 'pinecone', 1, '')).toEqual({ ok: false, code: 'daily_limit' });
    expect(await qty(b, 'pinecone')).toBe(GIFT_DAILY_LIMIT);
  });

  it('브라우저 역할은 함수를 부를 수도, 기록을 읽을 수도 없다', async () => {
    for (const role of ['anon', 'authenticated']) {
      await expect(
        pg.transaction(async (tx) => {
          await tx.exec(`set local role ${role}`);
          await tx.query(`select public.lf_send_gift(gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 'peach', 1, '')`);
        }),
      ).rejects.toThrow();
      await expect(
        pg.transaction(async (tx) => {
          await tx.exec(`set local role ${role}`);
          await tx.query('select * from public.gift_events');
        }),
      ).rejects.toThrow();
    }
  });
});

describe('마을 게시판 (lf_board_*)', () => {
  it('붙이면 새것부터 보이고, 이름·색·글이 들어 있다', async () => {
    const a = await newPlayer();
    const r1 = await repo.boardPost(a, villageId, randomUUID(), '  내일 낚시 같이 해요!  ', 'mint');
    const r2 = await repo.boardPost(a, villageId, randomUUID(), '사과 나눠 드려요 🍎', 'pink');
    expect(r1.ok && r2.ok).toBe(true);
    if (!r2.ok) return;
    expect(r2.posts[0]).toMatchObject({ userId: a, text: '사과 나눠 드려요 🍎', color: 'pink', hearts: [] });
    expect(r2.posts[1]).toMatchObject({ text: '내일 낚시 같이 해요!', color: 'mint' });
    expect(r2.posts[0].name).toBeTruthy();
    expect(typeof r2.posts[0].createdAt).toBe('number');
    const list = await repo.boardList(a, villageId);
    expect(list.ok && list.posts.length).toBeGreaterThanOrEqual(2);
  });

  it('같은 요청 id 는 한 장만, 잘못된 글·색은 거절', async () => {
    const a = await newPlayer();
    const req = randomUUID();
    await repo.boardPost(a, villageId, req, '한 장만', 'yellow');
    const again = await repo.boardPost(a, villageId, req, '한 장만', 'yellow');
    expect(again.ok && again.duplicate).toBe(true);
    const count = (await pg.query<{ c: number }>('select count(*)::int as c from public.board_posts where user_id = $1', [a])).rows[0].c;
    expect(count).toBe(1);
    expect(await repo.boardPost(a, villageId, randomUUID(), '   ', 'yellow')).toMatchObject({ ok: false, code: 'bad_request' });
    expect(await repo.boardPost(a, villageId, randomUUID(), '가'.repeat(81), 'yellow')).toMatchObject({ ok: false, code: 'bad_request' });
    expect(await repo.boardPost(a, villageId, randomUUID(), '색', 'black')).toMatchObject({ ok: false, code: 'bad_request' });
  });

  it(`한 사람은 하루에 ${BOARD_DAILY_LIMIT}장까지`, async () => {
    const a = await newPlayer();
    for (let i = 0; i < BOARD_DAILY_LIMIT; i++) expect((await repo.boardPost(a, villageId, randomUUID(), `쪽지 ${i}`, 'sky')).ok).toBe(true);
    expect(await repo.boardPost(a, villageId, randomUUID(), '하나 더', 'sky')).toMatchObject({ ok: false, code: 'daily_limit' });
  });

  it(`마을마다 최근 ${BOARD_MAX_POSTS}장만 남긴다`, async () => {
    const v = (await pg.query<{ id: string }>(`insert into public.villages (name, owner_id) values ('쪽지 마을', $1) returning id`, [ownerId])).rows[0].id;
    const writers = await Promise.all(Array.from({ length: 9 }, () => newPlayer({}, v)));
    let last;
    for (let i = 0; i < 45; i++) last = await repo.boardPost(writers[i % 9], v, randomUUID(), `쪽지 ${i}`, 'lilac');
    expect(last?.ok && last.posts.length).toBe(BOARD_MAX_POSTS);
    if (last?.ok) expect(last.posts[0].text).toBe('쪽지 44');
    const count = (await pg.query<{ c: number }>('select count(*)::int as c from public.board_posts where village_id = $1', [v])).rows[0].c;
    expect(count).toBe(BOARD_MAX_POSTS);
  });

  it('떼기: 붙인 사람·마을 관리자만', async () => {
    const a = await newPlayer();
    const b = await newPlayer();
    const r = await repo.boardPost(a, villageId, randomUUID(), '뗄 쪽지', 'yellow');
    const r2 = await repo.boardPost(a, villageId, randomUUID(), '관리자가 뗄 쪽지', 'yellow');
    if (!r.ok || !r2.ok) throw new Error('post failed');
    const id = r.posts.find((p) => p.text === '뗄 쪽지')!.id;
    const id2 = r2.posts.find((p) => p.text === '관리자가 뗄 쪽지')!.id;
    expect(await repo.boardDelete(b, villageId, id)).toMatchObject({ ok: false, code: 'forbidden' });
    const del = await repo.boardDelete(a, villageId, id);
    expect(del.ok && del.posts.some((p) => p.id === id)).toBe(false);
    expect(await repo.boardDelete(a, villageId, id)).toMatchObject({ ok: false, code: 'not_found' });
    expect((await repo.boardDelete(ownerId, villageId, id2)).ok).toBe(true);
  });

  it('하트는 눌렀다 거둘 수 있다', async () => {
    const a = await newPlayer();
    const b = await newPlayer();
    const r = await repo.boardPost(a, villageId, randomUUID(), '하트 주세요', 'pink');
    if (!r.ok) throw new Error('post failed');
    const id = r.posts[0].id;
    const h1 = await repo.boardHeart(b, villageId, id);
    expect(h1.ok && h1.hearted).toBe(true);
    if (h1.ok) expect(h1.posts.find((p) => p.id === id)?.hearts).toEqual([b]);
    const h2 = await repo.boardHeart(b, villageId, id);
    expect(h2.ok && h2.hearted).toBe(false);
    if (h2.ok) expect(h2.posts.find((p) => p.id === id)?.hearts).toEqual([]);
  });

  it('다른 마을 사람은 읽지도 쓰지도 못한다', async () => {
    const v = (await pg.query<{ id: string }>(`insert into public.villages (name, owner_id) values ('남의 마을', $1) returning id`, [ownerId])).rows[0].id;
    const stranger = await newPlayer({}, v);
    expect(await repo.boardList(stranger, villageId)).toMatchObject({ ok: false, code: 'not_member' });
    expect(await repo.boardPost(stranger, villageId, randomUUID(), '안녕', 'yellow')).toMatchObject({ ok: false, code: 'not_member' });
  });

  it('브라우저 역할은 게시판 표를 읽을 수 없다', async () => {
    for (const role of ['anon', 'authenticated']) {
      await expect(
        pg.transaction(async (tx) => {
          await tx.exec(`set local role ${role}`);
          await tx.query('select * from public.board_posts');
        }),
      ).rejects.toThrow();
    }
  });
});
