/**
 * 동물 주민 (8단계) — 성격·말투·사는 곳·대사.
 * 대사 고르기(pickDialogue)도 여기 있다. 서버가 DB 의 "만난 횟수"와 상황을 넣어 대사를 고르고,
 * 클라이언트는 받은 대사를 보여 주기만 한다.
 *
 * - 모모(토끼): 밝고 친절함, 존댓말에 느낌표가 많다
 * - 곰돌(곰): 느긋하고 따뜻함, 말끝을 길게 늘인다
 * - 여울(여우): 장난스럽고 호기심 많음, 질문이 많고 비밀 이야기를 좋아한다
 * - 나루(고양이, Stage 5-2): 마을 안내·대화 담당. 다정한 반말로 숲 구경을 권한다
 * - 보리(다람쥐, Stage 5-2): 모으기를 좋아하는 다람쥐. 나중에 퀘스트를 줄 예정 (지금은 대화만)
 * - 포근이(너구리, Stage 5-3): 도토리 상점 주인. 대화가 끝나면 상점을 열 수 있다 (shop.ts)
 * - 업데이트 6-3A: 호두(호랑이, 씩씩한 척하는 겁쟁이 "~다구!"), 코코(코끼리, 옛이야기 할머니 "~지요, ~하렴"),
 *   루루(캥거루, 통통 튀는 배달부 "통! 통!"), 망고(원숭이, 과일 좋아하는 장난꾸러기 "우끼끼!")
 * - 업데이트 20-C: 두리(아기 너구리, 장난꾸러기 "~헤헤!"). 숨바꼭질 정자 앞에 살고, 대화가 끝나면 숨바꼭질 숲에 놀러 들어갈 수 있다 (data/hideSeek.ts)
 * - 업데이트 8-3C: 뚝딱(비버, 무뚝뚝한 대장장이 "흠!", "…좋군."). 대화가 끝나면 대장간을 열 수 있다 (equipment.ts)
 */
import type { CollectibleId, Reward } from './items';
import type { PlayerProgress } from './progress';
import type { Season, Weather } from './gameTime';
import { MORE_GREETS, SEASON_GREETS, WEATHER_GREETS, type TimeOfDay } from './villagerTalk';
import { FRIEND_TALK } from './villagerFriendTalk';
import { SHOP_KEEPER_LOCAL, SHOP_KEEPER_WANDER, SHOP_SPACE, shopWorld } from '../world/shopInterior';

export const VILLAGER_IDS = ['momo', 'gomdol', 'yeoul', 'naru', 'bori', 'pogeun', 'hodu', 'coco', 'lulu', 'mango', 'ttukttak', 'duri'] as const;
export type VillagerId = (typeof VILLAGER_IDS)[number];

/** 주민 모델 종류 (여우·다람쥐·너구리, 업데이트 6-3A 의 호랑이·코끼리·캥거루·원숭이는 주민 전용) */
export type VillagerSpecies = 'rabbit' | 'bear' | 'fox' | 'cat' | 'squirrel' | 'raccoon' | 'tiger' | 'elephant' | 'kangaroo' | 'monkey' | 'beaver';

/** 주민이 가끔 하는 귀여운 행동 (다른 사람에게도 똑같이 보임) */
export type VillagerAction = '' | 'hop' | 'stretch' | 'spin' | 'wave' | 'happy' | 'sniff' | 'nap';

export interface VillagerDef {
  id: VillagerId;
  name: string;
  species: VillagerSpecies;
  emoji: string;
  personality: string;
  /** 몸·배·포인트 색 */
  color: { id: string; name: string; main: string; belly: string; accent: string };
  /** 이 근처를 산책한다 */
  home: { x: number; z: number };
  wanderRadius: number;
  /** 걷는 빠르기 (플레이어보다 느긋하게) */
  speed: number;
  /** 쉬는 동안 가끔 하는 행동 */
  idleActions: readonly VillagerAction[];
  /** 몸 크기 배율 (기본 1 — 아기 두리는 작게) */
  scale?: number;
  /**
   * 업데이트 25-C: 이 주민이 사는 공간 (없으면 마을 ''). 다른 공간의 주민은 그 공간 사람에게만 보이고,
   * 말 걸기·퀘스트·부탁·상점은 같은 공간에서만 된다 (서버가 확인).
   */
  space?: string;
}

