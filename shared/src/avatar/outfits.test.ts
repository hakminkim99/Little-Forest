import { describe, expect, it } from 'vitest';
import { SPECIES } from './avatar';
import {
  FREE_OUTFIT_IDS,
  OUTFITS,
  OUTFIT_ANCHORS,
  OUTFIT_ID_PATTERN,
  OUTFIT_SLOTS,
  canWearOutfit,
  getOutfit,
  isFreeOutfit,
  isOutfitId,
  isValidOutfit,
  outfitsOfSlot,
  sanitizeOutfit,
  sanitizeOwnedOutfits,
} from './outfits';

describe('옷 정의 (업데이트 22-A)', () => {
  it('칸마다 5~6개, 모두 15~18개', () => {
    expect(OUTFITS.length).toBeGreaterThanOrEqual(15);
    expect(OUTFITS.length).toBeLessThanOrEqual(18);
    for (const slot of OUTFIT_SLOTS) {
      const n = outfitsOfSlot(slot).length;
      expect(n).toBeGreaterThanOrEqual(5);
      expect(n).toBeLessThanOrEqual(6);
    }
  });

  it('id 는 겹치지 않고 DB 규칙(^[a-z0-9_]{1,30}$)을 따른다', () => {
    const ids = OUTFITS.map((o) => o.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(OUTFIT_ID_PATTERN);
  });

  it('칸마다 무료 옷이 하나 이상, 가격은 0~150 정수', () => {
    for (const slot of OUTFIT_SLOTS) expect(outfitsOfSlot(slot).some((o) => o.price === 0)).toBe(true);
    for (const o of OUTFITS) {
      expect(Number.isInteger(o.price)).toBe(true);
      expect(o.price).toBeGreaterThanOrEqual(0);
      expect(o.price).toBeLessThanOrEqual(150);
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
    expect(sanitizeOutfit(null)).toEqual({ hat: '', top: '', acc: '' });
    expect(sanitizeOutfit({ hat: 'knit_hat', top: 'ribbon', acc: 'evil', extra: 1 })).toEqual({ hat: 'knit_hat', top: '', acc: '' });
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
