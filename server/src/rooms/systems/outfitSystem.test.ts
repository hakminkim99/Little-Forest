/**
 * 업데이트 23-A: 옷 시스템 — 판매 기간(서버 시각, 한국 날짜)과 바지 칸.
 * DB 는 가짜 저장소로 대신한다 (DB 쪽 확인은 server/src/db/outfits.test.ts).
 */
import type { Client } from '@colyseus/core';
import { describe, expect, it, vi } from 'vitest';
import { EVENT, NO_OUTFIT, SHOP_KEEPER_ID, type OutfitResultEvent, type OutfitState } from '@little-forest/shared';
import type { OutfitRepo } from '../../db/outfitRepo';
import type { PlayerState } from '../schema/VillageState';
import { OutfitSystem } from './outfitSystem';

/** 한국 시각 → ms */
const kst = (iso: string) => Date.parse(`${iso}+09:00`);

function setup(nowMs: number) {
  const sent: OutfitResultEvent[] = [];
  const client = { send: (type: string, payload: OutfitResultEvent) => type === EVENT.OUTFIT_RESULT && sent.push(payload) } as unknown as Client;
  const repo = {
    buy: vi.fn(async (_u: string, _r: string, outfitId: string) => ({
      ok: true as const,
      outfitId,
      price: 80,
      progress: { currency: 0 } as never,
      state: { outfit: { ...NO_OUTFIT }, owned: [outfitId] },
    })),
    wear: vi.fn(async (_u: string, outfit: OutfitState) => ({ ok: true as const, state: { outfit, owned: ['devil_tail'] } })),
  } as unknown as OutfitRepo & { buy: ReturnType<typeof vi.fn>; wear: ReturnType<typeof vi.fn> };
  const shown: OutfitState[] = [];
  const system = new OutfitSystem({
    villageId: 'v',
    repo,
    villagerPosition: (id) => (id === SHOP_KEEPER_ID ? { x: 0, z: 0 } : null),
    sendProgress: () => {},
    sendToUser: () => {},
    showOutfit: (_u, o) => shown.push(o),
    now: () => nowMs,
  });
  const player = { userId: 'u1', x: 0.5, z: 0, space: 'shop', // 업데이트 25-C: 포근이는 상점 안
    furnitureAction: '', action: '', hat: '', top: '', acc: '', bottom: 'devil_tail' } as unknown as PlayerState;
  return { sent, client, repo, system, player, shown };
}

describe('판매 기간 (서버 시각)', () => {
  it('크리스마스 기간 안(한국 날짜 12-20 ~ 01-06)에는 산타옷을 산다', async () => {
    for (const t of ['2026-12-20T00:00:00', '2026-12-25T12:00:00', '2027-01-06T23:59:00']) {
      const s = setup(kst(t));
      await s.system.buy(s.client, s.player, { requestId: '00000000-0000-4000-8000-000000000000', outfitId: 'santa_suit' });
      expect(s.sent.at(-1)?.ok, t).toBe(true);
      expect(s.repo.buy).toHaveBeenCalledTimes(1);
    }
  });

  it('기간 밖에는 DB 에 가지 않고 거절한다 · 기간 없는 옷은 언제나 산다', async () => {
    for (const t of ['2026-12-19T23:59:00', '2027-01-07T00:00:00', '2027-06-01T12:00:00']) {
      const s = setup(kst(t));
      await s.system.buy(s.client, s.player, { requestId: '00000000-0000-4000-8000-000000000000', outfitId: 'santa_hat' });
      expect(s.sent.at(-1), t).toMatchObject({ ok: false, code: 'not_on_sale' });
      expect(s.repo.buy).not.toHaveBeenCalled();
      await s.system.buy(s.client, s.player, { requestId: '00000000-0000-4000-8000-000000000001', outfitId: 'angel_halo' });
      expect(s.sent.at(-1)?.ok, t).toBe(true);
    }
  });

  it('클라가 날짜를 함께 보내도 무시한다', async () => {
    const s = setup(kst('2027-03-01T12:00:00'));
    await s.system.buy(s.client, s.player, { requestId: '00000000-0000-4000-8000-000000000000', outfitId: 'santa_hat', now: kst('2026-12-24T12:00:00') } as never);
    expect(s.sent.at(-1)).toMatchObject({ ok: false, code: 'not_on_sale' });
  });
});

describe('바지 칸', () => {
  it('bottom 이 없으면(예전 화면) 지금 바지를 그대로 넘긴다', async () => {
    const s = setup(kst('2027-03-01T12:00:00'));
    await s.system.wear(s.client, s.player, { hat: 'straw_hat', top: '', acc: '' });
    expect(s.repo.wear).toHaveBeenCalledWith('u1', { hat: 'straw_hat', top: '', acc: '', bottom: 'devil_tail' });
    await s.system.wear(s.client, s.player, { hat: '', top: '', acc: '', bottom: '' });
    expect(s.repo.wear).toHaveBeenLastCalledWith('u1', { hat: '', top: '', acc: '', bottom: '' });
    expect(s.sent.at(-1)?.message).toBe('옷을 모두 벗었어요.');
  });

  it('바지 칸에 다른 칸 옷은 DB 에 가지 않고 거절', async () => {
    const s = setup(kst('2027-03-01T12:00:00'));
    await s.system.wear(s.client, s.player, { hat: '', top: '', acc: '', bottom: 'santa_hat' });
    expect(s.sent.at(-1)).toMatchObject({ ok: false, code: 'wrong_slot' });
    expect(s.repo.wear).not.toHaveBeenCalled();
  });
});
