/**
 * 업데이트 22-A 옷·모자 DB — 로컬 PGlite 에서 실제 마이그레이션 SQL 을 그대로 실행해 확인한다.
 * (실제 운영 Supabase 가 아니다. 운영 DB 의 RLS·권한 상태는 이 테스트로 확인되지 않는다)
 */
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { OUTFITS } from '@little-forest/shared';
import { openLocalDatabase } from './pgliteDb';
import { createLocalAuth, type LocalAuth } from '../dev/localAuth';
import { outfitRepo, type OutfitRepo } from './outfitRepo';
import { playerRepo, type PlayerRepo } from './playerRepo';

let pg: PGlite;
let auth: LocalAuth;
let outfits: OutfitRepo;
let players: PlayerRepo;
let villageId = '';
let n = 0;

async function newPlayer(currency = 500): Promise<string> {
  const u = (await auth.createUser(`outfit${++n}@test.local`, 'password-1234', `옷${n}`)).userId;
  await pg.query('insert into public.village_members (village_id, user_id) values ($1, $2)', [villageId, u]);
  await pg.query('insert into public.player_progress (user_id, currency) values ($1, $2)', [u, currency]);
  await pg.query(`update public.profiles set character_name = $2, species = 'rabbit', color_id = 'snow' where id = $1`, [u, `옷${n}`]);
  return u;
}
const acorns = async (u: string) => (await pg.query<{ c: number }>('select currency as c from public.player_progress where user_id = $1', [u])).rows[0].c;
const owned = async (u: string) =>
  (await pg.query<{ outfit_id: string }>('select outfit_id from public.owned_outfits where user_id = $1 order by 1', [u])).rows.map((r) => r.outfit_id);
const worn = async (u: string) =>
  (await pg.query<{ outfit_hat: string | null; outfit_top: string | null; outfit_acc: string | null }>(
    'select outfit_hat, outfit_top, outfit_acc from public.profiles where id = $1',
    [u],
  )).rows[0];
const wornBottom = async (u: string) =>
  (await pg.query<{ b: string | null }>('select outfit_bottom as b from public.profiles where id = $1', [u])).rows[0].b;
/** 크리스마스 판매 기간을 오늘 기준으로 옮긴다 (lf_daily_today 는 실제 날짜라 테스트가 날짜에 매이지 않게) */
async function setSale(id: string, fromDays: number, toDays: number) {
  await pg.query(
    `update public.outfit_prices set sale_from = public.lf_daily_today() + $2::int, sale_to = public.lf_daily_today() + $3::int where outfit_id = $1`,
    [id, fromDays, toDays],
  );
}

beforeAll(async () => {
  const local = await openLocalDatabase();
  pg = local.pg;
  auth = await createLocalAuth({ pg, publicUrl: 'http://test.local' });
  outfits = outfitRepo(local.db);
  players = playerRepo(local.db);
  const owner = (await auth.createUser('outfit-owner@test.local', 'password-1234', '촌장')).userId;
  villageId = (await pg.query<{ id: string }>(`insert into public.villages (name, owner_id) values ('옷 마을', $1) returning id`, [owner])).rows[0].id;
});

describe('옷 가격표 (outfit_prices)', () => {
  it('DB 표가 shared/src/avatar/outfits.ts 의 OUTFITS 와 똑같다 (칸·가격·판매 기간)', async () => {
    const rows = (
      await pg.query<{ outfit_id: string; slot: string; price: number; sale_from: string | null; sale_to: string | null }>(
        `select outfit_id, slot, price, to_char(sale_from, 'YYYY-MM-DD') as sale_from, to_char(sale_to, 'YYYY-MM-DD') as sale_to
           from public.outfit_prices order by 1`,
      )
    ).rows;
    const expected = OUTFITS.map((o) => ({ outfit_id: o.id, slot: o.slot, price: o.price, sale_from: o.sale?.from ?? null, sale_to: o.sale?.to ?? null })).sort(
      (a, b) => (a.outfit_id < b.outfit_id ? -1 : 1),
    );
    expect(rows).toEqual(expected);
  });
});

