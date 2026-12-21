/**
 * Stage 5-4 주민 연속 퀘스트 DB — 로컬 PGlite 에서 실제 마이그레이션 SQL 을 그대로 실행해 확인한다.
 * (실제 운영 Supabase 가 아니다. 운영 DB 의 RLS·권한 상태는 이 테스트로 확인되지 않는다)
 */
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { QUESTS, type QuestState, type Reward } from '@little-forest/shared';
import { openLocalDatabase } from './pgliteDb';
import { createLocalAuth, type LocalAuth } from '../dev/localAuth';
import { activityRepo, type GatherResult } from './activityRepo';
import { questRepo, type QuestRepo } from './questRepo';
import { shopRepo, type ShopRepo } from './shopRepo';
import { wishRepo, type WishRepo } from './wishRepo';

let pg: PGlite;
let auth: LocalAuth;
let quests: QuestRepo;
let shop: ShopRepo;
let acts: ReturnType<typeof activityRepo>;
let wishes: WishRepo;
let villageId = '';
let n = 0;

async function newPlayer(currency = 0, items: Record<string, number> = {}): Promise<string> {
  const u = (await auth.createUser(`quest${++n}@test.local`, 'password-1234', `모험가${n}`)).userId;
  await pg.query('insert into public.village_members (village_id, user_id) values ($1, $2)', [villageId, u]);
  await pg.query('insert into public.player_progress (user_id, currency) values ($1, $2)', [u, currency]);
  for (const [item, q] of Object.entries(items)) {
    await pg.query('insert into public.inventory_items (user_id, item_id, quantity) values ($1, $2, $3)', [u, item, q]);
  }
  return u;
}

const currency = async (u: string) => (await pg.query<{ c: number }>('select currency as c from public.player_progress where user_id = $1', [u])).rows[0].c;
const qty = async (u: string, item: string) =>
  (await pg.query<{ q: number }>('select quantity as q from public.inventory_items where user_id = $1 and item_id = $2', [u, item])).rows[0]?.q ?? 0;
const emptyBag = (u: string) => pg.query('delete from public.inventory_items where user_id = $1', [u]);
const owned = async (u: string, kind: string) =>
  (await pg.query<{ q: number }>('select quantity as q from public.owned_furniture where user_id = $1 and kind = $2', [u, kind])).rows[0]?.q ?? 0;
const rows = async (u: string) =>
  (await pg.query<{ quest_id: string; status: string; progress: Record<string, number>; claimed_at: Date | null }>(
    'select quest_id, status, progress, claimed_at from public.player_quests where user_id = $1 order by started_at',
    [u],
  )).rows;

let spotN = 0;
/** 채집 한 번 (서버가 정한 보상 그대로). 장소는 매번 다른 id 라 쿨타임에 걸리지 않는다 */
const gather = (u: string, item: string, eventId?: string, spot = `t-spot-${++spotN}`): Promise<GatherResult> =>
  acts.gather(u, villageId, spot, { items: [{ itemId: item as Reward["items"][number]["itemId"], quantity: 1 }], currency: 0 }, 60, eventId);

/** 낚시 한 번 (서버가 정한 물고기 그대로) */
const fish = (u: string, item = 'minnow', eventId?: string) =>
  acts.grantCatch(u, villageId, { items: [{ itemId: item as Reward['items'][number]['itemId'], quantity: 1 }], currency: 0 }, eventId);

/** 은색 동전을 하나 넣고 분수에 던진다 (업데이트 24-C: 1분 쿨타임은 앞 기록 시각을 당겨 지난 것으로 한다) */
async function wish(u: string, eventId?: string) {
  await pg.query(`update public.wish_events set created_at = created_at - interval '2 minutes' where user_id = $1`, [u]);
  await pg.query(
    `insert into public.inventory_items (user_id, item_id, quantity) values ($1, 'silver_coin', 1)
     on conflict (user_id, item_id) do update set quantity = public.inventory_items.quantity + 1`,
    [u],
  );
  return wishes.throwCoin(u, villageId, { kind: 'none' }, eventId);
}

/** 1번부터 차례로 끝내 놓는다 (보상까지) */
async function finishUpTo(u: string, last: number, first = 1) {
  for (const q of QUESTS.filter((x) => x.order >= first && x.order <= last)) {
    expect(await quests.start(u, villageId, q.giver)).toMatchObject({ ok: true, questId: q.id });
    for (const o of q.objectives) {
      for (let i = 0; i < o.target; i++) {
        if (o.event === 'gather') await gather(u, o.itemId!);
        else if (o.event === 'fish') await fish(u);
        else if (o.event === 'wish') await wish(u);
        else if (o.event === 'sell') {
          await pg.query(
            `insert into public.inventory_items (user_id, item_id, quantity) values ($1, 'branch', 1)
             on conflict (user_id, item_id) do update set quantity = public.inventory_items.quantity + 1`,
            [u],
          );
          await shop.sell(u, villageId, randomUUID(), 'branch', 1);
        } else {
          await pg.query('update public.player_progress set currency = currency + 25 where user_id = $1', [u]);
          await shop.buy(u, villageId, randomUUID(), 'rug', 1);
        }
      }
    }
    expect(await quests.claim(u, villageId, q.giver)).toMatchObject({ ok: true, questId: q.id });
  }
}

