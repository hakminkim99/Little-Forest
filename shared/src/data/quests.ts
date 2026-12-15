/**
 * Stage 5-4: 주민이 차례대로 주는 개인 연속 퀘스트 (보리 → 나루 → 포근이 → 포근이).
 * 업데이트 2: 그 뒤에 모모 → 여울 → 곰돌 → 모모 → 여울 → 곰돌 (order 5~10, 20261221000000_more_npc_quests.sql).
 * 업데이트 6-3B: 새 주민 망고 → 루루 → 호두 → 코코 (order 11~14, 20261223000000_new_villager_quests.sql).
 *
 * - 퀘스트는 플레이어마다 따로 진행된다 (마을 공유 아님). 한 번에 하나, 순서대로만.
 * - 진행도·완료·보상은 서버와 DB 가 정한다. 여기 있는 값은 DB 의 quest_defs / quest_objectives 와 같아야 한다
 *   (server/src/db/questRepo.test.ts 가 실제 마이그레이션을 실행해 비교한다).
 * - 클라이언트는 이 정의로 글자(제목·대사·목표 이름)만 보여 준다.
 */
import type { CollectibleId } from './items';
import type { VillagerId } from './villagers';

export type QuestId =
  | 'gather_wildflowers'
  | 'gather_forest_materials'
  | 'sell_gathered_items'
  | 'purchase_home_furniture'
  // 업데이트 2
  | 'momo_flower_bouquet'
  | 'yeoul_pond_catch'
  | 'gomdol_wood_bundle'
  | 'momo_fountain_wish'
  | 'yeoul_shiny_stones'
  | 'gomdol_golden_gift'
  // 업데이트 6-3B
  | 'mango_fruit_basket'
  | 'lulu_delivery_flowers'
  | 'hodu_brave_miner'
  | 'coco_old_wish';

/** 퀘스트 상태. not_started 는 DB 에 행이 없는 상태 */
export type QuestStatus = 'not_started' | 'active' | 'ready_to_claim' | 'completed';

/**
 * 진행을 세는 사건: 채집 성공(광석 캐기 포함) / 상점 판매 성공 / 가구 구매 성공
 * / 낚시 성공 (업데이트 2) / 분수에 동전 던지기 성공 (업데이트 2)
 */
export type QuestEventType = 'gather' | 'sell' | 'buy' | 'fish' | 'wish';

