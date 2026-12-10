import { describe, expect, it } from 'vitest';
import { getCollectible } from './items';
import { EMPTY_QUEST_STATE, QUESTS, getQuest, questInteraction, type QuestState } from './quests';
import { SHOP_KEEPER_ID } from './shop';
import { getVillager } from './villagers';

describe('주민 연속 퀘스트 정의', () => {
  it('보리 → 나루 → 포근이 → 포근이, 순서 1~4', () => {
    expect(QUESTS.map((q) => [q.order, q.id, q.giver])).toEqual([
      [1, 'gather_wildflowers', 'bori'],
      [2, 'gather_forest_materials', 'naru'],
      [3, 'sell_gathered_items', SHOP_KEEPER_ID],
      [4, 'purchase_home_furniture', SHOP_KEEPER_ID],
    ]);
    for (const q of QUESTS) expect(getVillager(q.giver), q.id).toBeTruthy();
  });

  it('목표와 보상: 들꽃 5 → 20 / 버섯 3·나뭇가지 3 → 30 / 판매 3 → 40 / 가구 1 → 50', () => {
    const view = QUESTS.map((q) => [q.objectives.map((o) => `${o.event}:${o.itemId ?? '*'}:${o.target}`), q.rewardCurrency]);
    expect(view).toEqual([
      [['gather:wildflower:5'], 20],
      [['gather:mushroom:3', 'gather:branch:3'], 30],
      [['sell:*:3'], 40],
      [['buy:*:1'], 50],
    ]);
    for (const q of QUESTS) for (const o of q.objectives) if (o.itemId) expect(getCollectible(o.itemId), o.itemId).toBeTruthy();
  });

  it('명세의 대사 예시가 들어 있다', () => {
    expect(getQuest('gather_wildflowers')!.intro[0]).toBe('안녕! 혹시 들꽃을 모아줄 수 있어? 숲을 예쁘게 꾸미고 싶거든!');
    expect(getQuest('gather_forest_materials')!.intro[0]).toBe('숲길을 산책하다 보면 버섯이랑 나뭇가지를 발견할 수 있어. 조금 모아줄래?');
    expect(getQuest('sell_gathered_items')!.intro[0]).toBe('모은 재료가 있으면 내 상점에서 팔아봐! 필요한 사람에게 좋은 물건이 될 거야.');
    expect(getQuest('purchase_home_furniture')!.intro[0]).toBe('도토리를 모았다면 새로운 가구를 하나 들여보는 건 어때? 집을 더 아늑하게 꾸며봐!');
    expect(getQuest('gather_wildflowers')!.afterClaim).toBe('도와줘서 고마워! 나루에게도 한번 가봐. 부탁할 일이 있을 거야.');
    expect(getQuest('gather_forest_materials')!.afterClaim).toBe('이번에는 포근이에게 가봐. 상점에서 할 수 있는 일이 있어.');
    expect(getQuest('sell_gathered_items')!.afterClaim).toBe('잘했어! 이번에는 새로운 가구를 하나 들여보는 게 어때?');
  });
});

describe('주민별 퀘스트 일 (대화창 버튼)', () => {
  const active = (questId: string, status: 'active' | 'ready_to_claim'): QuestState => ({
    current: { questId: questId as never, status, progress: {}, startedAt: 1, completedAt: null, claimedAt: null },
    completed: [],
    next: null,
  });

  it('처음엔 보리만 부탁을 준다', () => {
    expect(questInteraction(EMPTY_QUEST_STATE, 'bori')?.kind).toBe('offer');
    for (const v of ['naru', 'pogeun', 'momo', 'gomdol', 'yeoul']) expect(questInteraction(EMPTY_QUEST_STATE, v)).toBeNull();
  });

  it('진행 중이면 준 주민에게만 진행 상황, 다 모으면 보고. 다른 주민은 아무 일 없음', () => {
    expect(questInteraction(active('gather_forest_materials', 'active'), 'naru')?.kind).toBe('progress');
    expect(questInteraction(active('gather_forest_materials', 'ready_to_claim'), 'naru')?.kind).toBe('claim');
    expect(questInteraction(active('gather_forest_materials', 'ready_to_claim'), 'bori')).toBeNull();
    expect(questInteraction(active('gather_forest_materials', 'active'), 'pogeun')).toBeNull();
  });

  it('상태를 아직 못 받았거나 모두 끝냈으면 아무 일 없음', () => {
    expect(questInteraction(null, 'bori')).toBeNull();
    const done: QuestState = { current: null, completed: QUESTS.map((q) => q.id), next: null };
    for (const v of ['bori', 'naru', 'pogeun']) expect(questInteraction(done, v)).toBeNull();
  });
});