beforeAll(async () => {
  const local = await openLocalDatabase();
  pg = local.pg;
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  quests = questRepo(local.db);
  shop = shopRepo(local.db);
  acts = activityRepo(local.db);
  wishes = wishRepo(local.db);
  const owner = (await auth.createUser('quest-owner@test.local', 'password-1234', '촌장')).userId;
  villageId = (await pg.query<{ id: string }>(`insert into public.villages (name, owner_id) values ('퀘스트 마을', $1) returning id`, [owner])).rows[0].id;
});

describe('퀘스트 정의', () => {
  it('DB 의 순서·주는 주민·보상·목표가 shared 의 정의와 정확히 같다 (보리 → 나루 → 포근이 → 포근이 → 모모 → 여울 → 곰돌 → 모모 → 여울 → 곰돌)', async () => {
    const defs = (await pg.query('select quest_id, quest_order, giver, reward_currency from public.quest_defs order by quest_order')).rows;
    expect(defs).toEqual(QUESTS.map((q) => ({ quest_id: q.id, quest_order: q.order, giver: q.giver, reward_currency: q.rewardCurrency })));
    expect(defs.map((d: any) => d.giver)).toEqual(['bori', 'naru', 'pogeun', 'pogeun', 'momo', 'yeoul', 'gomdol', 'momo', 'yeoul', 'gomdol', 'mango', 'lulu', 'hodu', 'coco']);
    const objs = (await pg.query('select quest_id, objective_id, event_type, item_id, target from public.quest_objectives order by quest_id, objective_id')).rows;
    const expected = QUESTS.flatMap((q) => q.objectives.map((o) => ({ quest_id: q.id, objective_id: o.id, event_type: o.event, item_id: o.itemId, target: o.target })));
    expect(objs).toEqual(expected.sort((a, b) => a.quest_id.localeCompare(b.quest_id) || a.objective_id.localeCompare(b.objective_id)));
    expect(QUESTS.map((q) => q.rewardCurrency)).toEqual([20, 30, 40, 50, 40, 45, 50, 40, 60, 80, 45, 45, 60, 50]);
  });
});

describe('순서와 개인별 진행', () => {
  it('처음에는 아무것도 시작하지 않았고 다음은 1번. 첫 퀘스트는 보리에게서만', async () => {
    const a = await newPlayer();
    expect(await quests.getState(a)).toEqual({ current: null, completed: [], next: 'gather_wildflowers' });
    for (const v of ['naru', 'pogeun', 'momo', 'gomdol']) expect(await quests.start(a, villageId, v)).toEqual({ ok: false, code: 'wrong_npc' });
    const r = await quests.start(a, villageId, 'bori');
    expect(r).toMatchObject({ ok: true, questId: 'gather_wildflowers', state: { current: { questId: 'gather_wildflowers', status: 'active', progress: { wildflower: 0 } }, next: null } });
    // 진행 중에는 다른 퀘스트를 시작할 수 없다 (같은 사람에게 다시 받아도)
    expect(await quests.start(a, villageId, 'bori')).toEqual({ ok: false, code: 'quest_in_progress' });
    expect(await quests.start(a, villageId, 'naru')).toEqual({ ok: false, code: 'quest_in_progress' });
  });

  it('A 가 진행해도 B 는 그대로 1번부터. C 는 시작하지 않은 상태', async () => {
    const a = await newPlayer();
    const b = await newPlayer();
    const c = await newPlayer();
    await finishUpTo(a, 1);
    await quests.start(a, villageId, 'naru');
    expect(await quests.start(b, villageId, 'bori')).toMatchObject({ ok: true, questId: 'gather_wildflowers' });
    await gather(b, 'wildflower');
    expect((await quests.getState(a)).current).toMatchObject({ questId: 'gather_forest_materials', progress: { mushroom: 0, branch: 0 } });
    expect((await quests.getState(b)).current).toMatchObject({ questId: 'gather_wildflowers', progress: { wildflower: 1 } });
    expect(await quests.getState(c)).toEqual({ current: null, completed: [], next: 'gather_wildflowers' });
    expect(await rows(c)).toEqual([]);
  });

  it('보상을 받기 전에는 다음 퀘스트를 시작할 수 없고, 받은 뒤에 다음 주민이 연다', async () => {
    const a = await newPlayer();
    await quests.start(a, villageId, 'bori');
    for (let i = 0; i < 5; i++) await gather(a, 'wildflower');
    expect((await quests.getState(a)).current).toMatchObject({ status: 'ready_to_claim', progress: { wildflower: 5 } });
    expect(await quests.start(a, villageId, 'naru')).toEqual({ ok: false, code: 'quest_in_progress' });
    expect(await quests.claim(a, villageId, 'bori')).toMatchObject({ ok: true, reward: 20 });
    expect(await quests.getState(a)).toEqual({ current: null, completed: ['gather_wildflowers'], next: 'gather_forest_materials' });
    expect(await quests.start(a, villageId, 'bori')).toEqual({ ok: false, code: 'wrong_npc' });
    expect(await quests.start(a, villageId, 'naru')).toMatchObject({ ok: true, questId: 'gather_forest_materials' });
  });

  it('네 퀘스트를 끝내면 완료 이력 4개, 다음은 모모의 5번 (업데이트 2). 열네 개(업데이트 6-3B 포함)를 모두 끝내면 다음은 없다', async () => {
    const a = await newPlayer();
    await finishUpTo(a, 4);
    expect(await quests.getState(a)).toEqual({
      current: null,
      completed: ['gather_wildflowers', 'gather_forest_materials', 'sell_gathered_items', 'purchase_home_furniture'],
      next: 'momo_flower_bouquet',
    });
    expect((await rows(a)).map((r) => [r.quest_id, r.status, r.claimed_at !== null])).toEqual([
      ['gather_wildflowers', 'completed', true],
      ['gather_forest_materials', 'completed', true],
      ['sell_gathered_items', 'completed', true],
      ['purchase_home_furniture', 'completed', true],
    ]);
    expect(await quests.start(a, villageId, 'pogeun')).toEqual({ ok: false, code: 'wrong_npc' });
    const before = await currency(a);
    await finishUpTo(a, 14, 5);
    expect(await currency(a)).toBe(before + 40 + 45 + 50 + 40 + 60 + 80 + 45 + 45 + 60 + 50);
    expect(await quests.getState(a)).toEqual({ current: null, completed: QUESTS.map((q) => q.id), next: null });
    expect(await quests.start(a, villageId, 'gomdol')).toEqual({ ok: false, code: 'all_done' });
    expect(await quests.start(a, villageId, 'coco')).toEqual({ ok: false, code: 'all_done' });
  });
});