export const VILLAGERS: readonly VillagerDef[] = [
  {
    id: 'momo',
    name: '모모',
    species: 'rabbit',
    emoji: '🐰',
    personality: '밝고 친절한 토끼. 마을 소식을 제일 먼저 알려 줘요.',
    color: { id: 'momo', name: '복숭아', main: '#fbe3dc', belly: '#fffaf6', accent: '#f4a7b5' },
    home: { x: -9.5, z: -1.5 },
    wanderRadius: 4,
    speed: 1.5,
    idleActions: ['hop', 'wave', 'happy'],
  },
  {
    id: 'gomdol',
    name: '곰돌',
    species: 'bear',
    emoji: '🐻',
    personality: '느긋하고 따뜻한 곰. 텃밭을 돌보며 꽃씨를 나눠 줘요.',
    color: { id: 'gomdol', name: '꿀갈색', main: '#c98a55', belly: '#f3d8b0', accent: '#5c3a2a' },
    home: { x: -17.5, z: 2.6 },
    wanderRadius: 2.8,
    speed: 0.9,
    idleActions: ['stretch', 'nap', 'sniff'],
  },
  {
    id: 'yeoul',
    name: '여울',
    species: 'fox',
    emoji: '🦊',
    personality: '장난스럽고 호기심 많은 여우. 연못에서 낚시하는 걸 구경하길 좋아해요.',
    color: { id: 'yeoul', name: '노을', main: '#f0955a', belly: '#fff4e6', accent: '#4a3530' },
    home: { x: -7.6, z: 9.8 },
    wanderRadius: 3,
    speed: 1.7,
    idleActions: ['spin', 'sniff', 'hop'],
  },
  {
    // 광장 남쪽, 꽃밭 가는 길 어귀 (안내 담당이라 사람이 지나가는 곳)
    id: 'naru',
    name: '나루',
    species: 'cat',
    emoji: '🐱',
    personality: '다정한 안내 고양이. 마을과 숲 이곳저곳을 알려 줘요.',
    color: { id: 'naru', name: '고등어', main: '#b9b4ae', belly: '#fbf7f2', accent: '#f2a5ad' },
    home: { x: 1, z: 8 },
    wanderRadius: 2.2,
    speed: 1.2,
    idleActions: ['stretch', 'wave', 'nap'],
  },
  {
    // 숲속 산책로 안쪽 (도토리·버섯·나뭇가지가 많은 숲)
    id: 'bori',
    name: '보리',
    species: 'squirrel',
    emoji: '🐿️',
    personality: '숲을 돌아다니며 이것저것 모으길 좋아하는 다람쥐.',
    color: { id: 'bori', name: '도토리', main: '#c7834a', belly: '#fbe8cf', accent: '#6b4126' },
    home: { x: 4.5, z: -17.5 },
    wanderRadius: 2.2,
    speed: 1.8,
    idleActions: ['hop', 'sniff', 'spin'],
  },
  {
    // 업데이트 25-C: 포근이네 상점 안 계산대 뒤 (예전 자리: 마을 작은 상점 입구 왼쪽 (10, 8.25) — 지금은 안내판)
    id: 'pogeun',
    name: '포근이',
    species: 'raccoon',
    emoji: '🦝',
    personality: '도토리 상점을 꾸리는 다정한 너구리. 채집물을 사 주고 가구를 팔아요.',
    color: { id: 'pogeun', name: '잿빛', main: '#9a9088', belly: '#ece4d8', accent: '#4a3c36' },
    home: shopWorld(SHOP_KEEPER_LOCAL),
    wanderRadius: SHOP_KEEPER_WANDER,
    space: SHOP_SPACE,
    speed: 1.0,
    idleActions: ['wave', 'stretch', 'sniff'],
  },
  // ── 업데이트 6-3A 새 주민 (자리는 activities.test.ts 의 배치 조건을 모두 통과하는 곳) ──
  {
    // 숲속 산책로 입구와 광산 길 들머리 사이 (광산은 무섭지만 궁금해서 근처를 서성인다)
    id: 'hodu',
    name: '호두',
    species: 'tiger',
    emoji: '🐯',
    personality: '겉으론 씩씩한 척하지만 겁이 많고 다정한 호랑이. "어흥!" 하고 나서 금방 수줍어해요.',
    color: { id: 'hodu', name: '호박', main: '#f2a03d', belly: '#fff4e2', accent: '#3b2a22' },
    home: { x: -10.5, z: -9.5 },
    wanderRadius: 2,
    speed: 1.4,
    idleActions: ['stretch', 'wave', 'sniff'],
  },
  {
    // 광장 분수와 연못 사이 (분수를 바라보며 옛이야기를 떠올린다). 느릿느릿 멀리 가지 않는다
    id: 'coco',
    name: '코코',
    species: 'elephant',
    emoji: '🐘',
    personality: '차분하고 기억력 좋은 할머니 코끼리. 마을 옛이야기를 들려줘요.',
    color: { id: 'coco', name: '회청', main: '#a9b4c2', belly: '#e6ebf1', accent: '#f2b8c6' },
    home: { x: -4.5, z: 6 },
    wanderRadius: 1.6,
    speed: 0.8,
    idleActions: ['stretch', 'nap', 'wave'],
  },
  {
    // 나무다리를 건너 꽃밭 가는 길목의 서쪽 빈터. 배달부라 바쁘게 오간다
    // (꽃 채집 자리 한가운데에 두면 말을 걸려 해도 꽃 따기가 먼저 잡혀서, 꽃이 없는 쪽에 둔다)
    id: 'lulu',
    name: '루루',
    species: 'kangaroo',
    emoji: '🦘',
    personality: '통통 튀는 마을 배달부 캥거루. 주머니에 이것저것 넣고 다녀요.',
    color: { id: 'lulu', name: '모래', main: '#d2a274', belly: '#f6e3c8', accent: '#7a5236' },
    home: { x: -2.5, z: 19 },
    wanderRadius: 1.8,
    speed: 1.9,
    idleActions: ['hop', 'wave', 'spin'],
  },
  {
    // 광장 북쪽, 숲길 옆 열매 나무 근처 (사과를 노리고 있다)
    id: 'mango',
    name: '망고',
    species: 'monkey',
    emoji: '🐵',
    personality: '과일과 나무 타기를 좋아하는 장난꾸러기 원숭이. 여울과 단짝 라이벌이에요.',
    color: { id: 'mango', name: '밤색', main: '#9a6a45', belly: '#f3d9b8', accent: '#5a3a26' },
    home: { x: 3, z: -9 },
    wanderRadius: 2,
    speed: 1.7,
    idleActions: ['hop', 'spin', 'happy'],
  },
  // ── 업데이트 8-3C ──
  {
    // 텃밭 너머 서쪽 외곽(광산 길 남쪽)의 야외 대장간 모루 앞 (smithy.ts 의 smithyFront()). 일하느라 대장간 둘레만 조금 걷는다
    id: 'ttukttak',
    name: '뚝딱',
    species: 'beaver',
    emoji: '🦫',
    personality: '무뚝뚝하지만 속정 깊은 대장장이 비버. 은색 동전과 재료로 칼·갑옷을 만들어 줘요.',
    color: { id: 'ttukttak', name: '나무껍질', main: '#8a5a3b', belly: '#d9b48f', accent: '#4a2f22' },
    home: { x: -22.03, z: 4.69 },
    wanderRadius: 1.1,
    speed: 0.9,
    idleActions: ['stretch', 'sniff', 'nap'],
  },
  // ── 업데이트 20-C ──
  {
    // 숨바꼭질 정자 앞 (정자 문 앞 길을 막지 않게 옆으로 비껴 서 있다). 아기라 작고 정자 둘레만 총총 돈다
    id: 'duri',
    name: '두리',
    species: 'raccoon',
    emoji: '🦝',
    personality: '숨바꼭질을 제일 좋아하는 장난꾸러기 아기 너구리. 정자 앞에서 같이 놀 친구를 기다려요.',
    color: { id: 'duri', name: '새벽', main: '#b3a79b', belly: '#f4ede2', accent: '#5a4a44' },
    home: { x: -22.5, z: 20 },
    wanderRadius: 1.1,
    speed: 1.6,
    idleActions: ['hop', 'spin', 'wave'],
    scale: 0.8,
  },
];

