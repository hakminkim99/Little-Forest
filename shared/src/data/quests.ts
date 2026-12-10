/**
 * Stage 5-4: 주민이 차례대로 주는 개인 연속 퀘스트 (보리 → 나루 → 포근이 → 포근이).
 *
 * - 퀘스트는 플레이어마다 따로 진행된다 (마을 공유 아님). 한 번에 하나, 순서대로만.
 * - 진행도·완료·보상은 서버와 DB 가 정한다. 여기 있는 값은 DB 의 quest_defs / quest_objectives 와 같아야 한다
 *   (server/src/db/questRepo.test.ts 가 실제 마이그레이션을 실행해 비교한다).
 * - 클라이언트는 이 정의로 글자(제목·대사·목표 이름)만 보여 준다.
 */
import type { CollectibleId } from './items';
import type { VillagerId } from './villagers';

export type QuestId = 'gather_wildflowers' | 'gather_forest_materials' | 'sell_gathered_items' | 'purchase_home_furniture';

/** 퀘스트 상태. not_started 는 DB 에 행이 없는 상태 */
export type QuestStatus = 'not_started' | 'active' | 'ready_to_claim' | 'completed';

/** 진행을 세는 사건: 채집 성공 / 상점 판매 성공 / 가구 구매 성공 */
export type QuestEventType = 'gather' | 'sell' | 'buy';

export interface QuestObjectiveDef {
  id: string;
  event: QuestEventType;
  /** 이 아이템만 센다. null 이면 그 사건의 모든 상품 (판매: 채집물 3종, 구매: 가구 전부) */
  itemId: CollectibleId | null;
  target: number;
  label: string;
  emoji: string;
}

export interface QuestDef {
  id: QuestId;
  /** 1부터. 이전 순서의 보상을 받아야 열린다 */
  order: number;
  giver: VillagerId;
  title: string;
  emoji: string;
  /** 수락 전에 주는 부탁 */
  intro: string[];
  /** 진행 중에 말을 걸면 */
  inProgress: string;
  /** 목표를 다 채우고 돌아왔을 때 */
  readyLine: string;
  /** 보상을 받은 뒤 (다음 사람 안내) */
  afterClaim: string;
  objectives: QuestObjectiveDef[];
  /** 보상 도토리 */
  rewardCurrency: number;
}