describe('업데이트 6-3B: 새 주민 퀘스트 (11~14)', () => {
  it('10번까지 끝내면 다음은 망고의 11번. 망고에게서만 시작할 수 있다', async () => {
    const a = await newPlayer();
    await finishUpTo(a, 10);
    expect((await quests.getState(a)).next).toBe('mango_fruit_basket');
    for (const v of ['gomdol', 'lulu', 'hodu', 'coco']) expect(await quests.start(a, villageId, v)).toEqual({ ok: false, code: 'wrong_npc' });
    expect(await quests.start(a, villageId, 'mango')).toMatchObject({ ok: true, questId: 'mango_fruit_basket', state: { current: { progress: { apple: 0, raspberry: 0 } } } });
  });

  it('11번 과일·12번 꽃·13번 철 광석: 채집으로 세고, 다른 아이템은 세지 않는다', async () => {
    const a = await newPlayer();
    await finishUpTo(a, 10);
    await emptyBag(a); // 이 테스트는 채집으로 세는 것만 본다 (앞 퀘스트에서 모은 재료는 가방 수로 시작하므로 비운다)
    await quests.start(a, villageId, 'mango');
    await gather(a, 'branch');
    for (let i = 0; i < 4; i++) await gather(a, 'apple');
    expect((await quests.getState(a)).current).toMatchObject({ status: 'active', progress: { apple: 3, raspberry: 0 } });
    for (let i = 0; i < 3; i++) await gather(a, 'raspberry');
    expect(await quests.claim(a, villageId, 'mango')).toMatchObject({ ok: true, reward: 45 });
    expect((await quests.getState(a)).next).toBe('lulu_delivery_flowers');

    await emptyBag(a);
    await quests.start(a, villageId, 'lulu');
    await gather(a, 'tulip');
    for (let i = 0; i < 3; i++) await gather(a, 'cosmos');
    for (let i = 0; i < 2; i++) await gather(a, 'wildflower');
    expect((await quests.getState(a)).current).toMatchObject({ status: 'active', progress: { cosmos: 3, wildflower: 2 } });
    await gather(a, 'wildflower');
    expect(await quests.claim(a, villageId, 'lulu')).toMatchObject({ ok: true, reward: 45 });

    await emptyBag(a);
    await quests.start(a, villageId, 'hodu');
    await gather(a, 'copper_ore');
    for (let i = 0; i < 2; i++) await gather(a, 'iron_ore');
    expect((await quests.getState(a)).current).toMatchObject({ status: 'active', progress: { iron: 2 } });
    expect(await gather(a, 'iron_ore')).toMatchObject({ quest: { current: { questId: 'hodu_brave_miner', status: 'ready_to_claim' } } });
    expect(await quests.claim(a, villageId, 'hodu')).toMatchObject({ ok: true, reward: 60 });
    expect((await quests.getState(a)).next).toBe('coco_old_wish');
  });

  it('14번 코코: 동전 두 번이면 완료, 같은 사건은 한 번만. 보상 뒤에는 모두 끝', async () => {
    const a = await newPlayer();
    await finishUpTo(a, 13);
    expect(await quests.start(a, villageId, 'coco')).toMatchObject({ ok: true, questId: 'coco_old_wish' });
    const ev = randomUUID();
    expect(await wish(a, ev)).toMatchObject({ quest: { current: { progress: { wish: 1 } } } });
    expect(await wishes.throwCoin(a, villageId, { kind: 'none' }, ev)).not.toHaveProperty('quest');
    expect(await wish(a)).toMatchObject({ quest: { current: { status: 'ready_to_claim', progress: { wish: 2 } } } });
    expect(await quests.claim(a, villageId, 'coco')).toMatchObject({ ok: true, reward: 50 });
    expect(await quests.getState(a)).toEqual({ current: null, completed: QUESTS.map((q) => q.id), next: null });
  });
});