export function getVillager(id: string): VillagerDef | undefined {
  return VILLAGERS.find((v) => v.id === id);
}
/** 업데이트 25-C: 주민이 사는 공간 (마을 = '', 모르는 주민도 '') */
export function villagerSpace(id: string): string {
  return getVillager(id)?.space ?? '';
}
export function isVillagerId(v: unknown): v is VillagerId {
  return typeof v === 'string' && (VILLAGER_IDS as readonly string[]).includes(v);
}

/** 주민에게 말을 걸 수 있는 거리 */
export const TALK_RANGE = 2.6;
/** 말을 걸면 주민이 멈춰서 나를 바라보는 시간 */
export const TALK_HOLD_MS = 9000;
/** 이 시간 안에 다시 말을 걸면 "또 왔네" 대사 */
export const TALK_AGAIN_WITHIN_MS = 10 * 60_000;
/** 곰돌이 꽃씨를 다시 나눠 주는 간격 (꽃씨가 다 떨어졌을 때만) */
export const SEED_REFILL_COOLDOWN_S = 10 * 60;

// ───────────── 선물 ─────────────

/** 처음 만났을 때 주는 선물 (계정·마을마다 한 번, DB 가 확인). 없는 주민(나루·보리)은 선물 없이 대화만 */
export const FIRST_GIFTS: Partial<Record<VillagerId, Reward>> = {
  momo: { items: [], currency: 30 },
  gomdol: { items: [{ itemId: 'flower_seed', quantity: 3 }], currency: 0 },
  yeoul: { items: [{ itemId: 'clover', quantity: 1 }], currency: 0 },
  // 업데이트 6-3A
  hodu: { items: [], currency: 20 },
  coco: { items: [{ itemId: 'clover', quantity: 1 }], currency: 0 },
  lulu: { items: [{ itemId: 'flower_seed', quantity: 2 }], currency: 0 },
  mango: { items: [{ itemId: 'apple', quantity: 2 }], currency: 0 },
  // 업데이트 8-3C
  ttukttak: { items: [{ itemId: 'branch', quantity: 5 }], currency: 0 },
};

/** 꽃씨가 다 떨어지면 곰돌이 조금 더 준다 */
export const SEED_REFILL: Reward = { items: [{ itemId: 'flower_seed', quantity: 2 }], currency: 0 };

// ───────────── 대사 ─────────────

export function timeOfDay(hour: number): TimeOfDay {
  if (hour >= 5 && hour < 11) return 'morning';
  if (hour >= 11 && hour < 17) return 'day';
  if (hour >= 17 && hour < 21) return 'evening';
  return 'night';
}

interface Script {
  /** 처음 만났을 때 (선물 이야기 포함) */
  firstMeet: string[];
  /** 시간대별 인사 (업데이트 11: villagerTalk.ts 의 MORE_GREETS 와 합쳐서 랜덤으로 고른다) */
  greet: Record<TimeOfDay, string[]>;
  /** 조금 전에 이야기했는데 또 왔을 때 (업데이트 11: 랜덤) */
  again: string[];
  /** 방문할 때마다 바뀌는 이야깃거리 (차례대로) */
  topics: string[][];
  /** 헤어질 때 */
  farewell: string[];
}

// 업데이트 20-C: 두리 (장난꾸러기 아기 너구리 — "~헤헤!", 말끝에 🙈)
const DURI_SCRIPT: Script = {
  firstMeet: [
    '어! 새 친구다! 나는 두리야, 헤헤!',
    '{name}이라고? 이름 예쁘다! 나랑 숨바꼭질 할래? 🙈',
    '저기 정자에서 들어가면 숨바꼭질 숲이 나와! 친구랑 같이 가도 좋고, 혼자 오면 내가 술래 해 줄게!',
    '이기고 지는 건 없어! 그냥 같이 노는 게 제일 재밌거든, 헤헤!',
  ],
  greet: {
    morning: ['{name}! 좋은 아침! 숨바꼭질 할래? 🙈', '아침엔 숲이 조용해서 숨기 딱 좋아, 헤헤!'],
    day: ['{name}! 숨바꼭질 할래? 🙈', '지금 놀면 딱 좋은 시간이야! 정자로 가자!'],
    evening: ['노을 지기 전에 한 판만 하자, {name}! 🙈', '저녁엔 그림자가 길어서 숨기 좋아, 헤헤!'],
    night: ['{name}, 밤인데도 안 졸려? 나도 안 졸려! 🙈', '쉿… 밤엔 살금살금 숨는 거야, 헤헤!'],
  },
  again: ['어! 또 왔네! 한 판 더 할래? 🙈', '{name}! 방금 봤는데 또 봐서 좋아, 헤헤!'],
  topics: [
    ['숨바꼭질 숲엔 숨는 자리가 열두 곳이나 있어! 덤불, 통나무, 바위, 나무 구멍…', '한 자리에 여러 명이 같이 숨어도 돼! 비밀이야, 헤헤.'],
    ['술래는 먼저 하나, 둘, 셋 세야 해. 그동안 나머지는 숨는 거야!', '술래가 하고 싶으면 "술래 할래요!" 하고 손들면 돼! 🙋'],
    ['들켜도 괜찮아! 들키면 구경꾼이 돼서 다른 친구들 찾는 걸 볼 수 있어!', '벌칙 같은 건 없어. 같이 놀면 도토리도 조금 줘! 🌰'],
    ['혼자 오면 내가 술래 할게! 나는 천천히 하나씩 확인하러 가거든!', '너무 잘 숨으면 내가 못 찾을지도… 그땐 시간이 끝나길 기다려 줘, 헤헤.'],
  ],
  farewell: ['또 놀자, {name}! 🙈', '다음에 꼭 숨바꼭질 하자, 헤헤!'],
};

