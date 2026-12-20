import { describe, expect, it } from 'vitest';
import { COLLECTION_REWARDS, SPECIAL_TITLES, collectionRewardProgress, getCollectionReward, getTitleDef, isCollectableRewardId, isCollectionRewardId, titleLabel } from './collectionRewards';
import { COLLECTIBLES, getCollectible } from './items';

describe('업데이트 20-C: 특별 칭호', () => {
  it('숨바꼭질 꿈나무는 칭호 이름은 있지만 도감 보상 목록에는 없다', () => {
    expect(SPECIAL_TITLES.map((t) => t.id)).toEqual(['hide_seek_dreamer']);
    expect(COLLECTION_REWARDS.map((r) => r.id)).not.toContain('hide_seek_dreamer');
    expect(isCollectionRewardId('hide_seek_dreamer')).toBe(true);
    expect(isCollectableRewardId('hide_seek_dreamer')).toBe(false);
    expect(getCollectionReward('hide_seek_dreamer')).toBeUndefined();
    expect(getTitleDef('hide_seek_dreamer')?.title).toBe('숨바꼭질 꿈나무');
    expect(titleLabel('hide_seek_dreamer')).toBe('🙈 숨바꼭질 꿈나무');
  });
});

describe('업데이트 10: 도감 보상과 칭호', () => {
  it('보상 9개, id 는 겹치지 않고 DB 형식(영문 소문자·숫자·_)에 맞다', () => {
    expect(COLLECTION_REWARDS).toHaveLength(9);
    const ids = COLLECTION_REWARDS.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9_]{1,40}$/);
    for (const r of COLLECTION_REWARDS) {
      expect(r.acorns).toBeLessThanOrEqual(1000);
      expect(r.coins).toBeLessThanOrEqual(99);
      expect(r.title.length).toBeGreaterThan(0);
    }
  });

  it('묶음 보상은 그 분류의 아이템 전부, 전설은 도감 전부', () => {
    const cat = (id: string) => getCollectionReward(id)!.items!.map((i) => getCollectible(i)!.category);
    expect(new Set(cat('flower_fairy'))).toEqual(new Set(['flower']));
    expect(getCollectionReward('flower_fairy')!.needCount).toBe(5);
    expect(getCollectionReward('pond_friend')!.needCount).toBe(3);
    expect(getCollectionReward('shiny_miner')!.needCount).toBe(6);
    // 업데이트 20-B: 새 요리 3종 → 요리 11종, 업데이트 22-B: 채소 요리 3종 → 14종
    expect(getCollectionReward('forest_chef')!.needCount).toBe(14);
    expect(getCollectionReward('forest_legend')!.needCount).toBe(COLLECTIBLES.length);
    // 업데이트 22-B: 채소 4 · 채소 씨앗 4 · 채소 요리 3 → 58
    expect(COLLECTIBLES.length).toBe(58);
    for (const r of COLLECTION_REWARDS) if (r.items) expect(r.items.length, r.id).toBe(r.needCount);
  });

  it('진행도 (아무 종류 / 묶음)', () => {
    const sprout = getCollectionReward('sprout_collector')!;
    expect(collectionRewardProgress(sprout, ['clover', 'daisy'])).toEqual({ have: 2, need: 5, done: false });
    expect(collectionRewardProgress(sprout, ['a', 'b', 'c', 'd', 'e', 'f'])).toEqual({ have: 5, need: 5, done: true });
    const pond = getCollectionReward('pond_friend')!;
    expect(collectionRewardProgress(pond, ['minnow', 'daisy', 'koi'])).toEqual({ have: 2, need: 3, done: false });
    expect(collectionRewardProgress(pond, ['minnow', 'crucian', 'koi']).done).toBe(true);
  });

  it('칭호 글자', () => {
    expect(titleLabel('sprout_collector')).toBe('🌱 새싹 수집가');
    expect(titleLabel('')).toBe('');
    expect(titleLabel('nope')).toBe('');
    expect(isCollectionRewardId('forest_chef')).toBe(true);
    expect(isCollectionRewardId('constructor')).toBe(false);
  });
});