describe('업데이트 2: 낚시·소원·광석 연동', () => {
  it('6번 낚시: 수락 뒤 성공한 낚시만 물고기 종류와 상관없이 세고, 같은 사건 id 는 한 번만. 3마리면 완료', async () => {
    const a = await newPlayer();
    await finishUpTo(a, 5);
    await fish(a); // 수락 전 낚시는 세지 않는다
    expect(await quests.start(a, villageId, 'yeoul')).toMatchObject({ ok: true, questId: 'yeoul_pond_catch', state: { current: { progress: { fish: 0 } } } });
    const ev = randomUUID();
    const r = await fish(a, 'koi', ev);
    expect(r).toMatchObject({ ok: true, quest: { current: { questId: 'yeoul_pond_catch', progress: { fish: 1 } } } });
    expect(await fish(a, 'koi', ev)).not.toHaveProperty('quest');
    expect((await quests.getState(a)).current?.progress).toEqual({ fish: 1 });
    await fish(a, 'crucian');
    await fish(a, 'minnow');
    expect((await quests.getState(a)).current).toMatchObject({ status: 'ready_to_claim', progress: { fish: 3 } });
    // 채집은 낚시로 세지 않는다
    expect(await gather(a, 'minnow')).not.toHaveProperty('quest');
  });

  it('낚시가 실패하면(마을 구성원 아님) 진행도도 오르지 않는다', async () => {
    const a = await newPlayer();
    await finishUpTo(a, 5);
    await quests.start(a, villageId, 'yeoul');
    await pg.query('delete from public.village_members where user_id = $1', [a]);
    expect(await fish(a)).toEqual({ ok: false, code: 'not_member' });
    await pg.query('insert into public.village_members (village_id, user_id) values ($1, $2)', [villageId, a]);
    expect((await quests.getState(a)).current?.progress).toEqual({ fish: 0 });
    expect(await fish(a, 'minnow', null as never)).toEqual({ ok: false, code: 'bad_request' });
  });

  it('8번 소원: 동전이 실제로 줄어든 던지기만 센다. 동전이 없으면·같은 사건을 다시 보내면 세지 않는다', async () => {
    const a = await newPlayer();
    await finishUpTo(a, 7);
    expect(await quests.start(a, villageId, 'momo')).toMatchObject({ ok: true, questId: 'momo_fountain_wish' });
    expect(await wishes.throwCoin(a, villageId, { kind: 'none' })).toEqual({ ok: false, code: 'no_coin' });
    const ev = randomUUID();
    expect(await wish(a, ev)).toMatchObject({ ok: true, quest: { current: { progress: { wish: 1 } } } });
    const again = await wishes.throwCoin(a, villageId, { kind: 'none' }, ev);
    expect(again).toMatchObject({ ok: true, duplicate: true });
    expect(again).not.toHaveProperty('quest');
    expect(await qty(a, 'silver_coin')).toBe(0);
    await wish(a);
    expect(await wish(a)).toMatchObject({ quest: { current: { status: 'ready_to_claim', progress: { wish: 3 } } } });
    expect(await quests.claim(a, villageId, 'momo')).toMatchObject({ ok: true, reward: 40 });
    expect(await quests.claim(a, villageId, 'momo')).toMatchObject({ ok: false });
  });

  it('9·10번 광석: 광산에서 캔 광석이 채집으로 세지고, 구리·철을 따로 센다', async () => {
    const a = await newPlayer();
    await finishUpTo(a, 8);
    await quests.start(a, villageId, 'yeoul');
    for (let i = 0; i < 7; i++) await gather(a, 'copper_ore');
    await gather(a, 'stone');
    expect((await quests.getState(a)).current).toMatchObject({ status: 'active', progress: { copper: 5, iron: 0 } });
    for (let i = 0; i < 3; i++) await gather(a, 'iron_ore');
    expect(await quests.claim(a, villageId, 'yeoul')).toMatchObject({ ok: true, reward: 60 });
    await quests.start(a, villageId, 'gomdol');
    expect(await gather(a, 'gold_ore')).toMatchObject({ quest: { current: { questId: 'gomdol_golden_gift', status: 'ready_to_claim' } } });
  });
});