const SCRIPTS: Record<VillagerId, Script> = {
  momo: {
    firstMeet: [
      '어머, 새로 온 이웃이네요! 안녕하세요, 저는 모모예요!',
      '{name} 님이라고요? 이름이 정말 예뻐요!',
      '이사 온 기념으로 도토리 30개를 드릴게요. 마을 생활에 보태 쓰세요!',
      '궁금한 게 생기면 언제든 저한테 물어봐요! 헤헤.',
    ],
    greet: {
      morning: ['좋은 아침이에요, {name} 님! 오늘도 반짝반짝한 하루예요!', '아침 공기가 정말 상쾌하죠? 깡총깡총 뛰고 싶어져요!'],
      day: ['{name} 님, 안녕하세요! 점심은 맛있게 드셨어요?', '햇살이 따뜻해서 기분이 좋아요! {name} 님도 그렇죠?'],
      evening: ['노을이 예쁜 저녁이에요, {name} 님!', '오늘 하루도 수고 많으셨어요! 헤헤.'],
      night: ['{name} 님, 아직 안 주무셨어요? 별이 정말 많아요!', '밤에는 꽃밭이 조용해서 좋아요. 쉿, 꽃들이 자고 있거든요!'],
    },
    again: ['또 와 주셨네요! 너무 좋아요!', '헤헤, 방금도 봤는데 또 보니까 반가워요!'],
    topics: [
      ['남쪽 꽃밭 아세요? 꽃을 살짝 따 가도 금방 다시 피어나요!', '튤립, 데이지, 코스모스… 다 모으면 도감이 알록달록해질 거예요!'],
      ['곰돌 아저씨 텃밭에 가 보셨어요?', '꽃씨를 심고 물을 두 번 주면 해바라기가 핀대요! 저도 꼭 보고 싶어요!'],
      ['여울이가 또 장난쳤어요! 제 리본을 연못가에 숨겨 놨지 뭐예요.', '그래도 미워할 수가 없어요. 헤헤, 우리 마을 친구니까요!'],
      ['요즘 나무에 사과가 주렁주렁 열렸어요!', '나무를 살살 흔들면 톡 떨어진대요. 너무 세게 흔들면 나무가 놀라요!'],
      ['{name} 님이 이사 와서 마을이 더 환해진 것 같아요!', '정말이에요! 거짓말 아니에요!'],
      ['광장 분수 소리 들어 보셨어요? 졸졸졸, 마음이 편안해져요.', '가끔 벤치에 앉아서 멍하니 듣고 있어요. 헤헤.'],
    ],
    farewell: ['또 놀러 오세요! 기다릴게요!', '그럼 좋은 하루 보내세요! 깡총!'],
  },
  gomdol: {
    firstMeet: [
      '음… 새 얼굴이구나~ 어서 오렴.',
      '나는 곰돌이야~ 이 텃밭을 천천히 돌보고 있지.',
      '자, 꽃씨 세 알 줄게~ 텃밭에 심고 물을 주면… 언젠가 예쁜 해바라기가 핀단다.',
      '서두를 것 없어~ 꽃도 사람도 다 자기 속도가 있으니까.',
    ],
    greet: {
      morning: ['하아암~ 좋은 아침이구나, {name}.', '아침 이슬이 텃밭에 송골송골 맺혔단다~'],
      day: ['오~ {name} 왔구나~ 햇볕이 참 따숩지?', '음~ 오늘은 바람이 순하구나~'],
      evening: ['저녁 바람이 선선하구나~ {name}.', '해가 뉘엿뉘엿~ 하루가 천천히 저물어 가네~'],
      night: ['이 늦은 밤에… {name}도 잠이 안 오는구나~', '밤하늘 보면서 꿀차 한 잔… 그게 행복이지~'],
    },
    again: ['음~ 또 왔구나~ 반가워라~', '허허, 곰돌이랑 수다 떠는 게 그렇게 좋으니~?'],
    topics: [
      ['꽃씨는 심고 나서 물을 한 번 주면 새싹이 나고~', '새싹에 한 번 더 물을 주면… 꽃이 피지~ 기다리는 시간도 즐겁단다.'],
      ['친구가 심은 칸에 물을 줘도 괜찮아~', '서로 물을 나눠 주면… 꽃이 더 기뻐하는 것 같거든~'],
      ['꿀은 말이야~ 천천히 먹어야 더 달단다.', '…그래서 나는 뭐든 천천히 해~ 허허.'],
      ['모모는 늘 바쁘게 뛰어다니지~ 보고 있으면 나까지 기운이 나~', '여울이는… 음, 장난꾸러기지만 마음은 따뜻한 아이란다~'],
      ['숲속 산책로 도토리나무 아래에 도토리가 떨어져 있을 거야~', '다람쥐 몫도 조금 남겨 두는 거~ 잊지 말고~'],
      ['가끔은 아무것도 안 하고 구름만 봐도 괜찮아~', '오늘 구름은… 음, 꼭 솜사탕 같구나~'],
    ],
    farewell: ['천천히 놀다 가렴~', '조심히 다니렴~ 넘어지지 말고~'],
  },
  yeoul: {
    firstMeet: [
      '헤헷! 처음 보는 얼굴인데? 넌 누구야 누구야?',
      '{name}? 흐음~ 기억해 둘게!',
      '자, 이거 받아! 내가 몰래 찾아 둔 네잎클로버야. 비밀이다?',
      '연못에서 낚시하면 재밌는 게 많이 잡혀! 나중에 뭐 잡았는지 꼭 보여 줘야 해!',
    ],
    greet: {
      morning: ['앗, {name}! 아침부터 뭐 하고 놀 거야?', '하암… 나 아직 졸려. 근데 너 보니까 잠이 깬다! 헤헷.'],
      day: ['{name}! 마침 심심했는데 잘 왔어!', '쉿! 지금 연못 속 송사리 세고 있었어. 백… 아 까먹었다!'],
      evening: ['노을빛에 내 꼬리가 더 예뻐 보이지 않아? 헤헷!', '저녁엔 물고기가 더 잘 문다는 소문이 있어. 진짜인지는… 비밀!'],
      night: ['밤에 돌아다니는 거 들켰다! 너도 마찬가지지? 헤헷.', '밤의 연못은 별이 빠져 있는 것 같아. 신기하지?'],
    },
    again: ['또 왔어? 나 보고 싶었구나? 헤헷!', '어라, 너 혹시 나 따라다니는 거야~?'],
    topics: [
      ['연못가에 서서 낚싯대를 던지면 찌가 동동 떠!', '찌가 쑥 들어가는 순간에 바로 당겨야 해. 늦으면 물고기가 도망가!'],
      ['비단잉어 본 적 있어? 엄청 알록달록하대!', '나도 아직 한 번밖에 못 봤어. 네가 잡으면 꼭 보여 줘!'],
      ['모모 리본 숨긴 거… 내가 한 거 아니다? 아마도?', '…헤헷, 나중에 몰래 돌려놓을 거야!'],
      ['곰돌 아저씨는 왜 맨날 졸려 할까?', '꿀을 너무 많이 먹어서 그런가? 궁금하다 궁금해!'],
      ['덤불 속에 산딸기가 숨어 있는 거 알아?', '빨갛고 동글동글한 거! 하나만 나 줄래? …농담이야, 헤헷.'],
      ['너는 무슨 동물이야? 아, 보면 알지! 헤헷.', '그래도 물어보고 싶었어. 궁금한 건 못 참거든!'],
    ],
    farewell: ['다음엔 더 재밌는 거 보여 줄게!', '안녕~ 또 놀자! 약속!'],
  },
  naru: {
    firstMeet: [
      '안녕! 나는 나루야. 숲에는 신기한 것들이 정말 많아. 천천히 둘러봐!',
      '{name}, 맞지? 이름 꼭 기억해 둘게!',
      '광장에서 길을 따라가면 숲속 산책로, 꽃밭, 연못에 갈 수 있어.',
      '궁금한 게 생기면 언제든 나한테 말 걸어 줘!',
    ],
    greet: {
      morning: ['좋은 아침, {name}! 아침 햇살에 털을 말리는 중이야.'],
      day: ['{name}, 안녕! 오늘은 어디를 구경해 볼 거야?'],
      evening: ['노을이 예쁘다, {name}. 천천히 걸어 다니기 딱 좋은 시간이야.'],
      night: ['밤에도 숲은 조용히 반짝여. {name}, 길 조심해서 다녀!'],
    },
    again: ['또 만났네, {name}! 반가워.'],
    topics: [
      ['북쪽 숲속 산책로에는 나무 그늘 아래 버섯이 자라.', '천천히 둘러보면 금방 찾을 수 있을 거야!'],
      ['마을 바깥쪽 풀밭에는 작은 들꽃이 피어 있어.', '노랑, 하양, 연분홍… 보기만 해도 기분이 좋아져.'],
      ['숲길을 걷다 보면 나뭇가지가 떨어져 있기도 해.', '누가 먼저 주워 가도 걱정 마. 조금 지나면 또 생기거든!'],
    ],
    farewell: ['천천히 둘러봐!', '또 이야기하자, {name}!'],
  },
  bori: {
    firstMeet: [
      '안녕! 나는 보리야. 숲을 돌아다니면서 이것저것 모아보는 걸 좋아해!',
      '{name}, 반가워! 우리 친구 하자!',
      '숲에는 버섯이랑 나뭇가지, 솔방울이 여기저기 숨어 있어.',
      '뭔가 찾으면 나한테도 꼭 보여 줘!',
    ],
    greet: {
      morning: ['{name}, 좋은 아침! 오늘은 뭘 모아 볼까?'],
      day: ['안녕, {name}! 방금 도토리 하나 주웠어!'],
      evening: ['{name}! 해가 지기 전에 하나만 더 찾아볼래.'],
      night: ['쉿… 밤에는 숲이 조용해서 뭐든 잘 보여, {name}.'],
    },
    again: ['어, {name}! 또 왔구나!'],
    topics: [
      ['나무 아래를 잘 보면 버섯이 숨어 있어.', '동글동글한 갓이 귀엽지 않아?'],
      ['나뭇가지는 길이가 다 달라서 모으는 재미가 있어!', '긴 것도, 짧은 것도 다 좋아.'],
      ['도토리는 큰 나무를 흔들면 떨어지기도 해.', '나는 꼬리에 숨겨 두는 걸 좋아해!'],
    ],
    farewell: ['또 같이 모으자!', '안녕, {name}! 숲에서 또 만나!'],
  },
  pogeun: {
    firstMeet: [
      '어서 와! 나는 포근이야. 여기는 도토리 상점이야. 필요한 물건이 있으면 천천히 둘러봐!',
      '{name}, 맞지? 반가워! 앞으로 자주 들러 줘.',
      '들꽃이나 버섯, 나뭇가지를 모아 오면 도토리로 바꿔 줄게.',
      '도토리가 모이면 집에 들일 가구도 골라 봐!',
    ],
    greet: {
      morning: ['좋은 아침, {name}! 가게 문 막 열었어.'],
      day: ['어서 와, {name}! 오늘은 뭘 구경할래?'],
      evening: ['저녁이네, {name}. 문 닫기 전에 천천히 둘러봐.'],
      night: ['늦게까지 고생 많네, {name}. 필요한 거 있으면 말해!'],
    },
    again: ['또 왔구나, {name}! 어서 와.'],
    topics: [
      ['버섯은 숲 그늘에서 자라서 조금 더 쳐줘.', '천천히 모아 와도 괜찮아!'],
      ['가구는 산 다음 집에 가서 꾸미기를 열면 보관함에 있어.', '마음에 드는 자리에 놓아 봐!'],
      ['나뭇가지는 가볍지만 쓸 데가 많아.', '모아 오면 기쁘게 받을게!'],
    ],
    farewell: ['또 와, {name}!', '천천히 둘러보고 가!'],
  },
  // ── 업데이트 6-3A ──
  hodu: {
    firstMeet: [
      '어흥! …놀, 놀랐지? 나는 호두라구!',
      '{name}? 이, 이름 멋지다구…',
      '이거 받아. 도토리 스무 개야. 친구 된 기념이라구!',
      '사실 광산은 좀 무섭지만… 같이 가면 괜찮을 것 같다구!',
    ],
    greet: {
      morning: ['어흥! 좋은 아침이라구, {name}!', '아, 아침 운동 중이었다구! 진짜라구!'],
      day: ['어흥! …아, {name}이었구나. 반갑다구!', '햇볕이 따뜻해서 줄무늬가 반짝반짝하다구!'],
      evening: ['저녁노을은 내 털 색이랑 똑같다구. 멋지지?', '{name}, 해 지기 전에 집에 가야 한다구… 어, 어두운 게 무서운 건 아니라구!'],
      night: ['히익! …아, {name}이구나. 놀란 거 아니라구!', '밤 숲은 조용해서… 조금만 같이 있어 줄래? 조금만이라구.'],
    },
    again: ['어흥! 또 왔구나, {name}! …사실 기다렸다구.', '또 보니까 기분 좋다구!'],
    topics: [
      ['저기 서쪽에 광산 입구 있지? 안은 깜깜하다구…', '그래도 반짝이는 바위를 캐면 광석이 나온대. 언젠가 꼭 들어가 볼 거라구!'],
      ['숲속 산책로를 한 바퀴 걸으면 다리가 튼튼해진다구.', '나는 매일 걷는다구! …중간에 쉬긴 하지만.'],
      ['코코 할머니가 그러는데, 내 줄무늬는 용기의 표시래.', '헤헤… 그 말 듣고 조금 용감해졌다구!'],
      ['망고 녀석이 나무 위에서 갑자기 "우끼!" 하고 소리 질렀다구.', '놀라서 꼬리가 펑 부풀었다구… 비밀이라구!'],
      ['광장 분수에 동전을 던지면 소원이 이루어진대.', '나는 "겁쟁이가 아니게 해 주세요" 하고 빌 거라구.'],
    ],
    farewell: ['어흥! 또 보자구!', '조심해서 가라구, {name}! …진짜 조심하라구!'],
  },
  coco: {
    firstMeet: [
      '어서 오렴. 나는 코코란다. 이 마을에서 제일 오래 살았지요.',
      '{name}… 좋은 이름이구나. 잊지 않으마.',
      '이 네잎클로버는 아주 옛날, 분수가 처음 생기던 날 찾은 거란다. 너에게 주마.',
      '궁금한 옛이야기가 있으면 언제든 오렴.',
    ],
    greet: {
      morning: ['좋은 아침이구나, {name}. 아침 이슬이 참 곱지요.', '일찍 일어났구나. 부지런한 아이는 복을 받는단다.'],
      day: ['어서 오렴, {name}. 오늘 해는 유난히 포근하지요.', '천천히 쉬었다 가렴. 바쁠 것 없단다.'],
      evening: ['노을이 지는구나, {name}. 이맘때면 옛 생각이 나지요.', '저녁 바람이 선선하구나. 감기 조심하렴.'],
      night: ['늦었구나, {name}. 별을 세다 보면 금방 잠이 온단다.', '밤에는 분수 소리가 더 또렷이 들리지요. 가만히 들어 보렴.'],
    },
    again: ['또 왔구나, {name}. 나는 다 기억하고 있단다.', '반갑구나. 할 이야기가 남았던가요?'],
    topics: [
      ['옛날 옛적, 이 광장에는 분수 대신 작은 샘이 있었지요.', '마을 동물들이 모여 샘을 넓히고 돌을 쌓아 지금의 분수를 만들었단다.'],
      ['연못의 비단잉어는 아주 오래 산단다. 나만큼이나 말이지요.', '여울이가 그 잉어를 잡겠다고 매일 연못가에 앉아 있지. 귀엽지요.'],
      ['서쪽 광산은 옛날에 곰돌이네 할아버지가 처음 찾았단다.', '깊이 들어갈수록 귀한 돌이 나온다는데… 조심해서 다니렴.'],
      ['포근이의 상점 자리는 원래 도토리를 모아 두던 창고였지요.', '그래서 지금도 도토리를 받는 거란다. 재미있지요?'],
      ['숲속 산책로의 큰 나무들은 내가 어릴 적에도 이만큼 컸단다.', '나무에게 인사하고 지나가면 그늘을 더 시원하게 해 준다지요.'],
    ],
    farewell: ['조심히 가렴, {name}.', '또 오렴. 다음엔 다른 이야기를 해 주마.'],
  },
  lulu: {
    firstMeet: [
      '통! 통! 안녕! 나 루루! 마을 배달부야!',
      '{name}! 이름 접수 완료! 통!',
      '주머니에서… 짠! 꽃씨 두 알! 곰돌 아저씨 텃밭에 심어 봐!',
      '바쁘다 바빠! 또 봐! 통통!',
    ],
    greet: {
      morning: ['통! 좋은 아침! {name}! 오늘 첫 손님!', '아침 배달 출발! 통통!'],
      day: ['통! {name}! 점심 배달 중!', '햇볕 좋다! 뛰기 딱 좋아! 통!'],
      evening: ['통! 저녁 배달 마지막! {name}, 안녕!', '노을! 예뻐! 통통!'],
      night: ['통… 쉿! 밤이니까 살금살금! {name}!', '야간 배달! 별빛 따라 통통!'],
    },
    again: ['통! 또 왔어? {name}! 반가워!', '통통! 방금 봤는데! 또 봐서 좋아!'],
    topics: [
      ['나무다리 건너서 꽃밭까지! 하루에 백 번 뛰어! 통!', '다리는 튼튼해! 걱정 마!'],
      ['주머니 속 보여 줄까? 편지, 꽃잎, 도토리, 그리고… 비밀!', '비밀은 비밀! 통!'],
      ['모모한테 편지 배달 갔는데! 모모가 사탕 줬어!', '모모 최고! 통통!'],
      ['곰돌 아저씨 텃밭! 해바라기 피면 나한테 꼭 보여 줘!', '사진 대신 기억해 둘게! 통!'],
      ['광장 분수! 동전 던지면 소원! 나는 "더 빨리 뛰게 해 주세요"!', '벌써 빠르다고? 헤헤, 더 빨리! 통!'],
    ],
    farewell: ['통! 통! 안녕!', '배달 가야 해! 또 봐, {name}! 통!'],
  },
  mango: {
    firstMeet: [
      '우끼끼! 새 친구다! 나는 망고야!',
      '{name}? 오~ 나무 타기 잘해? 못 해도 괜찮아! 우끼!',
      '자, 사과 두 개! 내가 제일 높은 가지에서 땄다구!',
      '여울이한테는 비밀인데… 내가 낚시보다 사과 따기를 더 잘해! 우끼끼!',
    ],
    greet: {
      morning: ['우끼! 좋은 아침! {name}, 아침밥은 과일이 최고야!', '아침 해 보러 나무 꼭대기까지 올라갔다 왔어! 우끼끼!'],
      day: ['우끼끼! {name}! 오늘도 사과가 주렁주렁!', '낮잠? 나무 위에서 자면 꿀잠이야! 우끼!'],
      evening: ['우끼~ 노을 보면 바나나 생각나! 노랗잖아!', '{name}! 저녁 간식 같이 찾으러 갈래? 우끼!'],
      night: ['우끼… 밤엔 조용히! 나무가 자고 있거든!', '{name}, 별 따러 나무 올라갈래? 농담이야! 우끼끼!'],
    },
    again: ['우끼! 또 왔네! 나랑 놀고 싶구나?', '우끼끼! {name}, 또 보니까 반가워!'],
    topics: [
      ['나무를 살살 흔들면 사과가 톡! 떨어져. 우끼!', '세게 흔들면 안 돼! 나무가 깜짝 놀라거든!'],
      ['여울이랑 내기했어! 누가 먼저 열 개 모으나!', '물고기 열 마리 대 사과 열 개! 당연히 내가 이기지! 우끼끼!'],
      ['숲속 덤불에 산딸기가 숨어 있어. 새콤달콤해!', '빨간 게 보이면 그게 산딸기야! 우끼!'],
      ['호두는 겁쟁이야! 내가 "우끼!" 하니까 꼬리가 펑!', '…다음엔 살살 놀래 줘야지. 미안하니까. 우끼.'],
      ['제일 높은 나무에 올라가면 마을이 다 보여!', '분수, 연못, 꽃밭… {name} 집도 보인다! 우끼끼!'],
    ],
    farewell: ['우끼끼! 또 놀자!', '바이바이, {name}! 우끼!'],
  },
  // ── 업데이트 20-C: 장난꾸러기 아기 너구리 ──
  duri: DURI_SCRIPT,
  // ── 업데이트 8-3C: 무뚝뚝한 장인. 짧게 끊어 말하고 "흠!", "…좋군." ──
  ttukttak: {
    firstMeet: [
      '흠! 처음 보는 얼굴이군. 나는 뚝딱. 대장장이다.',
      '{name}… 이름 좋군. 손도 튼튼해 보이고.',
      '이 나뭇가지 받아 둬. 칼 손잡이로 딱이지.',
      '모험의 숲에 간다면… 맨손은 곤란해. 필요하면 와라.',
    ],
    greet: {
      morning: ['흠. 일찍 왔군. 화덕은 벌써 달궜다.', '아침 쇠는 잘 펴진다. …좋군.'],
      day: ['흠! {name}. 무슨 일이지.', '망치 소리 들렸나. 그게 나다.'],
      evening: ['노을빛… 금 같군. 흠.', '오늘 일은 거의 끝. 그래도 들어는 주지.'],
      night: ['밤엔 불똥이 잘 보인다. …예쁘지.', '{name}. 늦었다. 그래도 왔으니 됐다.'],
    },
    again: ['흠. 또 왔군.', '…또 봤군, {name}. 싫진 않다.'],
    topics: [
      ['모험의 숲 말랑이. 물렁해서 맨손으로도 된다.', '돌돌이는 다르다. 단단하지. 칼이 필요할 거다.'],
      ['구리는 부드럽고, 철은 묵직하다.', '금은… 보기엔 좋은데 다루기 까다롭지. 흠.'],
      ['손잡이는 내가 직접 갉는다. 이빨이 연장이지.', '…자랑은 아니다. 사실이다.'],
      ['포근이 녀석, 내 칼을 가구로 바꿔 달라더군.', '흠! 대장간은 대장간이다. …의자 하나쯤은 생각해 보지.'],
      ['호두가 광산 길을 서성이더군.', '겁나면 갑옷을 입으면 된다. 그렇게 말해 줬다. …좋아하더군.'],
    ],
    farewell: ['흠. 조심해서 가라.', '다치지 마라, {name}. …그게 다다.'],
  },
};

