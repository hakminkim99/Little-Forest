/**
 * 업데이트 8-2: 오늘의 부탁 — 주민마다 매일 바뀌는 랜덤 퀘스트.
 *
 * - 하루 = 한국 시간(UTC+9) 자정 기준. 시간대 라이브러리 없이 +9시간으로 계산한다.
 * - 게시판(오늘 부탁하는 주민 4명과 각자의 부탁)은 마을 id + 날짜로 정해지는 결정적 난수라서,
 *   같은 마을·같은 날이면 모든 플레이어가 같은 결과를 본다. 서버가 이 함수로 정해 DB 에 넘긴다.
 * - 진행은 플레이어마다 따로. 기존 연속 퀘스트(quests.ts)와 상관없이 하루 여러 개를 동시에 할 수 있다.
 * - 여기 있는 템플릿 목표·보상은 DB 의 daily_quest_templates / daily_quest_objectives 와 같아야 한다
 *   (server/src/db/dailyQuestRepo.test.ts 가 실제 마이그레이션을 실행해 비교한다).
 */
import type { CollectibleId } from './items';
import type { MonsterKind } from './monsters';
import { VILLAGER_IDS, type VillagerId } from './villagers';

/** 하루에 부탁하는 주민 수 */
export const DAILY_BOARD_SIZE = 4;

/**
 * 진행을 세는 사건. gather·sell·fish·wish·hunt 는 연속 퀘스트와 같은 사건(lf_quest_record)으로 센다.
 * deliver 는 세지 않고, 보상 받을 때 가방에 있는지 DB 가 확인해 건네받는다(차감).
 */
export type DailyEventType = 'gather' | 'sell' | 'fish' | 'wish' | 'hunt' | 'deliver';
export const DAILY_EVENT_TYPES: readonly DailyEventType[] = ['gather', 'sell', 'fish', 'wish', 'hunt', 'deliver'];

export type DailyTemplateId =
  | 'd_fish_any'
  | 'd_wildflower'
  | 'd_branch'
  | 'd_copper'
  | 'd_sell'
  | 'd_wish'
  | 'd_apple_deliver'
  | 'd_peach_deliver'
  | 'd_lemon_deliver'
  | 'd_hunt_jelly'
  | 'd_hunt_any'
  | 'd_hunt_pebble'
  | 'd_mushroom'
  | 'd_cosmos_tulip'
  | 'd_iron_deliver'
  | 'd_raspberry';

export interface DailyObjectiveDef {
  id: string;
  event: DailyEventType;
  /** 이 아이템(hunt 는 몬스터 종류)만 센다. null 이면 그 사건 전부 */
  itemId: CollectibleId | MonsterKind | null;
  target: number;
  label: string;
  emoji: string;
}

/** 부탁 대사. {name} 은 내 이름으로 바뀐다 (fillQuestName) */
export interface DailyLines {
  /** 수락 전에 하는 부탁 */
  intro: string[];
  /** 진행 중에 말을 걸면 */
  inProgress: string;
  /** 목표를 다 채우고 돌아왔을 때 */
  readyLine: string;
  /** 보상을 준 뒤 */
  thanks: string;
}

export interface DailyTemplateDef extends DailyLines {
  id: DailyTemplateId;
  title: string;
  emoji: string;
  /** 이 부탁이 어울리는 주민 (성격에 맞게 고른다). 첫 주민의 말투가 기본 대사 */
  villagers: readonly VillagerId[];
  objectives: DailyObjectiveDef[];
  rewardCurrency: number;
  /** 보상 은색 동전(silver_coin) 개수 */
  rewardCoins: number;
  /** 다른 주민이 같은 부탁을 할 때의 대사 (빠진 줄은 기본 대사) */
  linesByVillager?: Partial<Record<VillagerId, Partial<DailyLines>>>;
}