describe('채집 연동', () => {
  it('수락할 때 가방에 있던 들꽃부터 센다: 2송이면 2 에서 시작하고, 그 뒤 채집으로 오른다. 들꽃은 가방에서 빠지지 않는다', async () => {
    const a = await newPlayer(0, { wildflower: 2, mushroom: 4 });
    await quests.start(a, villageId, 'bori');
    expect((await quests.getState(a)).current).toMatchObject({ status: 'active', progress: { wildflower: 2 } });
    const r = await gather(a, 'wildflower');
    expect(r).toMatchObject({ ok: true, quest: { current: { progress: { wildflower: 3 } } } });
    const other = await gather(a, 'mushroom');
    expect(other.ok && other.quest).toBeUndefined();
    expect((await quests.getState(a)).current?.progress).toEqual({ wildflower: 3 });
    expect(await qty(a, 'wildflower')).toBe(3);
  });

  it('가방에 목표 이상 있으면 수락하자마자 보고 대기 (목표 수에서 멈춤). 보상을 받아도 들꽃은 그대로', async () => {
    const a = await newPlayer(0, { wildflower: 7 });
    const r = await quests.start(a, villageId, 'bori');
    expect(r).toMatchObject({ ok: true, state: { current: { status: 'ready_to_claim', progress: { wildflower: 5 } } } });
    expect((await quests.getState(a)).current?.completedAt).toEqual(expect.any(Number));
    expect(await quests.claim(a, villageId, 'bori')).toMatchObject({ ok: true });
    expect(await qty(a, 'wildflower')).toBe(7);
  });

  it('여러 목표는 각각 가방에서 센다 (2번: 버섯 3 다 채움, 나뭇가지 1). 판매 같은 다른 사건은 0 에서 시작', async () => {
    const a = await newPlayer();
    await finishUpTo(a, 1);
    await pg.query(`insert into public.inventory_items (user_id, item_id, quantity) values ($1, 'mushroom', 5), ($1, 'branch', 1)`, [a]);
    await quests.start(a, villageId, 'naru');
    expect((await quests.getState(a)).current).toMatchObject({ status: 'active', progress: { mushroom: 3, branch: 1 } });
    const b = await newPlayer(0, { wildflower: 9, branch: 9 });
    await finishUpTo(b, 2);
    await quests.start(b, villageId, 'pogeun');
    expect((await quests.getState(b)).current).toMatchObject({ status: 'active', progress: { sold: 0 } });
  });

  it('5개 모으면 완료 대기, 더 모아도 5 에서 멈춘다. 채집 실패(쿨타임)는 세지 않는다', async () => {
    const a = await newPlayer();
    await quests.start(a, villageId, 'bori');
    await gather(a, 'wildflower', undefined, 'same-spot');
    const fail = await gather(a, 'wildflower', undefined, 'same-spot');
    expect(fail).toMatchObject({ ok: false, code: 'cooldown' });
    expect((await quests.getState(a)).current?.progress).toEqual({ wildflower: 1 });
    for (let i = 0; i < 5; i++) await gather(a, 'wildflower');
    const s = await quests.getState(a);
    expect(s.current).toMatchObject({ status: 'ready_to_claim', progress: { wildflower: 5 } });
    expect(s.current?.completedAt).toEqual(expect.any(Number));
  });

  it('다른 사람의 채집은 내 진행도에 들어가지 않는다', async () => {
    const a = await newPlayer();
    const b = await newPlayer();
    await quests.start(a, villageId, 'bori');
    for (let i = 0; i < 3; i++) await gather(b, 'wildflower');
    expect((await quests.getState(a)).current?.progress).toEqual({ wildflower: 0 });
  });

  it('같은 사건 id 로 다시 와도 진행도는 한 번만 오른다', async () => {
    const a = await newPlayer();
    await quests.start(a, villageId, 'bori');
    const ev = randomUUID();
    expect(await gather(a, 'wildflower', ev)).toMatchObject({ ok: true, quest: { current: { progress: { wildflower: 1 } } } });
    const again = await gather(a, 'wildflower', ev);
    expect(again.ok && again.quest).toBeUndefined();
    expect((await quests.getState(a)).current?.progress).toEqual({ wildflower: 1 });
  });

  it('나무 베기(업데이트 4)로 나뭇가지 10개를 한 번에 받으면 한 번에 세고, 목표(3)에서 멈춘다', async () => {
    const a = await newPlayer();
    await finishUpTo(a, 1);
    await quests.start(a, villageId, 'naru');
    const r = await acts.gather(a, villageId, `t-spot-${++spotN}`, { items: [{ itemId: 'branch', quantity: 10 }], currency: 0 }, 60);
    expect(r.ok).toBe(true);
    expect(await qty(a, 'branch')).toBe(10);
    expect((await quests.getState(a)).current).toMatchObject({ status: 'active', progress: { mushroom: 0, branch: 3 } });
  });

  it('2번 퀘스트는 버섯·나뭇가지를 따로 세고, 둘 다 채워야 완료', async () => {
    const a = await newPlayer();
    await finishUpTo(a, 1);
    await quests.start(a, villageId, 'naru');
    for (let i = 0; i < 4; i++) await gather(a, 'mushroom');
    let s = await quests.getState(a);
    expect(s.current).toMatchObject({ status: 'active', progress: { mushroom: 3, branch: 0 } });
    await gather(a, 'wildflower');
    for (let i = 0; i < 2; i++) await gather(a, 'branch');
    expect((await quests.getState(a)).current).toMatchObject({ status: 'active', progress: { mushroom: 3, branch: 2 } });
    expect(await quests.claim(a, villageId, 'naru')).toEqual({ ok: false, code: 'not_ready' });
    await gather(a, 'branch');
    s = await quests.getState(a);
    expect(s.current).toMatchObject({ status: 'ready_to_claim', progress: { mushroom: 3, branch: 3 } });
    const before = await currency(a);
    expect(await quests.claim(a, villageId, 'naru')).toMatchObject({ ok: true, reward: 30 });
    expect(await currency(a)).toBe(before + 30);
    expect((await quests.getState(a)).next).toBe('sell_gathered_items');
  });
});