/** 지금 가방 상황에 따라 끼어드는 대사 (있으면 이야깃거리 대신) */
function contextLine(id: VillagerId, have: (item: CollectibleId) => number, gotRefill: boolean): string[] | null {
  if (id === 'momo') {
    if (have('sunflower') > 0) return ['어머나, 해바라기잖아요! 텃밭에서 직접 키우신 거예요?', '정말 대단해요! 저도 노란색이 제일 좋아요!'];
    const flowers = have('tulip') + have('daisy') + have('cosmos');
    if (flowers >= 5) return ['와아, 가방에서 꽃향기가 나요!', '꽃을 그렇게 많이 모으셨어요? 꽃밭이 {name} 님을 좋아하나 봐요!'];
  }
  if (id === 'gomdol') {
    if (gotRefill) return ['어디 보자… 꽃씨가 다 떨어졌구나~', '자, 두 알 더 줄게~ 천천히 키워 보렴.'];
    if (have('sunflower') > 0) return ['오호~ 해바라기를 피웠구나~', '…정말 잘했다~ 꽃이 너를 닮아서 환하구나~'];
    // 업데이트 8-4
    if (have('peach_seed') + have('lemon_seed') > 0) return ['복숭아 씨앗도 심어 봤어~? 물 두 번이면 쑥쑥 자란다~', '레몬 나무도 똑같아~ 천천히 기다려 주렴~'];
    if (have('flower_seed') > 0) return ['가방에 꽃씨가 있구나~', '텃밭 빈칸에 심고~ 물 주는 거 잊지 말고~'];
  }
  if (id === 'yeoul') {
    if (have('koi') > 0) return ['잠깐잠깐! 그거 비단잉어 아니야?!', '우와아… 진짜 알록달록하다! 너 낚시 천재구나?'];
    const fish = have('minnow') + have('crucian');
    if (fish >= 3) return ['킁킁… 너한테서 연못 냄새가 나!', '물고기 많이 잡았구나? 나도 낚시 구경하러 갈래!'];
    if (have('apple') > 0) return ['어? 사과다! 반짝반짝 빨갛다~', '…나 한 입만? 헤헷, 농담이야 농담!'];
  }
  // ── 업데이트 6-3A ──
  if (id === 'hodu') {
    if (have('gold_ore') > 0) return ['어, 어흥?! 그거 금 광석이라구?!', '광산 깊은 데까지 갔다 온 거야? {name}, 진짜 용감하다구…!'];
    const ores = have('stone') + have('coal') + have('copper_ore') + have('iron_ore') + have('diamond');
    if (ores > 0) return ['킁킁… 가방에서 광산 냄새가 난다구!', '광산 다녀왔구나? 안에 무서운 거 없었어? …궁금해서 묻는 거라구!'];
  }
  if (id === 'coco') {
    if (have('silver_coin') > 0) return ['어머나, 은색 동전을 가지고 있구나.', '광장 분수에 던지고 소원을 빌어 보렴. 옛날부터 그렇게 해 왔단다.'];
    if (have('clover') > 0) return ['네잎클로버를 아직 가지고 있구나.', '행운은 나눌수록 커진단다. 소중히 하렴.'];
  }
  if (id === 'lulu') {
    const flowers = have('tulip') + have('daisy') + have('cosmos') + have('wildflower');
    if (flowers >= 5) return ['통! 꽃 많다! 배달해 줄까?', '…아, {name} 거구나! 예쁘다! 통통!'];
  }
  if (id === 'mango') {
    if (have('apple') > 0) return ['우끼?! 가방에서 사과 냄새!', '내 나무에서 딴 거지? 괜찮아, 맛있게 먹어! 우끼끼!'];
    if (have('raspberry') > 0) return ['우끼! 산딸기다! 새콤달콤!', '어디서 찾았어? 나도 알려 줘! 우끼!'];
  }
  // ── 업데이트 8-3C ──
  if (id === 'ttukttak') {
    if (have('diamond') > 0) return ['…다이아몬드. 흠!', '이건… 아무 칼에나 쓰는 게 아니다. 잘 간직해라.'];
    if (have('gold_ore') > 0) return ['…그 금빛. 좋은 칼이 되겠군.', '철 칼부터 가져와라. 순서가 있다.'];
    if (have('copper_ore') + have('iron_ore') > 0) return ['광석 냄새가 나는군. 흠.', '대장간에 들러라. 쓸모 있게 만들어 주지.'];
  }
  return null;
}