export const DAILY_TEMPLATES: readonly DailyTemplateDef[] = [
  {
    id: 'd_fish_any',
    title: '오늘 저녁거리',
    emoji: '🎣',
    villagers: ['yeoul'],
    objectives: [{ id: 'fish', event: 'fish', itemId: null, target: 3, label: '물고기 낚기', emoji: '🐟' }],
    rewardCurrency: 25,
    rewardCoins: 2,
    intro: ['{name}! 오늘 저녁엔 생선구이를 먹고 싶어!', '연못에서 물고기 세 마리만 낚아 줄래? 종류는 아무거나! 헤헷.'],
    inProgress: '찌가 쑥 들어가면 바로 당겨! 세 마리면 돼!',
    readyLine: '우와, 세 마리나! 오늘 저녁은 잔치다! 헤헷.',
    thanks: '고마워! 내일은 또 뭘 부탁할지… 비밀이야!',
  },
  {
    id: 'd_wildflower',
    title: '들꽃 꽃다발',
    emoji: '💐',
    villagers: ['bori', 'momo'],
    objectives: [{ id: 'wildflower', event: 'gather', itemId: 'wildflower', target: 4, label: '들꽃', emoji: '💐' }],
    rewardCurrency: 20,
    rewardCoins: 2,
    intro: ['{name}! 오늘은 들꽃으로 작은 꽃다발을 만들고 싶어.', '마을 바깥 풀밭에서 들꽃 4송이만 모아 줄래?'],
    inProgress: '들꽃은 마을 바깥쪽 풀밭에 소복이 피어 있어!',
    readyLine: '와, 들꽃 냄새가 솔솔! 정말 고마워!',
    thanks: '꽃다발 완성! 내 보물 상자 옆에 둘 거야.',
    linesByVillager: {
      momo: {
        intro: ['{name} 님! 오늘 창가에 들꽃을 꽂아 두고 싶어요!', '들꽃 4송이만 모아 주실 수 있어요?'],
        inProgress: '들꽃은 마을 바깥 풀밭에 있어요! 노랑, 하양, 연분홍!',
        readyLine: '와아, 들꽃이다! 너무 예뻐요!',
        thanks: '창가가 환해졌어요! 고마워요, 헤헤!',
      },
    },
  },
  {
    id: 'd_branch',
    title: '장작 준비',
    emoji: '🪵',
    villagers: ['gomdol'],
    objectives: [{ id: 'branch', event: 'gather', itemId: 'branch', target: 10, label: '나뭇가지', emoji: '🪵' }],
    rewardCurrency: 25,
    rewardCoins: 2,
    intro: ['음~ 오늘 밤엔 모닥불을 피우고 싶구나~', '나뭇가지 열 개만 모아 주겠니~? 나무를 살살 베면 나온단다~'],
    inProgress: '천천히~ 나무도 쉬어 가며 베는 거란다~',
    readyLine: '허허, 장작이 넉넉하구나~ 고맙다~',
    thanks: '오늘 밤 모닥불 옆에서 꿀차 한 잔~ 같이 하자꾸나~',
  },
  {
    id: 'd_copper',
    title: '반짝 구리',
    emoji: '🟠',
    villagers: ['hodu'],
    objectives: [{ id: 'copper_ore', event: 'gather', itemId: 'copper_ore', target: 3, label: '구리 광석', emoji: '🟠' }],
    rewardCurrency: 30,
    rewardCoins: 3,
    intro: ['어흥! {name}, 부탁이 있다구!', '구리 광석 세 개로 반짝이 배지를 만들 거라구. 광산은… 나 대신 다녀와 줄래?'],
    inProgress: '광산 안 주황 점이 박힌 돌이 구리라구! …무섭진 않았지?',
    readyLine: '우와, 반짝반짝하다구! {name} 진짜 용감하다구!',
    thanks: '배지 달면 나도 조금 용감해 보일 거라구. 고맙다구!',
  },
  {
    id: 'd_sell',
    title: '가게 장사 도와주기',
    emoji: '🧺',
    villagers: ['pogeun'],
    objectives: [{ id: 'sold', event: 'sell', itemId: null, target: 5, label: '아무거나 팔기', emoji: '🧺' }],
    rewardCurrency: 20,
    rewardCoins: 2,
    intro: ['{name}, 오늘 가게가 좀 한가하네.', '모은 물건 아무거나 5개만 팔아 줄래? 가게에 활기가 돌 거야!'],
    inProgress: '내 상점에서 "팔기"를 열면 돼. 종류는 섞여도 괜찮아!',
    readyLine: '오늘 장사 대성공이야! 고마워!',
    thanks: '덕분에 진열대가 북적북적해졌어. 또 들러 줘!',
  },
  {
    id: 'd_wish',
    title: '오늘의 소원',
    emoji: '⛲',
    villagers: ['coco'],
    objectives: [{ id: 'wish', event: 'wish', itemId: null, target: 1, label: '분수에 동전 던지기', emoji: '🪙' }],
    rewardCurrency: 30,
    rewardCoins: 3,
    intro: ['{name}, 오늘은 분수가 유난히 맑게 반짝이는구나.', '이런 날 빈 소원은 잘 이루어진단다. 은색 동전을 하나 던져 보렴.'],
    inProgress: '분수 앞에서 동전을 던지면 된단다. 서두를 것 없지요.',
    readyLine: '소원을 빌었구나. 분수 소리가 대답해 주었지요?',
    thanks: '옛날부터 그렇게 해 왔단다. 좋은 일이 생길 거예요.',
  },
  {
    id: 'd_apple_deliver',
    title: '사과가 먹고 싶어',
    emoji: '🍎',
    villagers: ['mango'],
    objectives: [{ id: 'apple', event: 'deliver', itemId: 'apple', target: 3, label: '사과 건네주기', emoji: '🍎' }],
    rewardCurrency: 25,
    rewardCoins: 3,
    intro: ['우끼끼! {name}! 나 배고파!', '사과 세 개만 줄래? 나무를 살살 흔들면 톡 떨어져! 우끼!'],
    inProgress: '사과 세 개! 가방에 모이면 나한테 와! 우끼!',
    readyLine: '우끼?! 사과 냄새다! 줄 거지? 줄 거지?',
    thanks: '아삭아삭! 최고야! 우끼끼!',
  },
  {
    id: 'd_peach_deliver',
    title: '복숭아 배달',
    emoji: '🍑',
    villagers: ['lulu', 'momo'],
    objectives: [{ id: 'peach', event: 'deliver', itemId: 'peach', target: 2, label: '복숭아 건네주기', emoji: '🍑' }],
    rewardCurrency: 30,
    rewardCoins: 3,
    intro: ['통! {name}! 배달 주문 들어왔어!', '복숭아 두 개! 잡화점에서 사거나 텃밭에서 키워서! 나한테 주면 배달 완료! 통통!'],
    inProgress: '복숭아 두 개! 모이면 나한테! 통!',
    readyLine: '통! 복숭아 냄새! 배달 준비 완료!',
    thanks: '배달 출발! 통! 통! 고마워!',
    linesByVillager: {
      momo: {
        intro: ['{name} 님! 복숭아 파이를 굽고 싶어요!', '복숭아 두 개만 구해 주실 수 있어요? 잡화점이나 텃밭에서 구할 수 있대요!'],
        inProgress: '복숭아 두 개면 파이 하나! 기다릴게요!',
        readyLine: '와아, 말랑말랑 복숭아다!',
        thanks: '파이 다 구워지면 한 조각 드릴게요! 헤헤!',
      },
    },
  },
  {
    id: 'd_lemon_deliver',
    title: '레몬차 끓이기',
    emoji: '🍋',
    villagers: ['naru', 'coco'],
    objectives: [{ id: 'lemon', event: 'deliver', itemId: 'lemon', target: 2, label: '레몬 건네주기', emoji: '🍋' }],
    rewardCurrency: 30,
    rewardCoins: 3,
    intro: ['{name}, 오늘은 따뜻한 레몬차가 마시고 싶어.', '레몬 두 개만 가져다줄래? 잡화점이나 텃밭에서 구할 수 있어.'],
    inProgress: '레몬 두 개면 돼. 천천히 구해 와!',
    readyLine: '상큼한 냄새! 레몬이구나, 고마워!',
    thanks: '차 다 끓으면 한 잔 같이 마시자!',
    linesByVillager: {
      coco: {
        intro: ['{name}, 날이 쌀쌀하구나. 레몬차가 생각나지요.', '레몬 두 개만 구해다 주겠니?'],
        inProgress: '레몬 두 개면 넉넉하단다. 서두르지 말렴.',
        readyLine: '어머나, 노랗고 반짝이는 레몬이구나.',
        thanks: '따뜻한 차는 마음까지 데워 준단다. 고맙구나.',
      },
    },
  },
  {
    id: 'd_hunt_jelly',
    title: '말랑이 정리',
    emoji: '🫧',
    villagers: ['hodu', 'naru'],
    objectives: [{ id: 'jelly', event: 'hunt', itemId: 'jelly', target: 5, label: '말랑이', emoji: '🫧' }],
    rewardCurrency: 30,
    rewardCoins: 4,
    intro: ['어흥! 모험의 숲에 말랑이가 너무 많아졌대!', '다섯 마리만 퐁! 하고 돌려보내 줄래? 나, 나는 응원할 거라구!'],
    inProgress: '말랑이는 물렁해서 맨손으로도 된다구! …뚝딱 아저씨가 그랬다구.',
    readyLine: '다섯 마리나?! {name} 진짜 멋지다구!',
    thanks: '숲이 조용해졌다구. 다음엔 나도… 따라가 볼까?',
    linesByVillager: {
      naru: {
        intro: ['{name}, 모험의 숲에 말랑이가 너무 많아져서 길이 막혔대.', '다섯 마리만 정리해 줄래? 다치지 않게 조심하고!'],
        inProgress: '말랑이는 모험의 숲 입구 근처에 많아. 조심해서 다녀와!',
        readyLine: '숲길이 다시 트였대! 고마워!',
        thanks: '오늘도 숲이 평화로워졌어. 푹 쉬어!',
      },
    },
  },
  {
    id: 'd_hunt_any',
    title: '숲 순찰',
    emoji: '🗺️',
    villagers: ['hodu'],
    objectives: [{ id: 'monster', event: 'hunt', itemId: null, target: 8, label: '몬스터 (아무거나)', emoji: '⚔️' }],
    rewardCurrency: 35,
    rewardCoins: 5,
    intro: ['어흥! 오늘은 숲 순찰 날이라구!', '모험의 숲 몬스터 여덟 마리만 돌려보내 줘. 종류는 상관없다구!'],
    inProgress: '여덟 마리라구! HP 가 줄면 복숭아를 먹으라구!',
    readyLine: '순찰 완료라구! {name}, 대장 같다구!',
    thanks: '오늘 밤은 무섭지 않게 잘 수 있겠다구. 고맙다구!',
  },
  {
    id: 'd_hunt_pebble',
    title: '돌돌이 조사',
    emoji: '🪨',
    villagers: ['ttukttak', 'hodu'],
    objectives: [{ id: 'pebblem', event: 'hunt', itemId: 'pebblem', target: 2, label: '돌돌이', emoji: '🪨' }],
    rewardCurrency: 45,
    rewardCoins: 6,
    intro: ['흠! 돌돌이 껍데기가 어떤지 궁금하다.', '두 마리. 단단하니 칼을 챙겨 가라.'],
    inProgress: '돌돌이는 숲 깊은 곳에 있다. 맨손은 곤란하지.',
    readyLine: '…두 마리. 좋군.',
    thanks: '흠! 좋은 연구가 되겠군. 수고했다.',
    linesByVillager: {
      hodu: {
        intro: ['어흥! 돌돌이라는 단단한 녀석이 있대…', '두 마리만 조사해 줄래? 나, 나는 여기서 기다린다구!'],
        inProgress: '돌돌이는 숲 깊은 곳에 있대. 꼭 칼을 챙기라구!',
        readyLine: '돌돌이를 두 마리나?! 엄청 세다구!',
        thanks: '{name}은 진짜 용감하다구. 나도 언젠가…!',
      },
    },
  },
  {
    id: 'd_mushroom',
    title: '버섯 수프',
    emoji: '🍄',
    villagers: ['bori'],
    objectives: [{ id: 'mushroom', event: 'gather', itemId: 'mushroom', target: 4, label: '버섯', emoji: '🍄' }],
    rewardCurrency: 25,
    rewardCoins: 2,
    intro: ['{name}, 오늘은 버섯 수프를 끓일 거야!', '숲 그늘에서 버섯 4개만 모아 줄래?'],
    inProgress: '나무 그늘 아래를 잘 봐! 동글동글한 갓이 보일 거야.',
    readyLine: '버섯이 한가득! 수프 끓일 준비 완료!',
    thanks: '다 끓으면 한 그릇 나눠 줄게!',
  },
  {
    id: 'd_cosmos_tulip',
    title: '꽃 배달 준비',
    emoji: '🌷',
    villagers: ['lulu'],
    objectives: [
      { id: 'cosmos', event: 'gather', itemId: 'cosmos', target: 2, label: '코스모스', emoji: '🪻' },
      { id: 'tulip', event: 'gather', itemId: 'tulip', target: 2, label: '튤립', emoji: '🌷' },
    ],
    rewardCurrency: 25,
    rewardCoins: 2,
    intro: ['통! {name}! 꽃 배달 주문!', '코스모스 두 송이, 튤립 두 송이! 꽃밭에서! 통통!'],
    inProgress: '꽃밭은 나무다리 건너 남쪽! 통!',
    readyLine: '통! 꽃 준비 완료! 배달 가자!',
    thanks: '받는 친구가 엄청 좋아할 거야! 통! 통!',
  },
  {
    id: 'd_iron_deliver',
    title: '쇠붙이 부족',
    emoji: '⚙️',
    villagers: ['ttukttak'],
    objectives: [{ id: 'iron_ore', event: 'deliver', itemId: 'iron_ore', target: 2, label: '철 광석 건네주기', emoji: '⚙️' }],
    rewardCurrency: 35,
    rewardCoins: 5,
    intro: ['흠. 쇠가 모자라다.', '철 광석 두 개. 광산에서 캐 오면 값은 쳐주지.'],
    inProgress: '베이지색 점이 박힌 돌이 철이다. 흠.',
    readyLine: '…묵직하군. 좋은 철이다.',
    thanks: '흠! 이걸로 좋은 칼이 나온다. 고맙다.',
  },
  {
    id: 'd_raspberry',
    title: '산딸기 잼',
    emoji: '🍓',
    villagers: ['mango', 'momo'],
    objectives: [{ id: 'raspberry', event: 'gather', itemId: 'raspberry', target: 5, label: '산딸기', emoji: '🍓' }],
    rewardCurrency: 20,
    rewardCoins: 2,
    intro: ['우끼! 산딸기 잼 만들 거야!', '덤불 속 산딸기 다섯 개만 따 줄래? 새콤달콤! 우끼!'],
    inProgress: '빨간 게 보이면 그게 산딸기야! 우끼!',
    readyLine: '우끼끼! 산딸기 다섯 개! 잼 만들자!',
    thanks: '잼 다 되면 빵에 발라 줄게! 우끼!',
    linesByVillager: {
      momo: {
        intro: ['{name} 님! 산딸기 잼을 만들고 싶어요!', '덤불 속 산딸기 다섯 개만 따 주실래요?'],
        inProgress: '덤불 사이 빨간 열매가 산딸기예요!',
        readyLine: '와아, 새콤달콤한 냄새!',
        thanks: '잼 병에 {name} 님 이름도 써 둘게요! 헤헤!',
      },
    },
  },
];