describe('판매 연동', () => {
  it('3번: 실제로 판 수량만큼 오르고, 실패·다시 보낸 거래는 세지 않는다. 3개면 완료', async () => {
    const a = await newPlayer(0, { wildflower: 1, mushroom: 1, branch: 5 });
    await finishUpTo(a, 2);
    await quests.start(a, villageId, 'pogeun');
    expect(await shop.sell(a, villageId, randomUUID(), 'mushroom', 50)).toEqual({ ok: false, code: 'not_enough_items' });
    expect(await shop.sell(a, villageId, randomUUID(), 'koi', 1)).toEqual({ ok: false, code: 'not_for_sale' });
    expect((await quests.getState(a)).current?.progress).toEqual({ sold: 0 });
    const id = randomUUID();
    expect(await shop.sell(a, villageId, id, 'branch', 2)).toMatchObject({ ok: true, quest: { current: { progress: { sold: 2 } } } });
    const dup = await shop.sell(a, villageId, id, 'branch', 2);
    expect(dup).toMatchObject({ ok: true, trade: { duplicate: true } });
    expect(dup.ok && dup.quest).toBeUndefined();
    expect((await quests.getState(a)).current?.progress).toEqual({ sold: 2 });
    // 구매는 판매 목표에 들어가지 않는다
    await pg.query('update public.player_progress set currency = currency + 100 where user_id = $1', [a]);
    const bought = await shop.buy(a, villageId, randomUUID(), 'rug', 1);
    expect(bought.ok && bought.quest).toBeUndefined();
    expect(await shop.sell(a, villageId, randomUUID(), 'wildflower', 1)).toMatchObject({ ok: true, quest: { current: { status: 'ready_to_claim', progress: { sold: 3 } } } });
    expect(await quests.claim(a, villageId, 'pogeun')).toMatchObject({ ok: true, reward: 40 });
  });

  it('수락 전 판매는 세지 않는다', async () => {
    const a = await newPlayer(0, { branch: 5 });
    await finishUpTo(a, 2);
    await shop.sell(a, villageId, randomUUID(), 'branch', 3);
    await quests.start(a, villageId, 'pogeun');
    expect((await quests.getState(a)).current?.progress).toEqual({ sold: 0 });
  });
});

describe('구매 연동', () => {
  it('4번: 구매 실패는 세지 않고, 보관함에 들어간 구매만. 여러 개를 사도 목표는 1 에서 완료', async () => {
    const a = await newPlayer();
    await finishUpTo(a, 3);
    await quests.start(a, villageId, 'pogeun');
    await pg.query('update public.player_progress set currency = 10 where user_id = $1', [a]);
    expect(await shop.buy(a, villageId, randomUUID(), 'bed', 1)).toEqual({ ok: false, code: 'not_enough_currency' });
    expect(await shop.buy(a, villageId, randomUUID(), 'fountain', 1)).toEqual({ ok: false, code: 'not_for_sale' });
    expect((await quests.getState(a)).current).toMatchObject({ status: 'active', progress: { furniture: 0 } });
    await pg.query('update public.player_progress set currency = 200 where user_id = $1', [a]);
    const r = await shop.buy(a, villageId, randomUUID(), 'chair', 3);
    expect(r).toMatchObject({ ok: true, storage: [{ kind: 'chair', quantity: 3 }], quest: { current: { status: 'ready_to_claim', progress: { furniture: 1 } } } });
    expect(await owned(a, 'chair')).toBe(3);
    expect(await quests.claim(a, villageId, 'pogeun')).toMatchObject({ ok: true, reward: 50 });
    expect(await currency(a)).toBe(200 - 135 + 50);
  });

  it('보관함이 가득 차 구매가 실패하면 진행도도 오르지 않는다', async () => {
    const a = await newPlayer();
    await finishUpTo(a, 3);
    await quests.start(a, villageId, 'pogeun');
    await pg.query('update public.player_progress set currency = 500 where user_id = $1', [a]);
    await pg.query(`insert into public.owned_furniture (user_id, kind, quantity) values ($1, 'plant', 999)
                    on conflict (user_id, kind) do update set quantity = 999`, [a]);
    expect(await shop.buy(a, villageId, randomUUID(), 'plant', 1)).toEqual({ ok: false, code: 'storage_full' });
    expect((await quests.getState(a)).current?.progress).toEqual({ furniture: 0 });
  });
});