describe('lf_outfit_buy', () => {
  it('도토리를 내고 옷을 가진다', async () => {
    const u = await newPlayer(200);
    const r = await outfits.buy(u, randomUUID(), 'wizard_hat');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.price).toBe(150);
    expect(r.progress.currency).toBe(50);
    expect(r.state.owned).toEqual(['wizard_hat']);
    expect(await acorns(u)).toBe(50);
    expect(await owned(u)).toEqual(['wizard_hat']);
  });

  it('도토리가 모자라면 아무것도 바뀌지 않는다', async () => {
    const u = await newPlayer(149);
    expect(await outfits.buy(u, randomUUID(), 'wizard_hat')).toEqual({ ok: false, code: 'not_enough_currency' });
    expect(await acorns(u)).toBe(149);
    expect(await owned(u)).toEqual([]);
  });

  it('같은 요청이 두 번 와도 한 번만 처리한다 · 다른 옷이면 거절', async () => {
    const u = await newPlayer(300);
    const req = randomUUID();
    const a = await outfits.buy(u, req, 'knit_hat');
    const b = await outfits.buy(u, req, 'knit_hat');
    expect(a.ok && b.ok).toBe(true);
    expect(b.ok && b.duplicate).toBe(true);
    expect(await acorns(u)).toBe(240);
    expect(await outfits.buy(u, req, 'ribbon')).toEqual({ ok: false, code: 'request_conflict' });
    expect(await acorns(u)).toBe(240);
  });

  it('이미 가진 옷·무료 옷·없는 옷은 거절하고 도토리가 그대로다', async () => {
    const u = await newPlayer(300);
    await outfits.buy(u, randomUUID(), 'ribbon');
    expect(await outfits.buy(u, randomUUID(), 'ribbon')).toEqual({ ok: false, code: 'already_owned' });
    expect(await outfits.buy(u, randomUUID(), 'straw_hat')).toEqual({ ok: false, code: 'free' });
    expect(await outfits.buy(u, randomUUID(), 'golden_crown')).toEqual({ ok: false, code: 'not_for_sale' });
    expect(await outfits.buy(u, randomUUID(), 'Bad Id')).toEqual({ ok: false, code: 'bad_request' });
    expect(await acorns(u)).toBe(270);
    expect(await owned(u)).toEqual(['ribbon']);
  });
});

describe('업데이트 23-A: 새 옷 · 판매 기간 (lf_outfit_buy)', () => {
  it('천사·악마 옷은 언제나 살 수 있다', async () => {
    const u = await newPlayer(1000);
    for (const id of ['angel_dress', 'angel_halo', 'devil_wings', 'devil_tail']) expect((await outfits.buy(u, randomUUID(), id)).ok).toBe(true);
    expect(await acorns(u)).toBe(1000 - 200 - 180 - 220 - 160);
  });

  it('판매 기간 안이면 산다 · 기간 밖이면 아무것도 바뀌지 않는다 · 산 옷은 기간이 끝나도 입는다', async () => {
    const u = await newPlayer(500);
    const v = await newPlayer(500);
    try {
      await setSale('santa_hat', 0, 0);
      expect((await outfits.buy(u, randomUUID(), 'santa_hat')).ok).toBe(true);
      await setSale('santa_hat', 1, 5); // 아직 안 옴
      expect(await outfits.buy(v, randomUUID(), 'santa_hat')).toEqual({ ok: false, code: 'not_on_sale' });
      await setSale('santa_hat', -5, -1); // 끝남
      expect(await outfits.buy(v, randomUUID(), 'santa_hat')).toEqual({ ok: false, code: 'not_on_sale' });
      expect(await acorns(v)).toBe(500);
      expect(await owned(v)).toEqual([]);
      // 끝난 뒤에도 산 사람은 입는다 · 이미 가졌으면 already_owned 가 먼저
      expect((await outfits.wear(u, { hat: 'santa_hat', top: '', acc: '', bottom: '' })).ok).toBe(true);
      expect(await outfits.buy(u, randomUUID(), 'santa_hat')).toEqual({ ok: false, code: 'already_owned' });
    } finally {
      await pg.query(`update public.outfit_prices set sale_from = '2026-12-20', sale_to = '2027-01-06' where outfit_id = 'santa_hat'`);
    }
  });
});