export const DAILY_TEMPLATE_IDS = DAILY_TEMPLATES.map((t) => t.id);

export function getDailyTemplate(id: string): DailyTemplateDef | undefined {
  return DAILY_TEMPLATES.find((t) => t.id === id);
}

/** 이 주민이 이 부탁을 할 때의 대사 (주민별 덮어쓰기가 있으면 그것) */
export function dailyLines(template: DailyTemplateDef, villagerId: string): DailyLines {
  const o = template.linesByVillager?.[villagerId as VillagerId] ?? {};
  return {
    intro: o.intro ?? template.intro,
    inProgress: o.inProgress ?? template.inProgress,
    readyLine: o.readyLine ?? template.readyLine,
    thanks: o.thanks ?? template.thanks,
  };
}

// ───────────── 하루 ─────────────

const DAY_MS = 86_400_000;
const KST_OFFSET_MS = 9 * 3_600_000;

/** 한국 시간 날짜 'YYYY-MM-DD' */
export function dailyKey(nowMs: number): string {
  return new Date(nowMs + KST_OFFSET_MS).toISOString().slice(0, 10);
}

/** 다음 오늘의 부탁 초기화(한국 시간 자정)까지 남은 ms (1 ~ 하루) */
export function msUntilDailyReset(nowMs: number): number {
  const into = (((nowMs + KST_OFFSET_MS) % DAY_MS) + DAY_MS) % DAY_MS;
  return DAY_MS - into;
}

