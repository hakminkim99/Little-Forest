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
 */
import type { CollectibleId, Reward } from './items';
import type { PlayerProgress } from './progress';

export const VILLAGER_IDS = ['momo', 'gomdol', 'yeoul', 'naru', 'bori', 'pogeun'] as const;
export type VillagerId = (typeof VILLAGER_IDS)[number];

/** 주민 모델 종류 (여우·다람쥐·너구리는 주민 전용) */
export type VillagerSpecies = 'rabbit' | 'bear' | 'fox' | 'cat' | 'squirrel' | 'raccoon';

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
    // 작은 상점 입구 왼쪽 (상점 가는 길·입구를 막지 않는 빈터). 가게를 지키느라 멀리 가지 않는다
    id: 'pogeun',
    name: '포근이',
    species: 'raccoon',
    emoji: '🦝',
    personality: '도토리 상점을 꾸리는 다정한 너구리. 채집물을 사 주고 가구를 팔아요.',
    color: { id: 'pogeun', name: '잿빛', main: '#9a9088', belly: '#ece4d8', accent: '#4a3c36' },
    home: { x: 10, z: 8.25 },
    wanderRadius: 1.2,
    speed: 1.0,
    idleActions: ['wave', 'stretch', 'sniff'],
  },
];

export function getVillager(id: string): VillagerDef | undefined {
  return VILLAGERS.find((v) => v.id === id);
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
};

/** 꽃씨가 다 떨어지면 곰돌이 조금 더 준다 */
export const SEED_REFILL: Reward = { items: [{ itemId: 'flower_seed', quantity: 2 }], currency: 0 };

// ───────────── 대사 ─────────────

type TimeOfDay = 'morning' | 'day' | 'evening' | 'night';

export function timeOfDay(hour: number): TimeOfDay {
  if (hour >= 5 && hour < 11) return 'morning';
  if (hour >= 11 && hour < 17) return 'day';
  if (hour >= 17 && hour < 21) return 'evening';
  return 'night';
}

interface Script {
  /** 처음 만났을 때 (선물 이야기 포함) */
  firstMeet: string[];
  /** 시간대별 인사 (여러 개 중 방문 횟수로 돌아가며) */
  greet: Record<TimeOfDay, string[]>;
  /** 조금 전에 이야기했는데 또 왔을 때 */
  again: string[];
  /** 방문할 때마다 바뀌는 이야깃거리 (차례대로) */
  topics: string[][];
  /** 헤어질 때 */
  farewell: string[];
}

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
    if (have('flower_seed') > 0) return ['가방에 꽃씨가 있구나~', '텃밭 빈칸에 심고~ 물 주는 거 잊지 말고~'];
  }
  if (id === 'yeoul') {
    if (have('koi') > 0) return ['잠깐잠깐! 그거 비단잉어 아니야?!', '우와아… 진짜 알록달록하다! 너 낚시 천재구나?'];
    const fish = have('minnow') + have('crucian');
    if (fish >= 3) return ['킁킁… 너한테서 연못 냄새가 나!', '물고기 많이 잡았구나? 나도 낚시 구경하러 갈래!'];
    if (have('apple') > 0) return ['어? 사과다! 반짝반짝 빨갛다~', '…나 한 입만? 헤헷, 농담이야 농담!'];
  }
  return null;
}

export interface DialogueContext {
  /** 이번 대화 전까지 만난 횟수 (0 = 처음) */
  visits: number;
  /** 지난번 대화 뒤 흐른 시간 (ms, 처음이면 null) */
  sinceLastTalkMs: number | null;
  /** 플레이어 기기의 지금 시각(0~23시) */
  hour: number;
  playerName: string;
  progress: Pick<PlayerProgress, 'inventory'> | null;
  /** 이번 대화에서 꽃씨를 다시 받았는지 */
  gotRefill: boolean;
}

/**
 * 대사 고르기.
 * - 처음: 자기소개 + 선물
 * - 조금 전에 이야기했으면: "또 왔네" + 짧은 한마디
 * - 그 밖: 시간대 인사 → (가방 상황에 맞는 말 또는 방문할 때마다 바뀌는 이야깃거리) → 작별 인사
 */
export function pickDialogue(id: VillagerId, ctx: DialogueContext): string[] {
  const s = SCRIPTS[id];
  const fill = (line: string) => line.replaceAll('{name}', ctx.playerName);
  const at = <T>(list: readonly T[], k: number): T => list[((k % list.length) + list.length) % list.length];
  const qty = new Map((ctx.progress?.inventory ?? []).map((i) => [i.itemId, i.quantity]));
  const have = (item: CollectibleId) => qty.get(item) ?? 0;

  if (ctx.visits <= 0) return s.firstMeet.map(fill);

  const context = contextLine(id, have, ctx.gotRefill);
  if (ctx.sinceLastTalkMs !== null && ctx.sinceLastTalkMs < TALK_AGAIN_WITHIN_MS) {
    const tail = context ?? [at(s.topics, ctx.visits)[0]];
    return [at(s.again, ctx.visits), ...tail].map(fill);
  }
  const greet = at(s.greet[timeOfDay(ctx.hour)], ctx.visits);
  const body = context ?? at(s.topics, ctx.visits - 1);
  return [greet, ...body, at(s.farewell, ctx.visits)].map(fill);
}

/** 주민의 이야깃거리 개수 (테스트·문서용) */
export function topicCount(id: VillagerId): number {
  return SCRIPTS[id].topics.length;
}
