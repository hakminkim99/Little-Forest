import { describe, expect, it } from 'vitest';
import { cropWords, ownedSeeds, plantChoice, plotActionLabel, plotNameTag, seedSeasonText } from './gardenSeeds';

describe('텃밭 씨앗 고르기 (업데이트 8-4)', () => {
  it('가방의 텃밭 씨앗만, 표 순서대로', () => {
    const seeds = ownedSeeds([
      { itemId: 'lemon_seed', quantity: 2 },
      { itemId: 'apple', quantity: 3 },
      { itemId: 'flower_seed', quantity: 1 },
    ]);
    expect(seeds.map((s) => [s.seedId, s.count])).toEqual([
      ['flower_seed', 1],
      ['lemon_seed', 2],
    ]);
    expect(seeds[1].name).toBe('레몬 씨앗');
  });
  it('없으면 안내, 한 종류면 바로 심기, 여러 종류면 고르는 창', () => {
    expect(plantChoice([])).toEqual({ kind: 'none' });
    const one = ownedSeeds([{ itemId: 'peach_seed', quantity: 4 }]);
    expect(plantChoice(one)).toMatchObject({ kind: 'direct', seed: { seedId: 'peach_seed', count: 4 } });
    const two = ownedSeeds([
      { itemId: 'peach_seed', quantity: 1 },
      { itemId: 'flower_seed', quantity: 1 },
    ]);
    expect(plantChoice(two)).toMatchObject({ kind: 'pick' });
  });
  it('작물별 문구: 해바라기는 지금과 같고, 복숭아·레몬은 나무·열매', () => {
    expect(cropWords('sunflower')).toEqual({ crop: '해바라기', seed: '꽃씨', tree: false, look: 'flower', emoji: '🌻' });
    expect(cropWords('peach')).toMatchObject({ crop: '복숭아', tree: true });
    expect(plotActionLabel('sunflower', 'seed', '내', true)).toBe('내 꽃씨에 물 주기');
    expect(plotActionLabel('sunflower', 'bloom', '내', true)).toBe('활짝 핀 해바라기 거두기');
    expect(plotActionLabel('sunflower', 'growingBloom', '내', true)).toBe('내 꽃이 자라는 중이에요');
    expect(plotActionLabel('peach', 'seed', '내', true)).toBe('내 복숭아 씨앗에 물 주기');
    expect(plotActionLabel('lemon', 'growingBloom', '모모의', false)).toBe('모모의 레몬 나무가 자라는 중이에요');
    expect(plotActionLabel('peach', 'bloom', '내', true)).toBe('복숭아 따기');
    expect(plotActionLabel('lemon', 'bloom', '모모의', false)).toBe('모모의 레몬 나무 구경하기');
  });
  it('업데이트 22-B: 채소 문구 (씨앗 이름·자라는 중·거두기)', () => {
    expect(cropWords('pumpkin')).toMatchObject({ crop: '호박', look: 'vine', tree: false, emoji: '🎃' });
    expect(plotActionLabel('carrot', 'seed', '내', true)).toBe('내 당근 씨앗에 물 주기');
    expect(plotActionLabel('carrot', 'growingBloom', '모모의', false)).toBe('모모의 당근이 자라는 중이에요');
    expect(plotActionLabel('tomato', 'growingSprout', '내', true)).toBe('내 토마토가 자라는 중이에요');
    expect(plotActionLabel('cabbage', 'bloom', '내', true)).toBe('🥬 배추 거두기');
    expect(plotActionLabel('pumpkin', 'bloom', '모모의', false)).toBe('모모의 호박 구경하기');
  });
  it('업데이트 22-B: 씨앗 창 제철 표시와 텃밭 칸 이름표', () => {
    expect(seedSeasonText('carrot_seed', 'spring')).toBe('🌸 지금 제철!');
    expect(seedSeasonText('carrot_seed', 'winter')).toBe('제철: 🌸 봄');
    expect(seedSeasonText('flower_seed', 'spring')).toBe('');
    expect(plotNameTag('carrot', '모모', 1, false)).toBe('🥕 모모의 당근 · 물 1/2');
    expect(plotNameTag('carrot', '모모', 2, true)).toBe('🥕 모모의 당근 · 다 자랐어요');
    expect(plotNameTag('sunflower', '', 0, false)).toBe('🌻 해바라기 · 물 0/2');
  });
});