describe('보상', () => {
  it('정해진 도토리를 정확히 한 번만 준다. 다시 요청해도·동시에 요청해도 한 번', async () => {
    const a = await newPlayer(5);
    await quests.start(a, villageId, 'bori');
    for (let i = 0; i < 5; i++) await gather(a, 'wildflower');
    const many = await Promise.all([1, 2, 3].map(() => quests.claim(a, villageId, 'bori')));
    expect(many.filter((r) => r.ok)).toHaveLength(1);
    expect(many.filter((r) => !r.ok)).toEqual([
      { ok: false, code: 'nothing_to_claim' },
      { ok: false, code: 'nothing_to_claim' },
    ]);
    const ok = many.find((r) => r.ok)!;
    expect(await currency(a)).toBe(25);
    if (ok.ok) expect(ok.progress.currency).toBe(25);
    expect(await quests.claim(a, villageId, 'bori')).toEqual({ ok: false, code: 'nothing_to_claim' });
    expect(await currency(a)).toBe(25);
  });

  it('목표를 다 못 채웠거나 다른 주민에게 보고하면 주지 않는다', async () => {
    const a = await newPlayer(0);
    expect(await quests.claim(a, villageId, 'bori')).toEqual({ ok: false, code: 'nothing_to_claim' });
    await quests.start(a, villageId, 'bori');
    await gather(a, 'wildflower');
    expect(await quests.claim(a, villageId, 'bori')).toEqual({ ok: false, code: 'not_ready' });
    for (let i = 0; i < 4; i++) await gather(a, 'wildflower');
    expect(await quests.claim(a, villageId, 'naru')).toEqual({ ok: false, code: 'wrong_npc' });
    expect(await currency(a)).toBe(0);
  });

  it('도토리 지급이 실패하면 완료 표시도 바뀌지 않는다 (함께 취소)', async () => {
    const a = await newPlayer(100_000_000 - 5);
    await quests.start(a, villageId, 'bori');
    for (let i = 0; i < 5; i++) await gather(a, 'wildflower');
    expect(await quests.claim(a, villageId, 'bori')).toEqual({ ok: false, code: 'currency_full' });
    expect(await currency(a)).toBe(100_000_000 - 5);
    expect((await quests.getState(a)).current).toMatchObject({ status: 'ready_to_claim' });
    expect((await rows(a))[0].claimed_at).toBeNull();
  });

  it('동시에 수락해도 하나만 시작된다', async () => {
    const a = await newPlayer();
    const many = await Promise.all([1, 2, 3].map(() => quests.start(a, villageId, 'bori')));
    expect(many.filter((r) => r.ok)).toHaveLength(1);
    expect(await rows(a)).toHaveLength(1);
  });
});

describe('원자성 (같은 트랜잭션)', () => {
  it('퀘스트 기록이 실패하면 판매·구매·채집까지 모두 취소된다', async () => {
    const a = await newPlayer(300, { branch: 3 });
    await finishUpTo(a, 2);
    await pg.query('update public.inventory_items set quantity = 3 where user_id = $1 and item_id = $2', [a, 'branch']);
    await quests.start(a, villageId, 'pogeun');
    const before = { cur: await currency(a), branch: await qty(a, 'branch') };
    // 퀘스트 사건 저장이 실패하도록 잠깐 막는다
    await pg.exec(`
      create function public.test_block_quest_event() returns trigger language plpgsql as $$ begin raise exception 'blocked for test'; end; $$;
      create trigger test_block_quest_event before insert on public.quest_events for each row execute function public.test_block_quest_event();
    `);
    try {
      const req = randomUUID();
      await expect(shop.sell(a, villageId, req, 'branch', 2)).rejects.toThrow(/blocked for test/);
      expect(await qty(a, 'branch')).toBe(before.branch);
      expect(await currency(a)).toBe(before.cur);
      expect((await pg.query('select count(*)::int as c from public.shop_trades where user_id = $1 and request_id = $2', [a, req])).rows[0]).toEqual({ c: 0 });
      await expect(gather(a, 'branch')).resolves.toMatchObject({ ok: true }); // 3번 퀘스트는 채집을 세지 않으므로 기록하지 않는다 → 성공
    } finally {
      await pg.exec(`drop trigger test_block_quest_event on public.quest_events; drop function public.test_block_quest_event();`);
    }
    expect((await quests.getState(a)).current?.progress).toEqual({ sold: 0 });
  });

  it('채집도: 퀘스트 기록이 실패하면 아이템이 들어가지 않고 쿨타임도 남지 않는다', async () => {
    const a = await newPlayer();
    await quests.start(a, villageId, 'bori');
    await pg.exec(`
      create function public.test_block_quest_event() returns trigger language plpgsql as $$ begin raise exception 'blocked for test'; end; $$;
      create trigger test_block_quest_event before insert on public.quest_events for each row execute function public.test_block_quest_event();
    `);
    try {
      await expect(gather(a, 'wildflower', undefined, 'atomic-spot')).rejects.toThrow(/blocked for test/);
    } finally {
      await pg.exec(`drop trigger test_block_quest_event on public.quest_events; drop function public.test_block_quest_event();`);
    }
    expect(await qty(a, 'wildflower')).toBe(0);
    // 쿨타임이 남지 않았으므로 같은 장소에서 바로 다시 딸 수 있다
    expect(await gather(a, 'wildflower', undefined, 'atomic-spot')).toMatchObject({ ok: true, quest: { current: { progress: { wildflower: 1 } } } });
  });
});