export interface DialogueContext {
  /** 이번 대화 전까지 만난 횟수 (0 = 처음) */
  visits: number;
  /** 지난번 대화 뒤 흐른 시간 (ms, 처음이면 null) */
  sinceLastTalkMs: number | null;
  /** 숲의 시계 시각(0~23시) */
  hour: number;
  playerName: string;
  progress: Pick<PlayerProgress, 'inventory'> | null;
  /** 이번 대화에서 꽃씨를 다시 받았는지 */
  gotRefill: boolean;
  /** 업데이트 11: 지금 계절 (없으면 계절 인사를 하지 않음) */
  season?: Season;
  /** 업데이트 11: 지금 날씨 (비·눈이면 날씨 인사) */
  weather?: Weather;
  /** 업데이트 11: 이 주민이 지난번에 이 플레이어에게 한 첫 마디 — 이번엔 빼고 고른다 */
  lastGreeting?: string | null;
  /** 업데이트 11: 0 이상 1 미만 난수 (테스트에서 고정하려고. 기본은 Math.random) */
  random?: () => number;
  /** 업데이트 21-B: 마을 이벤트가 열려 있을 때 인사 뒤에 한 줄 끼워 넣는 말 (없으면 기존 대사 그대로) */
  eventLine?: string | null;
  /** 업데이트 26-B: 나와의 친밀도 ♥1~5 (없으면 1 — 예전 대사 그대로) */
  friendLevel?: number;
  /** 업데이트 26-B: 이번 대화에서 새로 받은 단계 보상 (♥2 새 인사·♥4 속 이야기를 바로 들려주고, ♥3·♥5 는 선물을 건네는 말을 한다) */
  newFriendLevels?: readonly number[];
}

