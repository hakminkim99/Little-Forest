import { describe, expect, it } from 'vitest';
import { levelOf } from './affinity';
import { AFFINITY_LEVELS, affinityLevel, affinityProgress, heartsText } from './petCare';
import { getTitleDef, isCollectableRewardId, isCollectionRewardId, titleLabel } from './collectionRewards';
import { getCollectible } from './items';
import {
  FRIEND_GIFTS,
  FRIEND_LEVELS,
  FRIEND_TITLES,
  VILLAGER_FAVORITES,
  friendHearts,
  friendLevel,
  friendLevelReward,
  friendProgress,
  isVillagerFavorite,
  isVillagerGiftItem,
} from './villagerFriendship';
import { FRIEND_TALK, friendGiftLine } from './villagerFriendTalk';
import { VILLAGER_IDS, VILLAGERS, pickDialogue, topicCount, type DialogueContext } from './villagers';

describe('친밀도 단계 (업데이트 26-B)', () => {
  it('경계에서 정확히 오른다', () => {
    FRIEND_LEVELS.forEach((p, i) => {
      expect(friendLevel(p)).toBe(i + 1);
      if (i > 0) expect(friendLevel(p - 1)).toBe(i);
    });
    expect(friendProgress(20)).toEqual({ level: 2, current: 5, needed: 30, ratio: 5 / 30 });
    expect(friendProgress(999)).toEqual({ level: 5, current: 799, needed: null, ratio: 1 });
    expect(friendHearts(2)).toBe('♥♥♡♡♡');
  });

  it('반려동물 친밀도는 전과 같다 (계산만 같이 쓴다)', () => {
    expect([0, 19, 20, 59, 60, 149, 150, 299, 300, 5000].map(affinityLevel)).toEqual([1, 1, 2, 2, 3, 3, 4, 4, 5, 5]);
    expect(affinityProgress(30)).toEqual({ level: 2, current: 10, needed: 40, ratio: 0.25 });
    expect(affinityProgress(300)).toEqual({ level: 5, current: 0, needed: null, ratio: 1 });
    expect([0, 3, 9].map(heartsText)).toEqual(['♥♡♡♡♡', '♥♥♥♡♡', '♥♥♥♥♥']);
    expect(levelOf(AFFINITY_LEVELS, 60)).toBe(3);
  });
});

describe('선물과 보상', () => {
  it('주민마다 좋아하는 것 3~4가지, 모두 줄 수 있는 것', () => {
    for (const id of VILLAGER_IDS) {
      const list = VILLAGER_FAVORITES[id];
      expect(list.length, id).toBeGreaterThanOrEqual(3);
      expect(list.length, id).toBeLessThanOrEqual(4);
      expect(new Set(list).size, id).toBe(list.length);
      for (const item of list) expect(isVillagerGiftItem(item), `${id} ${item}`).toBe(true);
      for (const g of FRIEND_GIFTS[id]) expect(getCollectible(g.itemId), `${id} ${g.itemId}`).toBeDefined();
    }
    expect(isVillagerFavorite('momo', 'tulip')).toBe(true);
    expect(isVillagerFavorite('momo', 'stone')).toBe(false);
  });

  it('은색 동전·다이아몬드·장식물·도토리는 줄 수 없다', () => {
    for (const item of ['silver_coin', 'diamond', 'flower_pot', 'acorn', 'copper_watering_can', 3, null]) expect(isVillagerGiftItem(item)).toBe(false);
  });

  it('♥3 물건 · ♥5 칭호와 도토리 50, ♥2·♥4 는 대사', () => {
    expect(friendLevelReward('mango', 3)).toEqual({ reward: { items: [{ itemId: 'apple', quantity: 5 }], currency: 0 }, titleId: null });
    expect(friendLevelReward('mango', 5)).toEqual({ reward: { items: [], currency: 50 }, titleId: 'friend_mango' });
    for (const level of [1, 2, 4]) expect(friendLevelReward('mango', level)).toEqual({ reward: null, titleId: null });
  });

  it('칭호는 주민마다 하나. 달 수 있지만 도감으로 받는 보상은 아니다', () => {
    expect(FRIEND_TITLES.map((t) => t.villagerId).sort()).toEqual([...VILLAGER_IDS].sort());
    expect(new Set(FRIEND_TITLES.map((t) => t.title)).size).toBe(12);
    for (const t of FRIEND_TITLES) {
      expect(isCollectionRewardId(t.id)).toBe(true);
      expect(isCollectableRewardId(t.id)).toBe(false);
      expect(getTitleDef(t.id)?.title).toBe(t.title);
    }
    expect(titleLabel('friend_momo')).toBe('🐰 모모의 단짝');
  });
});