describe('보안 (RLS·권한)', () => {
  /** 브라우저처럼 anon / authenticated 역할로 SQL 실행 */
  async function asBrowser(role: 'anon' | 'authenticated', userId: string | null, sql: string) {
    return pg.transaction(async (tx) => {
      await tx.exec(`set local role ${role}`);
      if (userId) await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: userId, role })]);
      return (await tx.query(sql)).rows;
    });
  }

  it('브라우저 역할은 퀘스트 함수를 부를 수 없고, 다른 사람(또는 내) 진행도를 읽거나 쓸 수 없다', async () => {
    const a = await newPlayer();
    const b = await newPlayer();
    await quests.start(a, villageId, 'bori');
    for (const role of ['anon', 'authenticated'] as const) {
      const who = role === 'authenticated' ? b : null;
      for (const sql of [
        `select public.lf_quest_get_state('${a}')`,
        `select public.lf_quest_start('${b}', '${villageId}', 'bori')`,
        `select public.lf_quest_claim('${a}', '${villageId}', 'bori')`,
        `select public.lf_quest_record('${a}', gen_random_uuid(), 'gather', '[{"itemId":"wildflower","quantity":5}]')`,
        `select public.lf_gather_tracked('${a}', '${villageId}', 'x', '{"items":[{"itemId":"wildflower","quantity":5}]}', 60, gen_random_uuid())`,
        `select public.lf_shop_sell_tracked('${a}', '${villageId}', gen_random_uuid(), 'branch', 1)`,
        `select public.lf_grant_catch_tracked('${a}', '${villageId}', '{"items":[{"itemId":"koi","quantity":1}]}', gen_random_uuid())`,
        `select public.lf_throw_coin_tracked('${a}', '${villageId}', gen_random_uuid(), 'acorn', 8)`,
        `select * from public.player_quests`,
        `select * from public.quest_events`,
        `select * from public.quest_defs`,
        `update public.quest_defs set reward_currency = 999`,
        `insert into public.player_quests (user_id, quest_id, status) values ('${b}', 'purchase_home_furniture', 'ready_to_claim')`,
      ]) {
        await expect(asBrowser(role, who, sql), `${role}: ${sql}`).rejects.toThrow(/permission denied/);
      }
    }
    expect((await quests.getState(a)).current?.progress).toEqual({ wildflower: 0 });
    expect(await rows(b)).toEqual([]);
  });

  it('게임 서버(service_role)는 여섯 함수만 부를 수 있다 (도우미·진행 기록은 불가)', async () => {
    const r = (
      await pg.query<{ name: string; ok: boolean; definer: boolean }>(
        `select p.proname as name, has_function_privilege('service_role', p.oid, 'execute') as ok, p.prosecdef as definer
           from pg_proc p join pg_namespace s on s.oid = p.pronamespace
          where s.nspname = 'public' and (p.proname like 'lf_quest%' or p.proname like '%_tracked') order by 1`,
      )
    ).rows;
    expect(r).toEqual([
      { name: 'lf_gather_tracked', ok: true, definer: true },
      { name: 'lf_grant_catch_tracked', ok: true, definer: true },
      { name: 'lf_quest_bag_start', ok: false, definer: false },
      { name: 'lf_quest_claim', ok: true, definer: true },
      { name: 'lf_quest_get_state', ok: true, definer: true },
      { name: 'lf_quest_lock', ok: false, definer: false },
      { name: 'lf_quest_record', ok: false, definer: false },
      { name: 'lf_quest_start', ok: true, definer: true },
      { name: 'lf_quest_state_json', ok: false, definer: false },
      { name: 'lf_shop_buy_tracked', ok: true, definer: true },
      { name: 'lf_shop_sell_tracked', ok: true, definer: true },
      { name: 'lf_throw_coin2_tracked', ok: true, definer: true },
      { name: 'lf_throw_coin_tracked', ok: true, definer: true },
    ]);
    const cfg = (await pg.query<{ c: string[] | null }>(`select proconfig as c from pg_proc where proname like 'lf_quest%' or proname like '%_tracked'`)).rows;
    for (const c of cfg) expect(c.c).toContain('search_path=""');
  });

  it('네 표 모두 RLS 가 켜져 있고, 진행 중 퀘스트는 사용자당 하나만 (DB 제약)', async () => {
    const rls = (await pg.query<{ relname: string; relrowsecurity: boolean }>(
      `select relname, relrowsecurity from pg_class where relname in ('quest_defs', 'quest_objectives', 'player_quests', 'quest_events') order by 1`,
    )).rows;
    expect(rls.every((r) => r.relrowsecurity)).toBe(true);
    expect(rls).toHaveLength(4);
    const a = await newPlayer();
    await quests.start(a, villageId, 'bori');
    await expect(
      pg.query(`insert into public.player_quests (user_id, quest_id, status) values ($1, 'gather_forest_materials', 'active')`, [a]),
    ).rejects.toThrow(/player_quests_one_open/);
    // 완료 표시와 보상 시각은 함께여야 한다
    await expect(
      pg.query(`update public.player_quests set status = 'completed' where user_id = $1`, [a]),
    ).rejects.toThrow(/player_quests_claimed_iff_completed/);
  });

  it('상태 JSON 모양 (클라가 받는 형식)', async () => {
    const a = await newPlayer();
    await quests.start(a, villageId, 'bori');
    const s: QuestState = await quests.getState(a);
    expect(s).toEqual({
      current: { questId: 'gather_wildflowers', status: 'active', progress: { wildflower: 0 }, startedAt: expect.any(Number), completedAt: null, claimedAt: null },
      completed: [],
      next: null,
    });
  });
});
