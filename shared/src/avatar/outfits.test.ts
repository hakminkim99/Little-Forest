import { describe, expect, it } from 'vitest';
import { SPECIES } from './avatar';
import {
  FREE_OUTFIT_IDS,
  HOLIDAY_SALE,
  NO_OUTFIT,
  OUTFITS,
  OUTFIT_ANCHORS,
  OUTFIT_ID_PATTERN,
  OUTFIT_SLOTS,
  canWearOutfit,
  getOutfit,
  isFreeOutfit,
  isOnSale,
  isOutfitId,
  isValidOutfit,
  outfitsOfSlot,
  sanitizeOutfit,
  sanitizeOwnedOutfits,
} from './outfits';

describe('옷 정의 (업데이트 22-A)', () => {
  it('업데이트 22-A 옷 15개 + 업데이트 23-A 옷 6개 = 21개, 칸은 모자·옷·소품·바지', () => {
    expect(OUTFITS.length).toBe(21);
    expect([...OUTFIT_SLOTS]).toEqual(['hat', 'top', 'acc', 'bottom']);
    expect(outfitsOfSlot('hat')).toHaveLength(7);
    expect(outfitsOfSlot('top')).toHaveLength(8);
    expect(outfitsOfSlot('acc')).toHaveLength(5);
    expect(outfitsOfSlot('bottom')).toHaveLength(1);
  });

  it('id 는 겹치지 않고 DB 규칙(^[a-z0-9_]{1,30}$)을 따른다', () => {
    const ids = OUTFITS.map((o) => o.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(OUTFIT_ID_PATTERN);
  });

  it('모자·옷·소품 칸엔 무료 옷이 하나 이상, 가격은 0~250 정수', () => {
    for (const slot of ['hat', 'top', 'acc'] as const) expect(outfitsOfSlot(slot).some((o) => o.price === 0)).toBe(true);
    for (const o of OUTFITS) {
      expect(Number.isInteger(o.price)).toBe(true);
      expect(o.price).toBeGreaterThanOrEqual(0);
      expect(o.price).toBeLessThanOrEqual(250);
      expect(o.name.length).toBeGreaterThan(0);
      for (const c of Object.values(o.colors)) expect(c).toMatch(/^#[0-9a-f]{6}$/);
    }
    expect(FREE_OUTFIT_IDS).toEqual(OUTFITS.filter((o) => o.price === 0).map((o) => o.id));
  });

  it('isValidOutfit 은 칸까지 맞아야 한다', () => {
    expect(isValidOutfit('hat', 'straw_hat')).toBe(true);
    expect(isValidOutfit('top', 'straw_hat')).toBe(false);
    expect(isValidOutfit('hat', 'nope')).toBe(false);
    expect(isValidOutfit('hat', 3)).toBe(false);
    expect(isOutfitId('wizard_hat')).toBe(true);
    expect(getOutfit('ribbon')?.slot).toBe('acc');
    expect(isFreeOutfit('red_scarf')).toBe(true);
    expect(isFreeOutfit('ribbon')).toBe(false);
  });

  it('sanitizeOutfit 은 모르는 id·칸이 틀린 id 를 빈 칸으로', () => {
    expect(sanitizeOutfit(null)).toEqual({ hat: '', top: '', acc: '', bottom: '' });
    expect(sanitizeOutfit({ hat: 'knit_hat', top: 'ribbon', acc: 'evil', extra: 1 })).toEqual({ hat: 'knit_hat', top: '', acc: '', bottom: '' });
    // 업데이트 23-A: 바지 칸 (없으면 '' · 칸이 틀리면 '')
    expect(sanitizeOutfit({ hat: '', top: '', acc: '', bottom: 'devil_tail' }).bottom).toBe('devil_tail');
    expect(sanitizeOutfit({ bottom: 'santa_hat' }).bottom).toBe('');
    expect(sanitizeOutfit({ bottom: 7 }).bottom).toBe('');
    expect(NO_OUTFIT).toEqual({ hat: '', top: '', acc: '', bottom: '' });
    expect(sanitizeOwnedOutfits(['ribbon', 'ribbon', 'x', 5])).toEqual(['ribbon']);
    expect(sanitizeOwnedOutfits('ribbon')).toEqual([]);
  });

  it('무료 옷은 늘, 유료 옷은 가졌을 때만 입을 수 있다', () => {
    expect(canWearOutfit('straw_hat', [])).toBe(true);
    expect(canWearOutfit('wizard_hat', [])).toBe(false);
    expect(canWearOutfit('wizard_hat', ['wizard_hat'])).toBe(true);
  });

  it('고를 수 있는 동물마다 옷 자리 보정이 있고, 모자 자리가 종마다 다르다', () => {
    for (const s of SPECIES) expect(OUTFIT_ANCHORS[s]).toBeDefined();
    const hats = SPECIES.map((s) => JSON.stringify(OUTFIT_ANCHORS[s].hat));
    expect(new Set(hats).size).toBe(SPECIES.length);
  });
});

describe('업데이트 23-A: 천사·악마·산타 옷 · 판매 기간', () => {
  /** 한국 시각 → ms */
  const kst = (iso: string) => Date.parse(`${iso}+09:00`);

  it('새 옷 6벌의 칸·가격', () => {
    const want: Record<string, [string, number]> = {
      angel_dress: ['top', 200],
      angel_halo: ['hat', 180],
      devil_wings: ['top', 220],
      devil_tail: ['bottom', 160],
      santa_suit: ['top', 120],
      santa_hat: ['hat', 80],
    };
    for (const [id, [slot, price]] of Object.entries(want)) {
      expect(getOutfit(id), id).toMatchObject({ slot, price });
      expect(isFreeOutfit(id)).toBe(false);
    }
  });

  it('크리스마스 옷만 판매 기간이 있고, 기간은 2026-12-20 ~ 2027-01-06', () => {
    expect(HOLIDAY_SALE).toEqual({ from: '2026-12-20', to: '2027-01-06' });
    expect(OUTFITS.filter((o) => o.sale).map((o) => o.id).sort()).toEqual(['santa_hat', 'santa_suit']);
    expect(getOutfit('santa_hat')!.sale).toEqual(HOLIDAY_SALE);
  });

  it('isOnSale 은 한국 날짜로, 양 끝을 포함한다', () => {
    const santa = getOutfit('santa_suit')!;
    expect(isOnSale(santa, kst('2026-12-19T23:59:59'))).toBe(false);
    expect(isOnSale(santa, kst('2026-12-20T00:00:00'))).toBe(true);
    expect(isOnSale(santa, kst('2026-12-31T12:00:00'))).toBe(true);
    expect(isOnSale(santa, kst('2027-01-06T23:59:59'))).toBe(true);
    expect(isOnSale(santa, kst('2027-01-07T00:00:00'))).toBe(false);
    // UTC 로는 12-19 15:00 이지만 한국은 12-20 자정
    expect(isOnSale(santa, Date.parse('2026-12-19T15:00:00Z'))).toBe(true);
    // 기간 없는 옷은 언제나
    expect(isOnSale(getOutfit('angel_halo')!, kst('2027-07-01T00:00:00'))).toBe(true);
  });

  it('종마다 날개(back)·꼬리(tail) 자리가 있다', () => {
    for (const s of SPECIES) {
      const a = OUTFIT_ANCHORS[s];
      expect(a.back.z).toBeLessThan(-0.25);
      expect(a.back.scale).toBeGreaterThan(0);
      expect(a.tail.z).toBeLessThan(-0.2);
      expect(a.tail.y).toBeLessThan(0);
    }
  });
});
