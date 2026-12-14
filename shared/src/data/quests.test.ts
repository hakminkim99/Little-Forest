import { describe, expect, it } from 'vitest';
import { getCollectible } from './items';
import { EMPTY_QUEST_STATE, QUESTS, fillQuestName, getQuest, questInteraction, type QuestState } from './quests';
import { SHOP_KEEPER_ID } from './shop';
import { getVillager } from './villagers';

describe('주민 연속 퀘스트 정의', () => {
  it('보리 → 나루 → 포근이 → 포근이 → (업데이트 2) 모모 → 여울 → 곰돌 → 모모 → 여울 → 곰돌 → (업데이트 6-3B) 망고 → 루루 → 호두 → 코코, 순서 1~14', () => {
    expect(QUESTS.map((q) => [q.order, q.id, q.giver])).toEqual([
      [1, 'gather_wildflowers', 'bori'],
      [2, 'gather_forest_materials', 'naru'],
      [3, 'sell_gathered_items', SHOP_KEEPER_ID],
      [4, 'purchase_home_furniture', SHOP_KEEPER_ID],
      [5, 'momo_flower_bouquet', 'momo'],
      [6, 'yeoul_pond_catch', 'yeoul'],
      [7, 'gomdol_wood_bundle', 'gomdol'],
      [8, 'momo_fountain_wish', 'momo'],
      [9, 'yeoul_shiny_stones', 'yeoul'],
      [10, 'gomdol_golden_gift', 'gomdol'],
      [11, 'mango_fruit_basket', 'mango'],
      [12, 'lulu_delivery_flowers', 'lulu'],
      [13, 'hodu_brave_miner', 'hodu'],
      [14, 'coco_old_wish', 'coco'],
    ]);
    for (const q of QUESTS) expect(getVillager(q.giver), q.id).toBeTruthy();
  });

  it('목표와 보상: 들꽃 5 → 20 / 버섯 3·나뭇가지 3 → 30 / 판매 3 → 40 / 가구 1 → 50 / (업데이트 2) 표 그대로', () => {
    const view = QUESTS.map((q) => [q.objectives.map((o) => `${o.event}:${o.itemId ?? '*'}:${o.target}`), q.rewardCurrency]);
    expect(view).toEqual([
      [['gather:wildflower:5'], 20],
      [['gather:mushroom:3', 'gather:branch:3'], 30],
      [['sell:*:3'], 40],
      [['buy:*:1'], 50],
      [['gather:tulip:3', 'gather:daisy:3'], 40],
      [['fish:*:3'], 45],
      [['gather:branch:20'], 50],
      [['wish:*:3'], 40],
      [['gather:copper_ore:5', 'gather:iron_ore:3'], 60],
      [['gather:gold_ore:1'], 80],
      [['gather:apple:3', 'gather:raspberry:3'], 45],
      [['gather:cosmos:3', 'gather:wildflower:3'], 45],
      [['gather:iron_ore:3'], 60],
      [['wish:*:2'], 50],
    ]);
    // 목표 id 는 퀘스트 안에서 겹치지 않는다
    for (const q of QUESTS) expect(new Set(q.objectives.map((o) => o.id)).size, q.id).toBe(q.objectives.length);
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

  it('업데이트 2: 지시서의 대사 예시가 들어 있고, 앞 퀘스트의 끝인사가 다음 주민을 안내한다', () => {
    expect(getQuest('momo_flower_bouquet')!.intro[0]).toBe('{name} 님! 이번 주에 마을 친구 생일이 있대요!');
    expect(getQuest('yeoul_pond_catch')!.inProgress).toBe('찌가 쑥 들어가면 바로 당겨! 늦으면 도망가!');
    expect(getQuest('gomdol_wood_bundle')!.intro[2]).toBe('걱정 마렴~ 나무는 시간이 지나면 다시 자라니까~');
    expect(getQuest('gomdol_wood_bundle')!.afterClaim).toBe('모모가 광장 분수 얘기를 하던데~ 들어 보렴~');
    const names: Record<string, string> = { momo: '모모', yeoul: '여울', gomdol: '곰돌', mango: '망고', lulu: '루루', hodu: '호두', coco: '코코' };
    // 업데이트 6-3B: 10번 곰돌의 끝인사부터 11~13번까지도 다음 주민(망고 → 루루 → 호두 → 코코)을 안내한다
    for (const q of QUESTS.filter((x) => x.order >= 4 && x.order < QUESTS.length)) {
      const next = QUESTS.find((x) => x.order === q.order + 1)!;
      expect(q.afterClaim, q.id).toContain(names[next.giver]);
    }
    // 곰돌의 대사는 느긋한 "~" 말투
    for (const q of QUESTS.filter((x) => x.giver === 'gomdol')) for (const l of [...q.intro, q.inProgress, q.readyLine]) expect(l, l).toMatch(/~[?!]?$/);
  });
});

describe('새 주민 퀘스트 대사 (업데이트 6-3B)', () => {
  it('주민 말투가 살아 있고, 마지막 퀘스트는 마무리 인사로 끝난다', () => {
    const lines = (id: string) => { const q = getQuest(id)!; return [...q.intro, q.inProgress, q.readyLine, q.afterClaim].join(' '); };
    expect(lines('mango_fruit_basket')).toMatch(/우끼/);
    expect(lines('lulu_delivery_flowers')).toMatch(/통!/);
    expect(lines('hodu_brave_miner')).toMatch(/다구/);
    expect(lines('coco_old_wish')).toMatch(/지요|렴/);
    expect(getQuest('gomdol_golden_gift')!.afterClaim).toContain('망고');
    expect(getQuest('coco_old_wish')!.afterClaim).toContain('모두');
    for (const q of QUESTS.filter((x) => x.order >= 11)) for (const l of [...q.intro, q.inProgress, q.readyLine, q.afterClaim]) expect(l.trim().length, q.id).toBeGreaterThan(0);
  });
});

describe('대사 속 이름 (업데이트 2)', () => {
  it('{name} 을 내 이름으로, 이름을 모르면 "친구"로 바꾼다', () => {
    const line = getQuest('momo_flower_bouquet')!.intro[0];
    expect(fillQuestName(line, '숲지기')).toBe('숲지기 님! 이번 주에 마을 친구 생일이 있대요!');
    expect(fillQuestName(line, '')).toBe('친구 님! 이번 주에 마을 친구 생일이 있대요!');
    expect(fillQuestName('그냥 대사', '숲지기')).toBe('그냥 대사');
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
    for (const v of ['bori', 'naru', 'pogeun', 'momo', 'yeoul', 'gomdol']) expect(questInteraction(done, v)).toBeNull();
  });

  it('업데이트 2: 4번까지 끝내면 다음 부탁은 모모만 준다', () => {
    const s: QuestState = { current: null, completed: QUESTS.filter((q) => q.order <= 4).map((q) => q.id), next: 'momo_flower_bouquet' };
    expect(questInteraction(s, 'momo')).toMatchObject({ kind: 'offer', quest: { id: 'momo_flower_bouquet' } });
    for (const v of ['bori', 'naru', 'pogeun', 'yeoul', 'gomdol']) expect(questInteraction(s, v)).toBeNull();
  });
});