/** 업데이트 11: 이번 대화에서 첫 마디로 고를 수 있는 인사 목록 ("또 왔네"가 아닐 때) */
export function greetingPool(id: VillagerId, hour: number, season?: Season, weather?: Weather): string[] {
  if (weather === 'rain' || weather === 'snow') return [...WEATHER_GREETS[id][weather]];
  const tod = timeOfDay(hour);
  return [...SCRIPTS[id].greet[tod], ...MORE_GREETS[id][tod], ...(season ? SEASON_GREETS[id][season] : [])];
}

/**
 * 대사 고르기.
 * - 처음: 자기소개 + 선물
 * - 조금 전에 이야기했으면: "또 왔네" + 짧은 한마디
 * - 그 밖: 인사 → (가방 상황에 맞는 말 또는 방문할 때마다 바뀌는 이야깃거리) → 작별 인사
 *
 * 업데이트 11: 첫 마디(인사·"또 왔네")는 목록에서 랜덤으로 고르되, 지난번 첫 마디(lastGreeting)는 뺀다.
 * 비·눈이 오면 날씨 인사, 맑으면 시간대 인사와 계절 인사가 섞여서 나온다.
 * 업데이트 26-B: ♥2 부터 친한 인사가, ♥4 부터 속 이야기가 섞인다 (♥1 이면 예전과 똑같다).
 */
