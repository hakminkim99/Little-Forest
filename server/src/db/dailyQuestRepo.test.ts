/**
 * 업데이트 8-2 오늘의 부탁 DB — 로컬 PGlite 에서 실제 마이그레이션 SQL 을 그대로 실행해 확인한다.
 * (실제 운영 Supabase 가 아니다. 운영 DB 의 RLS·권한 상태는 이 테스트로 확인되지 않는다)
 */
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { DAILY_TEMPLATES, dailyKey, previousDayKey, type DailyTemplateId, type Reward } from '@little-forest/shared';
import { openLocalDatabase } from './pgliteDb';
import { createLocalAuth, type LocalAuth } from '../dev/localAuth';
import { activityRepo } from './activityRepo';
import { dailyQuestRepo, type DailyQuestRepo } from './dailyQuestRepo';
import { monsterRepo, type MonsterRepo } from './monsterRepo';
import { questRepo, type QuestRepo } from './questRepo';
import { shopRepo, type ShopRepo } from './shopRepo';
import { wishRepo, type WishRepo } from './wishRepo';

let pg: PGlite;
let auth: LocalAuth;
let daily: DailyQuestRepo;
let quests: QuestRepo;
let shop: ShopRepo;
let monsters: MonsterRepo;
let wishes: WishRepo;
let acts: ReturnType<typeof activityRepo>;
let villageId = '';
let n = 0;

async function newPlayer(currency = 0, items: Record<string, number> = {}): Promise<string> {
  const u = (await auth.createUser(`daily${++n}@test.local`, 'password-1234', `부탁${n}`)).userId;
  await pg.query('insert into public.village_members (village_id, user_id) values ($1, $2)', [villageId, u]);
  await pg.query('insert into public.player_progress (user_id, currency) values ($1, $2)', [u, currency]);
  for (const [item, q] of Object.entries(items)) {
    await pg.query('insert into public.inventory_items (user_id, item_id, quantity) values ($1, $2, $3)', [u, item, q]);
  }
  return u;
}

const today = () => dailyKey(Date.now());
const currency = async (u: string) => (await pg.query<{ c: number }>('select currency as c from public.player_progress where user_id = $1', [u])).rows[0].c;
const qty = async (u: string, item: string) =>
  (await pg.query<{ q: number }>('select quantity as q from public.inventory_items where user_id = $1 and item_id = $2', [u, item])).rows[0]?.q ?? 0;
const row = async (u: string, villager: string) => (await daily.getRows(u, today())).find((r) => r.villagerId === villager);
const start = (u: string, villager: string, template: DailyTemplateId) => daily.start(u, villageId, today(), villager, template);

let spotN = 0;
const gather = (u: string, item: string, eventId?: string) =>
  acts.gather(u, villageId, `d-spot-${++spotN}`, { items: [{ itemId: item as Reward['items'][number]['itemId'], quantity: 1 }], currency: 0 }, 60, eventId);
const fish = (u: string) => acts.grantCatch(u, villageId, { items: [{ itemId: 'crucian', quantity: 1 }], currency: 0 });
async function wish(u: string) {
  await pg.query(
    `insert into public.inventory_items (user_id, item_id, quantity) values ($1, 'silver_coin', 1)
     on conflict (user_id, item_id) do update set quantity = public.inventory_items.quantity + 1`,
    [u],
  );
  return wishes.throwCoin(u, villageId, { kind: 'none' });
}
const hunt = (u: string, kind: 'jelly' | 'pebblem' | 'thornbean', eventId?: string) =>
  monsters.grantReward(u, villageId, kind, { items: [{ itemId: 'silver_coin', quantity: 1 }], currency: 0 }, eventId);

beforeAll(async () => {
  const local = await openLocalDatabase();
  pg = local.pg;
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  daily = dailyQuestRepo(local.db);
  quests = questRepo(local.db);
  shop = shopRepo(local.db);
  monsters = monsterRepo(local.db);
  wishes = wishRepo(local.db);
  acts = activityRepo(local.db);
  const owner = (await auth.createUser('daily-owner@test.local', 'password-1234', '촌장')).userId;
  villageId = (await pg.query<{ id: string }>(`insert into public.villages (name, owner_id) values ('부탁 마을', $1) returning id`, [owner])).rows[0].id;
});