describe('친해진 주민의 대사', () => {
  const base: DialogueContext = { visits: 3, sinceLastTalkMs: null, hour: 14, playerName: '숲지기', progress: { inventory: [] }, gotRefill: false, random: () => 0.99999 };
  const fill = (l: string) => l.replaceAll('{name}', '숲지기');

  it('주민마다 인사 2~3개 · 속 이야기 2~3줄, 이름 뒤 조사 없음', () => {
    for (const { id } of VILLAGERS) {
      const t = FRIEND_TALK[id];
      for (const list of [t.greets, t.story]) {
        expect(list.length, id).toBeGreaterThanOrEqual(2);
        expect(list.length, id).toBeLessThanOrEqual(3);
      }
      for (const l of [...t.greets, ...t.story, t.present, t.love, t.ok]) {
        expect(l.trim().length, id).toBeGreaterThan(0);
        expect(l, id).not.toMatch(/\{name\}(이|가|을|를|은|는|과|와)[^a-zA-Z가-힣]?/u);
      }
      expect(friendGiftLine(id, true, '숲지기')).not.toContain('{name}');
    }
  });

  it('♥1 이면 친밀도가 없던 때와 똑같다', () => {
    for (const id of VILLAGER_IDS) {
      for (let visits = 0; visits < 12; visits++) {
        for (const since of [null, 1000]) {
          const ctx = { ...base, visits, sinceLastTalkMs: since };
          expect(pickDialogue(id, { ...ctx, friendLevel: 1, newFriendLevels: [] })).toEqual(pickDialogue(id, ctx));
        }
      }
    }
  });

  it('♥2 부터 친한 인사, ♥4 부터 속 이야기가 섞인다', () => {
    for (const id of VILLAGER_IDS) {
      const greets = FRIEND_TALK[id].greets.map(fill);
      expect(greets).toContain(pickDialogue(id, { ...base, friendLevel: 2 })[0]);
      expect(greets).not.toContain(pickDialogue(id, { ...base, friendLevel: 1 })[0]);
      const visits = topicCount(id) + 1; // 이야깃거리 맨 끝 = 속 이야기
      expect(pickDialogue(id, { ...base, visits, friendLevel: 4 })).toContain(fill(FRIEND_TALK[id].story[0]));
      expect(pickDialogue(id, { ...base, visits, friendLevel: 3 })).not.toContain(fill(FRIEND_TALK[id].story[0]));
    }
  });

  it('새 단계 보상을 받은 대화에서는 바로 들려준다 (방금 이야기했더라도, 한꺼번에 받아도)', () => {
    for (const since of [null, 1000]) {
      const lines = pickDialogue('hodu', { ...base, sinceLastTalkMs: since, friendLevel: 5, newFriendLevels: [2, 3, 4, 5] });
      const t = FRIEND_TALK.hodu;
      expect(t.greets.map(fill)).toContain(lines[0]);
      for (const l of t.story) expect(lines).toContain(fill(l));
      expect(lines.filter((l) => l === fill(t.present))).toHaveLength(1);
    }
  });
});