export const QUESTS: readonly QuestDef[] = [
  {
    id: 'gather_wildflowers',
    order: 1,
    giver: 'bori',
    title: '들꽃 모으기',
    emoji: '🌼',
    intro: ['안녕! 혹시 들꽃을 모아줄 수 있어? 숲을 예쁘게 꾸미고 싶거든!', '숲 바닥에 핀 들꽃을 5송이만 따다 줘.'],
    inProgress: '들꽃은 숲 바닥 여기저기에 피어 있어. 천천히 모아 와!',
    readyLine: '와, 들꽃을 이렇게나! 정말 고마워!',
    afterClaim: '도와줘서 고마워! 나루에게도 한번 가봐. 부탁할 일이 있을 거야.',
    objectives: [{ id: 'wildflower', event: 'gather', itemId: 'wildflower', target: 5, label: '들꽃', emoji: '🌼' }],
    rewardCurrency: 20,
  },
  {
    id: 'gather_forest_materials',
    order: 2,
    giver: 'naru',
    title: '숲 재료 모으기',
    emoji: '🍄',
    intro: ['숲길을 산책하다 보면 버섯이랑 나뭇가지를 발견할 수 있어. 조금 모아줄래?', '버섯 3개, 나뭇가지 3개면 충분해.'],
    inProgress: '버섯이랑 나뭇가지는 나무 그늘 아래를 잘 살펴봐.',
    readyLine: '버섯도 나뭇가지도 다 모았구나! 고마워.',
    afterClaim: '이번에는 포근이에게 가봐. 상점에서 할 수 있는 일이 있어.',
    objectives: [
      { id: 'mushroom', event: 'gather', itemId: 'mushroom', target: 3, label: '버섯', emoji: '🍄' },
      { id: 'branch', event: 'gather', itemId: 'branch', target: 3, label: '나뭇가지', emoji: '🪵' },
    ],
    rewardCurrency: 30,
  },
  {
    id: 'sell_gathered_items',
    order: 3,
    giver: 'pogeun',
    title: '상점 첫 판매',
    emoji: '🌰',
    intro: ['모은 재료가 있으면 내 상점에서 팔아봐! 필요한 사람에게 좋은 물건이 될 거야.', '들꽃·버섯·나뭇가지 중에서 모두 3개를 팔면 돼.'],
    inProgress: '상점에서 채집물을 팔면 돼. 종류는 섞여도 괜찮아!',
    readyLine: '첫 장사 성공이야! 잘했어.',
    afterClaim: '잘했어! 이번에는 새로운 가구를 하나 들여보는 게 어때?',
    objectives: [{ id: 'sold', event: 'sell', itemId: null, target: 3, label: '채집물 판매', emoji: '🧺' }],
    rewardCurrency: 40,
  },
  {
    id: 'purchase_home_furniture',
    order: 4,
    giver: 'pogeun',
    title: '새로운 가구 들이기',
    emoji: '🛋️',
    intro: ['도토리를 모았다면 새로운 가구를 하나 들여보는 건 어때? 집을 더 아늑하게 꾸며봐!', '내 상점에서 가구를 하나 사 보자.'],
    inProgress: '상점의 "가구 구매"에서 마음에 드는 걸 골라 봐.',
    readyLine: '새 가구가 생겼구나! 집이 더 포근해지겠다.',
    afterClaim: '덕분에 숲이 한층 따뜻해졌어. 앞으로도 자주 놀러 와!',
    objectives: [{ id: 'furniture', event: 'buy', itemId: null, target: 1, label: '가구 구매', emoji: '🛋️' }],
    rewardCurrency: 50,
  },
];

export const QUEST_IDS = QUESTS.map((q) => q.id);

export function getQuest(id: string): QuestDef | undefined {
  return QUESTS.find((q) => q.id === id);
}

/** 플레이어 한 사람의 퀘스트 하나 (서버가 DB 에서 읽어 보낸 값) */
export interface PlayerQuest {
  questId: QuestId;
  status: Exclude<QuestStatus, 'not_started'>;
  /** 목표 id → 지금까지 센 수 (목표 수를 넘지 않는다) */
  progress: Record<string, number>;
  startedAt: number;
  completedAt: number | null;
  claimedAt: number | null;
}

/** 서버가 보내는 내 퀘스트 상태 (나에게만) */
export interface QuestState {
  /** 지금 진행 중이거나 보상을 기다리는 퀘스트 (없으면 null) */
  current: PlayerQuest | null;
  /** 보상까지 받은 퀘스트 id (순서대로) */
  completed: QuestId[];
  /** 다음에 시작할 수 있는 퀘스트 (진행 중인 게 있거나 모두 끝났으면 null) */
  next: QuestId | null;
}

export const EMPTY_QUEST_STATE: QuestState = { current: null, completed: [], next: 'gather_wildflowers' };

/** 이 주민과 지금 할 수 있는 퀘스트 일 (대화창 버튼용) */
export type QuestInteraction =
  | { kind: 'offer'; quest: QuestDef }
  | { kind: 'progress'; quest: QuestDef; current: PlayerQuest }
  | { kind: 'claim'; quest: QuestDef; current: PlayerQuest }
  | null;

export function questInteraction(state: QuestState | null, villagerId: string): QuestInteraction {
  if (!state) return null;
  if (state.current) {
    const q = getQuest(state.current.questId);
    if (!q || q.giver !== villagerId) return null;
    return state.current.status === 'ready_to_claim' ? { kind: 'claim', quest: q, current: state.current } : { kind: 'progress', quest: q, current: state.current };
  }
  const next = state.next ? getQuest(state.next) : undefined;
  return next && next.giver === villagerId ? { kind: 'offer', quest: next } : null;
}