export function pickDialogue(id: VillagerId, ctx: DialogueContext): string[] {
  const s = SCRIPTS[id];
  const fill = (line: string) => line.replaceAll('{name}', ctx.playerName);
  const at = <T>(list: readonly T[], k: number): T => list[((k % list.length) + list.length) % list.length];
  const random = ctx.random ?? Math.random;
  const pickFresh = (list: readonly string[]): string => {
    const fresh = list.filter((l) => fill(l) !== ctx.lastGreeting);
    const from = fresh.length > 0 ? fresh : list;
    return from[Math.min(from.length - 1, Math.floor(random() * from.length))];
  };
  const qty = new Map((ctx.progress?.inventory ?? []).map((i) => [i.itemId, i.quantity]));
  const have = (item: CollectibleId) => qty.get(item) ?? 0;

  if (ctx.visits <= 0) return s.firstMeet.map(fill);

  const friend = FRIEND_TALK[id];
  const level = ctx.friendLevel ?? 1;
  const unlocked = ctx.newFriendLevels ?? [];
  const present = unlocked.includes(3) || unlocked.includes(5) ? [friend.present] : [];
  const story = unlocked.includes(4) ? friend.story : null;
  const context = story ?? contextLine(id, have, ctx.gotRefill);
  if (ctx.sinceLastTalkMs !== null && ctx.sinceLastTalkMs < TALK_AGAIN_WITHIN_MS) {
    const tail = context ?? [at(s.topics, ctx.visits)[0]];
    return [pickFresh(unlocked.includes(2) ? friend.greets : s.again), ...tail, ...present].map(fill);
  }
  const pool = greetingPool(id, ctx.hour, ctx.season, ctx.weather);
  const greet = pickFresh(unlocked.includes(2) ? friend.greets : level >= 2 ? [...pool, ...friend.greets] : pool);
  const body = context ?? at(level >= 4 ? [...s.topics, friend.story] : s.topics, ctx.visits - 1);
  // 첫 마디(지난번과 다르게 고르는 기준)는 그대로 두고, 이벤트 한 줄은 그 바로 뒤에 끼워 넣는다
  return [greet, ...(ctx.eventLine ? [ctx.eventLine] : []), ...body, ...present, at(s.farewell, ctx.visits)].map(fill);
}

/** 주민의 이야깃거리 개수 (테스트·문서용) */
export function topicCount(id: VillagerId): number {
  return SCRIPTS[id].topics.length;
}