describe('템플릿 정의', () => {
  it('DB 의 보상·목표가 shared 의 정의와 정확히 같다', async () => {
    const defs = (await pg.query('select template_id, reward_currency, reward_coins from public.daily_quest_templates order by template_id')).rows;
    expect(defs).toEqual(
      DAILY_TEMPLATES.map((t) => ({ template_id: t.id, reward_currency: t.rewardCurrency, reward_coins: t.rewardCoins })).sort((a, b) => a.template_id.localeCompare(b.template_id)),
    );
    const objs = (await pg.query('select template_id, objective_id, event_type, item_id, target from public.daily_quest_objectives order by template_id, objective_id')).rows;
    const expected = DAILY_TEMPLATES.flatMap((t) => t.objectives.map((o) => ({ template_id: t.id, objective_id: o.id, event_type: o.event, item_id: o.itemId, target: o.target })));
    expect(objs).toEqual(expected.sort((a, b) => a.template_id.localeCompare(b.template_id) || a.objective_id.localeCompare(b.objective_id)));
  });
});

describe('받기', () => {
  it('받으면 active, 같은 날 같은 주민은 한 번만. 여러 주민의 부탁을 동시에', async () => {
    const u = await newPlayer();
    expect(await daily.getRows(u, today())).toEqual([]);
    const r = await start(u, 'gomdol', 'd_branch');
    expect(r).toMatchObject({ ok: true, templateId: 'd_branch', board: [{ villagerId: 'gomdol', templateId: 'd_branch', status: 'active', progress: { branch: 0 } }] });
    expect(await start(u, 'gomdol', 'd_branch')).toEqual({ ok: false, code: 'already_started' });
    expect(await start(u, 'bori', 'd_mushroom')).toMatchObject({ ok: true });
    expect(await daily.getRows(u, today())).toHaveLength(2);
  });

  it('연속 퀘스트가 진행 중이어도 받을 수 있다', async () => {
    const u = await newPlayer();
    expect(await quests.start(u, villageId, 'bori')).toMatchObject({ ok: true });
    expect(await start(u, 'bori', 'd_wildflower')).toMatchObject({ ok: true });
  });

  it('DB 의 오늘과 날짜가 다르면 거절, 없는 템플릿·구성원 아님도 거절', async () => {
    const u = await newPlayer();
    expect(await daily.start(u, villageId, previousDayKey(today()), 'momo', 'd_wildflower')).toEqual({ ok: false, code: 'wrong_day' });
    expect(await daily.start(u, villageId, today(), 'momo', 'nope' as DailyTemplateId)).toEqual({ ok: false, code: 'bad_request' });
    const stranger = (await auth.createUser(`daily-x${++n}@test.local`, 'password-1234', '나그네')).userId;
    await pg.query('insert into public.player_progress (user_id, currency) values ($1, 0)', [stranger]);
    expect(await daily.start(stranger, villageId, today(), 'momo', 'd_wildflower')).toEqual({ ok: false, code: 'not_member' });
  });
});