/** 다음 초기화 시각 (epoch ms) */
export function dailyResetAt(nowMs: number): number {
  return nowMs + msUntilDailyReset(nowMs);
}

/** 'YYYY-MM-DD' → 1970-01-01 부터 센 날 수 (형식이 틀리면 NaN) */
function dayNumber(dayKey: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey);
  if (!m) return Number.NaN;
  return Math.round(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / DAY_MS);
}

/** 하루 전 날짜 키 */
export function previousDayKey(dayKey: string): string {
  return new Date((dayNumber(dayKey) - 1) * DAY_MS).toISOString().slice(0, 10);
}

export function isDailyKey(v: unknown): v is string {
  return typeof v === 'string' && Number.isFinite(dayNumber(v));
}

// ───────────── 게시판 ─────────────

/** 문자열 → 32비트 시드 (FNV-1a) */
function hashSeed(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** 작은 결정적 난수 (mulberry32). 서버 Math.random 을 쓰지 않아 모두에게 같은 결과 */
function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled<T>(list: readonly T[], rnd: () => number): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * 오늘의 부탁 게시판에 오르는 주민. 업데이트 20-C 의 두리는 숨바꼭질 전용 NPC 라 부탁을 하지 않는다 —
 * 두리를 빼야 기존 11명의 순서·오늘의 게시판이 그대로다.
 */
export const DAILY_BOARD_VILLAGER_IDS: readonly VillagerId[] = VILLAGER_IDS.filter((id) => id !== 'duri');

export interface DailyBoardSlot {
  villagerId: VillagerId;
  templateId: DailyTemplateId;
}

/**
 * 오늘의 게시판: 같은 마을·같은 날이면 언제 불러도 같은 결과.
 *
 * - 주민: 마을마다 정해진 순서(마을 id 로 섞은 11명)를 원형으로 두고, 날 수 D 에 대해 [4D … 4D+3] 자리 4명.
 *   11 과 4 는 서로소라서 어제(4D-4 … 4D-1)와 절대 겹치지 않고, 사흘이면 11명 모두 한 번 이상 나온다.
 * - 부탁: 그날 시드로, 그 주민에게 어울리는 템플릿 중 아직 안 쓴 것을 고른다 (4개 모두 다름).
 *   어울리는 게 적은 주민부터 고르고, 그래도 남은 게 없으면 아무 남은 템플릿.
 */
export function pickDailyBoard(villageId: string, dayKey: string): DailyBoardSlot[] {
  const d = dayNumber(dayKey);
  if (!Number.isFinite(d)) return [];
  const order = shuffled(DAILY_BOARD_VILLAGER_IDS, seededRandom(hashSeed(`board:${villageId}`)));
  const n = order.length;
  const villagers = Array.from({ length: Math.min(DAILY_BOARD_SIZE, n) }, (_, k) => order[(((DAILY_BOARD_SIZE * d + k) % n) + n) % n]);

  const rnd = seededRandom(hashSeed(`day:${villageId}:${dayKey}`));
  const candidates = (v: VillagerId) => DAILY_TEMPLATES.filter((t) => t.villagers.includes(v));
  const pickOrder = shuffled(villagers, rnd).sort((a, b) => candidates(a).length - candidates(b).length);
  const used = new Set<DailyTemplateId>();
  const chosen = new Map<VillagerId, DailyTemplateId>();
  for (const v of pickOrder) {
    let pool = candidates(v).filter((t) => !used.has(t.id));
    if (pool.length === 0) pool = DAILY_TEMPLATES.filter((t) => !used.has(t.id));
    const t = pool[Math.floor(rnd() * pool.length)];
    used.add(t.id);
    chosen.set(v, t.id);
  }
  return villagers.map((v) => ({ villagerId: v, templateId: chosen.get(v)! }));
}

// ───────────── 상태 (서버 → 나) ─────────────

export type DailyStatus = 'not_started' | 'active' | 'ready_to_claim' | 'completed';

export interface DailyBoardEntry extends DailyBoardSlot {
  status: DailyStatus;
  /** 목표 id → 센 수 (deliver 목표는 세지 않는다: 가방 수량으로 본다) */
  progress: Record<string, number>;
}

export interface DailyState {
  /** 한국 시간 날짜 */
  day: string;
  /** 다음 초기화 시각 (epoch ms) */
  resetAt: number;
  board: DailyBoardEntry[];
}

/** 세는 목표(deliver 가 아닌 것)를 다 채웠는지 */
export function dailyCountedDone(template: DailyTemplateDef, progress: Record<string, number>): boolean {
  return template.objectives.every((o) => o.event === 'deliver' || (progress[o.id] ?? 0) >= o.target);
}
