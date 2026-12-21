import { describe, expect, it } from 'vitest';
import { SPECIES } from '@little-forest/shared';
import { attachesToHead, backTransform, earringPositions, glassesTransform, hatTransform, splitOutfit, tailOutfitPosition } from './outfitPlacement';

describe('옷 자리 (업데이트 22-A)', () => {
  it('종마다 모자 자리가 다르고, 모두 머리 꼭대기 근처(머리 반지름 0.46 안쪽 위)다', () => {
    const all = SPECIES.map((s) => hatTransform(s));
    expect(new Set(all.map((t) => JSON.stringify(t))).size).toBe(SPECIES.length);
    for (const t of all) {
      expect(t.position[1]).toBeGreaterThan(0.35);
      expect(t.position[1]).toBeLessThan(0.5);
      expect(Math.abs(t.position[2])).toBeLessThan(0.15);
      expect(t.scale).toBeGreaterThan(0.6);
      expect(t.scale).toBeLessThanOrEqual(1);
    }
  });

  it('토끼 모자는 긴 귀 앞쪽으로 조금 작게, 곰 모자가 가장 크다', () => {
    const rabbit = hatTransform('rabbit');
    const bear = hatTransform('bear');
    const cat = hatTransform('cat');
    expect(rabbit.position[2]).toBeGreaterThan(bear.position[2]);
    expect(rabbit.scale).toBeLessThan(cat.scale);
    expect(cat.scale).toBeLessThan(bear.scale);
  });

  it('주민 전용 종은 토끼 자리를 쓴다', () => {
    expect(hatTransform('fox')).toEqual(hatTransform('rabbit'));
  });

  it('안경은 얼굴 앞, 귀걸이는 양옆 대칭', () => {
    for (const s of SPECIES) {
      expect(glassesTransform(s).position[2]).toBeGreaterThan(0.4);
      const [l, r] = earringPositions(s);
      expect(l[0]).toBeCloseTo(-r[0]);
      expect(l[1]).toBe(r[1]);
    }
  });

  it('모자·리본·안경·귀걸이는 머리에, 옷·목도리·나비넥타이는 몸통에 붙는다', () => {
    expect(attachesToHead('wizard_hat')).toBe(true);
    expect(attachesToHead('round_glasses')).toBe(true);
    expect(attachesToHead('red_scarf')).toBe(false);
    expect(attachesToHead('overalls')).toBe(false);
    const parts = splitOutfit({ hat: 'straw_hat', top: 'overalls', acc: 'bow_tie', bottom: '' });
    expect(parts.head.map((p) => p.id)).toEqual(['straw_hat']);
    expect(parts.body.map((p) => p.id)).toEqual(['overalls', 'bow_tie']);
  });

  it('빈 칸·모르는 옷·칸이 틀린 옷은 그리지 않는다', () => {
    expect(splitOutfit(undefined)).toEqual({ head: [], body: [] });
    expect(splitOutfit({ hat: 'overalls', top: 'nope', acc: '', bottom: '' })).toEqual({ head: [], body: [] });
  });
});

describe('업데이트 23-A: 날개·꼬리 자리', () => {
  it('바지(악마꼬리)는 몸통 묶음에 붙고, 칸 순서대로 나온다', () => {
    const parts = splitOutfit({ hat: 'angel_halo', top: 'devil_wings', acc: '', bottom: 'devil_tail' });
    expect(parts.head.map((p) => p.id)).toEqual(['angel_halo']);
    expect(parts.body.map((p) => p.slot)).toEqual(['top', 'bottom']);
    // 칸이 틀린 바지는 그리지 않는다
    expect(splitOutfit({ hat: '', top: '', acc: '', bottom: 'santa_hat' }).body).toEqual([]);
  });

  it('날개는 등 뒤(-z), 꼬리 옷은 엉덩이 뒤 아래 · 종의 꼬리(0,-0.1,-0.3)와 겹치지 않게 옆으로', () => {
    for (const s of SPECIES) {
      const b = backTransform(s);
      expect(b.position[2]).toBeLessThan(-0.3);
      expect(b.position[1]).toBeGreaterThan(0);
      const [x, y, z] = tailOutfitPosition(s);
      expect(z).toBeLessThan(-0.25);
      expect(y).toBeLessThan(-0.1);
      expect(Math.hypot(x, y + 0.1, z + 0.3)).toBeGreaterThan(0.05);
    }
    expect(backTransform('fox')).toEqual(backTransform('rabbit'));
  });
});