describe('진행도', () => {
  it('채집 한 번이 연속 퀘스트와 오늘의 부탁 둘 다에 반영된다', async () => {
    const u = await newPlayer();
    await quests.start(u, villageId, 'bori'); // 들꽃 5
    await start(u, 'momo', 'd_wildflower'); // 들꽃 4
    await gather(u, 'wildflower');
    expect((await quests.getState(u)).current?.progress).toEqual({ wildflower: 1 });
    expect((await row(u, 'momo'))?.progress).toEqual({ wildflower: 1 });
  });

  it('연속 퀘스트가 없어도 오늘의 부탁은 센다, 목표를 넘지 않고 다 차면 ready_to_claim', async () => {
    const u = await newPlayer();
    await pg.query(`insert into public.player_quests (user_id, quest_id, status, progress, completed_at, claimed_at)
      select $1, quest_id, 'completed', '{}'::jsonb, now(), now() from public.quest_defs`, [u]);
    await start(u, 'bori', 'd_mushroom');
    for (let i = 0; i < 6; i++) await gather(u, 'mushroom');
    expect(await row(u, 'bori')).toMatchObject({ status: 'ready_to_claim', progress: { mushroom: 4 } });
  });

  it('같은 사건 id 가 두 번 와도 한 번만 센다 (주민마다). 받기 전에 모은 것은 가방 수량으로 한 번만 들어간다', async () => {
    const u = await newPlayer();
    await gather(u, 'branch');
    await start(u, 'gomdol', 'd_branch');
    expect((await row(u, 'gomdol'))?.progress).toEqual({ branch: 1 });
    const ev = randomUUID();
    await gather(u, 'branch', ev);
    await gather(u, 'branch', ev).catch(() => undefined); // 같은 사건 다시 (채집 쪽이 거절해도 상관없다)
    expect((await row(u, 'gomdol'))?.progress).toEqual({ branch: 2 });
  });

  it('받을 때 가방에 있는 재료부터 센다. 목표 이상이면 바로 ready_to_claim, 재료는 가방에 그대로', async () => {
    const u = await newPlayer(0, { raspberry: 2, cosmos: 5, tulip: 1, apple: 9 });
    await start(u, 'mango', 'd_raspberry'); // 산딸기 5
    expect(await row(u, 'mango')).toMatchObject({ status: 'active', progress: { raspberry: 2 } });
    await start(u, 'lulu', 'd_cosmos_tulip'); // 코스모스 2 + 튤립 2
    expect(await row(u, 'lulu')).toMatchObject({ status: 'active', progress: { cosmos: 2, tulip: 1 } });
    await start(u, 'momo', 'd_wildflower');
    expect(await row(u, 'momo')).toMatchObject({ status: 'active', progress: { wildflower: 0 } });
    await pg.query(`update public.inventory_items set quantity = 9 where user_id = $1 and item_id = 'raspberry'`, [u]);
    await start(u, 'bori', 'd_raspberry');
    expect(await row(u, 'bori')).toMatchObject({ status: 'ready_to_claim', progress: { raspberry: 5 } });
    expect(await qty(u, 'raspberry')).toBe(9);
    // 건네주기만 있는 부탁은 지금처럼 active 로 시작하고 보고할 때 가방을 본다
    await start(u, 'gomdol', 'd_apple_deliver');
    expect(await row(u, 'gomdol')).toMatchObject({ status: 'active', progress: {} });
  });

  it('여러 부탁에 같은 사건이 걸리면 각각 센다', async () => {
    const u = await newPlayer();
    await start(u, 'hodu', 'd_hunt_any');
    await start(u, 'naru', 'd_hunt_jelly');
    await hunt(u, 'jelly');
    await hunt(u, 'thornbean');
    expect((await row(u, 'hodu'))?.progress).toEqual({ monster: 2 });
    expect((await row(u, 'naru'))?.progress).toEqual({ jelly: 1 });
    const ev = randomUUID();
    await hunt(u, 'jelly', ev);
    await hunt(u, 'jelly', ev);
    expect((await row(u, 'naru'))?.progress).toEqual({ jelly: 2 });
  });

  it('낚시·소원·판매도 센다', async () => {
    const u = await newPlayer(0, { branch: 5 });
    await start(u, 'yeoul', 'd_fish_any');
    await start(u, 'coco', 'd_wish');
    await start(u, 'pogeun', 'd_sell');
    await fish(u);
    await wish(u);
    await shop.sell(u, villageId, randomUUID(), 'branch', 3);
    expect((await row(u, 'yeoul'))?.progress).toEqual({ fish: 1 });
    expect(await row(u, 'coco')).toMatchObject({ status: 'ready_to_claim', progress: { wish: 1 } });
    expect((await row(u, 'pogeun'))?.progress).toEqual({ sold: 3 });
  });
});

