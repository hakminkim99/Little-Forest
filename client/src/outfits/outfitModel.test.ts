import { describe, expect, it } from 'vitest';
import { getOutfit } from '@little-forest/shared';
import { outfitChanged, outfitShopRow, outfitShopRows, outfitSummary, previewOutfit, wearableOutfits } from './outfitModel';

const none = { hat: '', top: '', acc: '' };

describe('옷 가게·옷 입기 화면 계산 (업데이트 22-A)', () => {
  it('가게 줄: 무료 · 가짐 · 살 수 있음 · 도토리 부족', () => {
    expect(outfitShopRow(getOutfit('straw_hat')!, [], 0).status).toBe('free');
    expect(outfitShopRow(getOutfit('wizard_hat')!, ['wizard_hat'], 0).status).toBe('owned');
    expect(outfitShopRow(getOutfit('wizard_hat')!, [], 150).status).toBe('buyable');
    expect(outfitShopRow(getOutfit('wizard_hat')!, [], 149).status).toBe('short');
    // 잔액을 아직 모르면 사기 버튼은 켜 두고 서버가 확인한다
    expect(outfitShopRow(getOutfit('wizard_hat')!, [], null).status).toBe('buyable');
    expect(outfitShopRows('hat', [], 0)).toHaveLength(5);
  });

  it('입을 수 있는 옷은 무료 + 산 것', () => {
    expect(wearableOutfits('hat', []).map((d) => d.id)).toEqual(['straw_hat']);
    expect(wearableOutfits('hat', ['knit_hat']).map((d) => d.id)).toEqual(['straw_hat', 'knit_hat']);
  });

  it('미리보기는 고른 옷을 그 칸에만 입혀 본다', () => {
    const now = { hat: 'straw_hat', top: 'stripe_tee', acc: '' };
    expect(previewOutfit(now, 'ribbon')).toEqual({ hat: 'straw_hat', top: 'stripe_tee', acc: 'ribbon' });
    expect(previewOutfit(now, 'wizard_hat')).toEqual({ hat: 'wizard_hat', top: 'stripe_tee', acc: '' });
    expect(previewOutfit(now, null)).toBe(now);
    expect(previewOutfit(now, 'nope')).toBe(now);
  });

  it('바뀐 것이 있는지·이름 한 줄', () => {
    expect(outfitChanged(none, none)).toBe(false);
    expect(outfitChanged(none, { ...none, acc: 'red_scarf' })).toBe(true);
    expect(outfitSummary(none)).toBe('옷 없음');
    expect(outfitSummary({ hat: 'straw_hat', top: '', acc: 'red_scarf' })).toBe('👒 밀짚모자 · 🧣 빨간 목도리');
  });
});
