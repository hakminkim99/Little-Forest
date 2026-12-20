import { describe, expect, it } from 'vitest';
import { getOutfit } from '@little-forest/shared';
import { outfitChanged, outfitShopRow, outfitShopRows, outfitSummary, previewOutfit, wearableOutfits } from './outfitModel';

const none = { hat: '', top: '', acc: '', bottom: '' };

describe('옷 가게·옷 입기 화면 계산 (업데이트 22-A)', () => {
  it('가게 줄: 무료 · 가짐 · 살 수 있음 · 도토리 부족', () => {
    expect(outfitShopRow(getOutfit('straw_hat')!, [], 0).status).toBe('free');
    expect(outfitShopRow(getOutfit('wizard_hat')!, ['wizard_hat'], 0).status).toBe('owned');
    expect(outfitShopRow(getOutfit('wizard_hat')!, [], 150).status).toBe('buyable');
    expect(outfitShopRow(getOutfit('wizard_hat')!, [], 149).status).toBe('short');
    // 잔액을 아직 모르면 사기 버튼은 켜 두고 서버가 확인한다
    expect(outfitShopRow(getOutfit('wizard_hat')!, [], null).status).toBe('buyable');
    expect(outfitShopRows('hat', [], 0)).toHaveLength(7);
  });

  it('입을 수 있는 옷은 무료 + 산 것', () => {
    expect(wearableOutfits('hat', []).map((d) => d.id)).toEqual(['straw_hat']);
    expect(wearableOutfits('hat', ['knit_hat']).map((d) => d.id)).toEqual(['straw_hat', 'knit_hat']);
  });

  it('미리보기는 고른 옷을 그 칸에만 입혀 본다', () => {
    const now = { hat: 'straw_hat', top: 'stripe_tee', acc: '', bottom: '' };
    expect(previewOutfit(now, 'ribbon')).toEqual({ hat: 'straw_hat', top: 'stripe_tee', acc: 'ribbon', bottom: '' });
    expect(previewOutfit(now, 'wizard_hat')).toEqual({ hat: 'wizard_hat', top: 'stripe_tee', acc: '', bottom: '' });
    expect(previewOutfit(now, null)).toBe(now);
    expect(previewOutfit(now, 'nope')).toBe(now);
  });

  it('바뀐 것이 있는지·이름 한 줄', () => {
    expect(outfitChanged(none, none)).toBe(false);
    expect(outfitChanged(none, { ...none, acc: 'red_scarf' })).toBe(true);
    expect(outfitSummary(none)).toBe('옷 없음');
    expect(outfitSummary({ hat: 'straw_hat', top: '', acc: 'red_scarf', bottom: '' })).toBe('👒 밀짚모자 · 🧣 빨간 목도리');
  });
});

describe('업데이트 23-A: 크리스마스 옷 가게 줄', () => {
  const kst = (iso: string) => Date.parse(`${iso}+09:00`);

  it('기간 안에는 살 수 있고 맨 위, 기간 밖에는 "다시 만나요" 로 맨 아래', () => {
    const during = outfitShopRows('hat', [], 999, kst('2026-12-24T12:00:00'));
    expect(during[0].def.id).toBe('santa_hat');
    expect(during[0].status).toBe('buyable');
    const after = outfitShopRows('hat', [], 999, kst('2027-02-01T12:00:00'));
    expect(after.at(-1)!.def.id).toBe('santa_hat');
    expect(after.at(-1)!.status).toBe('offSale');
    expect(after.at(-1)!.label).toBe('🎄 크리스마스에 다시 만나요');
  });

  it('이미 산 크리스마스 옷은 기간이 끝나도 "가짐" · 시각을 안 주면 기간을 보지 않는다', () => {
    expect(outfitShopRow(getOutfit('santa_suit')!, ['santa_suit'], 0, kst('2027-02-01T12:00:00')).status).toBe('owned');
    expect(outfitShopRow(getOutfit('santa_suit')!, [], 999).status).toBe('buyable');
  });

  it('바지 칸은 처음엔 고를 옷이 없고(벗기만), 악마꼬리를 사면 고를 수 있다', () => {
    expect(wearableOutfits('bottom', [])).toEqual([]);
    expect(wearableOutfits('bottom', ['devil_tail']).map((d) => d.id)).toEqual(['devil_tail']);
    expect(outfitSummary({ ...none, bottom: 'devil_tail' })).toBe('😈 악마꼬리');
  });
});