describe('보고하기', () => {
  it('다 채우면 도토리·은색 동전을 한 번만 준다', async () => {
    const u = await newPlayer(10);
    await start(u, 'gomdol', 'd_branch');
    expect(await daily.claim(u, villageId, today(), 'gomdol')).toEqual({ ok: false, code: 'not_ready' });
    for (let i = 0; i < 10; i++) await gather(u, 'branch');
    const r = await daily.claim(u, villageId, today(), 'gomdol');
    expect(r).toMatchObject({ ok: true, templateId: 'd_branch', reward: { currency: 25, coins: 2 } });
    expect(await currency(u)).toBe(35);
    expect(await qty(u, 'silver_coin')).toBe(2);
    expect((await row(u, 'gomdol'))?.status).toBe('completed');
    expect(await daily.claim(u, villageId, today(), 'gomdol')).toEqual({ ok: false, code: 'nothing_to_claim' });
    expect(await currency(u)).toBe(35);
    expect(await qty(u, 'silver_coin')).toBe(2);
  });

  it('건네주기: 가방에 모자라면 아무것도 바뀌지 않고 거절, 있으면 차감하고 보상', async () => {
    const u = await newPlayer(0, { apple: 2 });
    await start(u, 'mango', 'd_apple_deliver');
    expect(await row(u, 'mango')).toMatchObject({ status: 'active', progress: {} });
    expect(await daily.claim(u, villageId, today(), 'mango')).toEqual({ ok: false, code: 'not_enough_items', itemId: 'apple' });
    expect(await qty(u, 'apple')).toBe(2);
    expect(await currency(u)).toBe(0);
    await pg.query(`update public.inventory_items set quantity = 4 where user_id = $1 and item_id = 'apple'`, [u]);
    expect(await daily.claim(u, villageId, today(), 'mango')).toMatchObject({ ok: true, reward: { currency: 25, coins: 3 } });
    expect(await qty(u, 'apple')).toBe(1);
    expect(await qty(u, 'silver_coin')).toBe(3);
  });

  it('딱 맞는 개수를 건네면 가방에서 그 아이템이 빠진다', async () => {
    const u = await newPlayer(0, { lemon: 2 });
    await start(u, 'naru', 'd_lemon_deliver');
    expect(await daily.claim(u, villageId, today(), 'naru')).toMatchObject({ ok: true });
    expect((await pg.query('select 1 from public.inventory_items where user_id = $1 and item_id = $2', [u, 'lemon'])).rows).toHaveLength(0);
  });

  it('받지 않은 부탁·다른 날짜는 보상 없음', async () => {
    const u = await newPlayer();
    expect(await daily.claim(u, villageId, today(), 'momo')).toEqual({ ok: false, code: 'nothing_to_claim' });
    expect(await daily.claim(u, villageId, previousDayKey(today()), 'momo')).toEqual({ ok: false, code: 'wrong_day' });
  });

  it('도토리가 가득이면 아무것도 바뀌지 않는다 (건네준 아이템도 그대로)', async () => {
    const u = await newPlayer(100_000_000, { peach: 2 });
    await start(u, 'lulu', 'd_peach_deliver');
    expect(await daily.claim(u, villageId, today(), 'lulu')).toEqual({ ok: false, code: 'currency_full' });
    expect(await qty(u, 'peach')).toBe(2);
    expect(await qty(u, 'silver_coin')).toBe(0);
    expect((await row(u, 'lulu'))?.status).toBe('active');
  });
});

describe('권한', () => {
  it('브라우저 역할은 오늘의 부탁 표와 함수를 쓸 수 없다', async () => {
    const u = await newPlayer();
    for (const sql of ['select * from public.player_daily_quests', `select public.lf_daily_claim('${u}', '${villageId}', current_date, 'momo')`]) {
      await expect(
        pg.transaction(async (tx) => {
          await tx.exec('set local role authenticated');
          return tx.query(sql);
        }),
      ).rejects.toThrow();
    }
  });
});