export interface QuestObjectiveDef {
  id: string;
  event: QuestEventType;
  /** 이 아이템만 센다. null 이면 그 사건의 모든 것 (판매: 모든 상품, 구매: 가구 전부, 낚시: 모든 물고기, 소원: 던진 동전) */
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
    afterClaim: '덕분에 숲이 한층 따뜻해졌어. 참, 모모가 부탁할 게 있다던데? 한번 가 봐!',
    objectives: [{ id: 'furniture', event: 'buy', itemId: null, target: 1, label: '가구 구매', emoji: '🛋️' }],
    rewardCurrency: 50,
  },
  // ───────────── 업데이트 2: 여울·모모·곰돌의 부탁 ─────────────
  {
    id: 'momo_flower_bouquet',
    order: 5,
    giver: 'momo',
    title: '알록달록 꽃다발',
    emoji: '💐',
    intro: ['{name} 님! 이번 주에 마을 친구 생일이 있대요!', '튤립이랑 데이지로 꽃다발을 만들고 싶은데, 3송이씩 모아 주실 수 있어요?'],
    inProgress: '꽃밭은 광장 남쪽에 있어요! 분홍·빨간 꽃이 튤립, 하얀·노란 꽃이 데이지예요!',
    readyLine: '와아, 꽃다발이 정말 예뻐요! 고마워요, 헤헤!',
    afterClaim: '여울이가 연못에서 뭔가 찾고 있던데… 한번 가 보세요!',
    objectives: [
      { id: 'tulip', event: 'gather', itemId: 'tulip', target: 3, label: '튤립', emoji: '🌷' },
      { id: 'daisy', event: 'gather', itemId: 'daisy', target: 3, label: '데이지', emoji: '🌼' },
    ],
    rewardCurrency: 40,
  },
  {
    id: 'yeoul_pond_catch',
    order: 6,
    giver: 'yeoul',
    title: '연못의 비밀 친구',
    emoji: '🎣',
    intro: ['쉿! 연못에 비밀 친구가 산대. 근데 나 혼자선 못 찾겠어!', '물고기 세 마리만 낚아 봐 줘. 그중에 비밀 친구가 있을지도? 헤헷!'],
    inProgress: '찌가 쑥 들어가면 바로 당겨! 늦으면 도망가!',
    readyLine: '우와, 세 마리나! 비밀 친구는… 음, 다음에 또 찾자! 헤헷.',
    afterClaim: '곰돌 아저씨가 겨울 준비한다고 하던데? 가 봐!',
    objectives: [{ id: 'fish', event: 'fish', itemId: null, target: 3, label: '물고기 낚기', emoji: '🐟' }],
    rewardCurrency: 45,
  },
  {
    id: 'gomdol_wood_bundle',
    order: 7,
    giver: 'gomdol',
    title: '장작 한 아름',
    emoji: '🪵',
    intro: [
      '음~ 곧 날이 쌀쌀해지겠구나~',
      '숲의 나무를 살살 베면 나뭇가지가 나온단다~ 스무 개만 모아 주겠니~?',
      '걱정 마렴~ 나무는 시간이 지나면 다시 자라니까~',
    ],
    inProgress: '천천히 해도 괜찮아~ 나무도 쉬어 가며 베는 거란다~',
    readyLine: '허허, 장작이 한 아름이구나~ 올겨울은 따뜻하겠어~',
    afterClaim: '모모가 광장 분수 얘기를 하던데~ 들어 보렴~',
    objectives: [{ id: 'branch', event: 'gather', itemId: 'branch', target: 20, label: '나뭇가지', emoji: '🪵' }],
    rewardCurrency: 50,
  },
  {
    id: 'momo_fountain_wish',
    order: 8,
    giver: 'momo',
    title: '분수에 소원 빌기',
    emoji: '⛲',
    intro: [
      '{name} 님, 그거 알아요? 광장 분수에 동전을 던지면 소원이 이루어진대요!',
      '집 안을 찾아보면 은색 동전이 있을 거예요. 세 번 빌어 봐요!',
    ],
    inProgress: '은색 동전은 마을 집 안에서 반짝이고 있어요! 주워서 분수 앞에서 던져 보세요!',
    readyLine: '세 번이나 빌었어요? 소원이 꼭 이루어질 거예요! 헤헤!',
    afterClaim: '여울이가 광산에서 반짝이는 걸 봤대요! 가서 물어보세요!',
    objectives: [{ id: 'wish', event: 'wish', itemId: null, target: 3, label: '분수에 동전 던지기', emoji: '🪙' }],
    rewardCurrency: 40,
  },
  {
    id: 'yeoul_shiny_stones',
    order: 9,
    giver: 'yeoul',
    title: '반짝반짝 보물찾기',
    emoji: '💎',
    intro: ['광산에 반짝이는 돌이 있대!', '구리 다섯 개, 철 세 개! 보물 상자 만들 거야, 비밀이다?'],
    inProgress: '광산은 주민 마을에서 서쪽으로 난 길 끝에 있어! 주황 점이 구리, 베이지색 점이 철이야!',
    readyLine: '와아, 반짝반짝해! 보물 상자 완성이다! 헤헷, 고마워!',
    afterClaim: '곰돌 아저씨가 금 얘기를 하던데? 꿀단지가 어쩌고… 가 봐!',
    objectives: [
      { id: 'copper', event: 'gather', itemId: 'copper_ore', target: 5, label: '구리 광석', emoji: '🟠' },
      { id: 'iron', event: 'gather', itemId: 'iron_ore', target: 3, label: '철 광석', emoji: '⚙️' },
    ],
    rewardCurrency: 60,
  },
  {
    id: 'gomdol_golden_gift',
    order: 10,
    giver: 'gomdol',
    title: '꿀단지에 어울리는 금',
    emoji: '🍯',
    intro: ['음~ 꿀단지 뚜껑을 금으로 꾸미면 얼마나 예쁠까~', '광산 깊은 곳에 금이 있다던데~ 하나만 캐다 주겠니~?'],
    inProgress: '노랗게 반짝이는 바위를 찾아보렴~ 광산 안쪽 깊은 곳에 있단다~',
    readyLine: '허허, 정말 금이구나~ 꿀단지가 반짝반짝 빛나겠어~',
    afterClaim: '덕분에 마을이 한층 풍성해졌구나~ 참, 망고가 과일 바구니를 들고 기다리던데~ 가 보렴~',
    objectives: [{ id: 'gold', event: 'gather', itemId: 'gold_ore', target: 1, label: '금 광석', emoji: '🟡' }],
    rewardCurrency: 80,
  },
  // ── 업데이트 6-3B: 새 주민 퀘스트 ──
  {
    id: 'mango_fruit_basket',
    order: 11,
    giver: 'mango',
    title: '과일 바구니',
    emoji: '🧺',
    intro: ['우끼끼! {name}, 딱 좋은 때 왔다!', '과일 바구니를 꽉 채워서 여울이한테 자랑하고 싶어! 사과 세 개랑 산딸기 세 개만 모아 줄래? 우끼!'],
    inProgress: '사과는 나무를 살살 흔들고, 산딸기는 덤불 속을 잘 봐! 우끼!',
    readyLine: '우끼끼끼! 바구니가 꽉 찼다! 이제 여울이도 깜짝 놀라겠지?',
    afterClaim: '고마워, 우끼! 아 맞다, 루루가 꽃 배달 준비로 바쁘던데? 가서 도와줘!',
    objectives: [
      { id: 'apple', event: 'gather', itemId: 'apple', target: 3, label: '사과', emoji: '🍎' },
      { id: 'raspberry', event: 'gather', itemId: 'raspberry', target: 3, label: '산딸기', emoji: '🍓' },
    ],
    rewardCurrency: 45,
  },
  {
    id: 'lulu_delivery_flowers',
    order: 12,
    giver: 'lulu',
    title: '꽃 배달 준비',
    emoji: '💐',
    intro: ['통! 통! {name}! 큰일! 꽃 배달 주문이 밀렸어!', '코스모스 세 송이, 들꽃 세 다발! 모아 주면 바로 배달 출발! 통!'],
    inProgress: '코스모스는 꽃밭! 들꽃은 마을 바깥 풀밭! 통통!',
    readyLine: '통! 꽃 다 모였다! 배달 준비 끝! 최고야!',
    afterClaim: '배달 완료! 통! 그런데 호두가 광산 앞에서 망설이던데? 가 봐!',
    objectives: [
      { id: 'cosmos', event: 'gather', itemId: 'cosmos', target: 3, label: '코스모스', emoji: '🪻' },
      { id: 'wildflower', event: 'gather', itemId: 'wildflower', target: 3, label: '들꽃', emoji: '💐' },
    ],
    rewardCurrency: 45,
  },
  {
    id: 'hodu_brave_miner',
    order: 13,
    giver: 'hodu',
    title: '용감한 광부',
    emoji: '⛏️',
    intro: ['어흥! …사, 사실 부탁이 있다구.', '광산에서 철 광석을 캐 오면… 내가 용감하다는 증거로 삼고 싶다구! 철 광석 세 개만 부탁한다구!'],
    inProgress: '회색으로 묵직한 바위를 캐면 철 광석이 나온다구. 조, 조심하라구!',
    readyLine: '우와… 진짜 철 광석이다구! {name}, 너 정말 용감하다구!',
    afterClaim: '고맙다구! 코코 할머니가 분수 앞에서 옛 소원 이야기를 하시던데… 들어 보라구!',
    objectives: [{ id: 'iron', event: 'gather', itemId: 'iron_ore', target: 3, label: '철 광석', emoji: '⚙️' }],
    rewardCurrency: 60,
  },
  {
    id: 'coco_old_wish',
    order: 14,
    giver: 'coco',
    title: '옛 소원 다시 빌기',
    emoji: '⛲',
    intro: ['어서 오렴, {name}. 아주 옛날, 분수가 처음 생기던 날 빌었던 소원이 있지요.', '이 늙은 코끼리 대신 분수에 동전을 두 번 던져 주겠니? 마을이 오래오래 평화롭기를 빌어 주렴.'],
    inProgress: '은색 동전은 집 안 어딘가에서 반짝인단다. 찾으면 광장 분수에 던져 주렴.',
    readyLine: '물소리가 참 맑구나… 소원이 잘 닿았을 거란다. 고맙지요.',
    afterClaim: '이제 마을의 부탁을 모두 들어주었구나. 네 덕분에 이 마을이 더 따뜻해졌단다. 앞으로도 자주 들르렴.',
    objectives: [{ id: 'wish', event: 'wish', itemId: null, target: 2, label: '분수에 동전 던지기', emoji: '🪙' }],
    rewardCurrency: 50,
  },
];

export const QUEST_IDS = QUESTS.map((q) => q.id);

/** 퀘스트 대사의 {name} 을 내 이름으로 (이름을 아직 모르면 "친구") */
export function fillQuestName(line: string, name: string): string {
  return line.replaceAll('{name}', name.trim() || '친구');
}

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