describe('업데이트 23-A: 바지 칸 (lf_outfit_wear4 · lf_outfit_wear)', () => {
  it('바지를 입고 벗는다 · 칸이 틀리면·안 가졌으면 거절', async () => {
    const u = await newPlayer(500);
    expect(await outfits.wear(u, { hat: '', top: '', acc: '', bottom: 'devil_tail' })).toEqual({ ok: false, code: 'not_owned' });
    await outfits.buy(u, randomUUID(), 'devil_tail');
    expect(await outfits.wear(u, { hat: '', top: 'devil_tail', acc: '', bottom: '' })).toEqual({ ok: false, code: 'wrong_slot' });
    expect(await outfits.wear(u, { hat: '', top: '', acc: '', bottom: 'straw_hat' })).toEqual({ ok: false, code: 'wrong_slot' });
    const r = await outfits.wear(u, { hat: 'straw_hat', top: '', acc: '', bottom: 'devil_tail' });
    expect(r.ok && r.state.outfit).toEqual({ hat: 'straw_hat', top: '', acc: '', bottom: 'devil_tail' });
    expect(await wornBottom(u)).toBe('devil_tail');
    await outfits.wear(u, { hat: 'straw_hat', top: '', acc: '', bottom: '' });
    expect(await wornBottom(u)).toBeNull();
  });

  it('예전 3칸 lf_outfit_wear 는 그대로 있고 바지를 건드리지 않는다', async () => {
    const u = await newPlayer(500);
    await outfits.buy(u, randomUUID(), 'devil_tail');
    await outfits.wear(u, { hat: '', top: '', acc: '', bottom: 'devil_tail' });
    const r = (await pg.query<{ r: { ok: boolean } }>(`select public.lf_outfit_wear($1, 'straw_hat', null, null) as r`, [u])).rows[0].r;
    expect(r.ok).toBe(true);
    expect(await wornBottom(u)).toBe('devil_tail');
    expect((await worn(u)).outfit_hat).toBe('straw_hat');
  });
});

describe('lf_outfit_wear', () => {
  it('무료 옷은 늘 입을 수 있고, 벗기(빈 칸)도 된다', async () => {
    const u = await newPlayer();
    const r = await outfits.wear(u, { hat: 'straw_hat', top: 'stripe_tee', acc: 'red_scarf', bottom: '' });
    expect(r).toEqual({ ok: true, state: { outfit: { hat: 'straw_hat', top: 'stripe_tee', acc: 'red_scarf', bottom: '' }, owned: [] } });
    expect(await worn(u)).toEqual({ outfit_hat: 'straw_hat', outfit_top: 'stripe_tee', outfit_acc: 'red_scarf' });
    await outfits.wear(u, { hat: '', top: 'stripe_tee', acc: '', bottom: '' });
    expect(await worn(u)).toEqual({ outfit_hat: null, outfit_top: 'stripe_tee', outfit_acc: null });
  });

  it('안 가진 옷·칸이 틀린 옷은 거절하고 하나도 바꾸지 않는다', async () => {
    const u = await newPlayer();
    await outfits.wear(u, { hat: 'straw_hat', top: '', acc: '', bottom: '' });
    expect(await outfits.wear(u, { hat: 'wizard_hat', top: '', acc: '', bottom: '' })).toEqual({ ok: false, code: 'not_owned' });
    expect(await outfits.wear(u, { hat: '', top: 'straw_hat', acc: '', bottom: '' })).toEqual({ ok: false, code: 'wrong_slot' });
    expect(await outfits.wear(u, { hat: 'straw_hat', top: 'stripe_tee', acc: 'nothing_here', bottom: '' })).toEqual({ ok: false, code: 'not_owned' });
    expect(await worn(u)).toEqual({ outfit_hat: 'straw_hat', outfit_top: null, outfit_acc: null });
  });

  it('산 옷은 입을 수 있다', async () => {
    const u = await newPlayer();
    await outfits.buy(u, randomUUID(), 'hanbok_vest');
    expect((await outfits.wear(u, { hat: '', top: 'hanbok_vest', acc: '', bottom: '' })).ok).toBe(true);
    expect((await worn(u)).outfit_top).toBe('hanbok_vest');
  });
});

describe('lf_enter_village (옷 키를 더함)', () => {
  it('기존 키는 그대로, outfit·ownedOutfits 가 더해진다', async () => {
    const u = await newPlayer();
    await outfits.buy(u, randomUUID(), 'bow_tie');
    await outfits.wear(u, { hat: 'straw_hat', top: '', acc: 'bow_tie', bottom: '' });
    const r = await players.enterVillage(u, villageId, { currency: 0, items: [], decorations: [] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(Object.keys(r).sort()).toEqual(['character', 'isNew', 'ok', 'outfit', 'ownedOutfits', 'position', 'progress']);
    expect(r.character).toEqual({ name: `옷${n}`, species: 'rabbit', colorId: 'snow' });
    expect(r.outfit).toEqual({ hat: 'straw_hat', top: '', acc: 'bow_tie', bottom: '' });
    expect(r.ownedOutfits).toEqual(['bow_tie']);
  });

  it('옷을 한 번도 안 입었으면 빈 칸', async () => {
    const u = await newPlayer();
    const r = await players.enterVillage(u, villageId, { currency: 0, items: [], decorations: [] });
    expect(r.ok && r.outfit).toEqual({ hat: '', top: '', acc: '', bottom: '' });
    expect(r.ok && r.ownedOutfits).toEqual([]);
  });
});
