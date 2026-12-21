/**
 * 아이템·장식물 "정의" 데이터 (게임 콘텐츠).
 * DB 에는 item_id 문자열과 개수만 저장하고, 이름·그림·가격은 여기서 정한다.
 * 서버와 클라가 같은 파일을 쓰므로 둘이 어긋나지 않는다.
 *
 * 7단계: 저장·불러오기 구조와 처음 받는 선물(STARTER_KIT), 장식물 놓기·치우기.
 * 8단계: 낚시·채집·텃밭(activities.ts)과 주민 선물(villagers.ts)이 여기 정의된 아이템을 준다.
 * Stage 5-2: 땅에서 줍는 채집물 3종(들꽃·버섯·나뭇가지). 이 id 는 상점(5-3)·퀘스트(5-4)에서도 그대로 쓴다.
 */

/** 재화 이름 */
export const CURRENCY = { id: 'acorn', name: '도토리', emoji: '🌰' } as const;

export type CollectibleCategory = 'nature' | 'flower' | 'fruit' | 'fish' | 'seed' | 'ore' | 'dish' | 'goods' | 'ingredient' | 'vegetable' | 'bug';

export interface CollectibleDef {
  id: string;
  name: string;
  emoji: string;
  description: string;
  category: CollectibleCategory;
  /** 상점에 팔 수 있는지 (Stage 5-3 에서 쓸 표시. 정하지 않은 것은 아직 미정) */
  sellable?: boolean;
}

/** 모을 수 있는 것들 (가방·도감에 들어감). 8단계: 낚시·채집·텃밭에서 실제로 얻는다 */
export const COLLECTIBLES = [
  { id: 'clover', name: '네잎클로버', emoji: '🍀', description: '찾으면 하루가 즐거워지는 행운의 풀잎.', category: 'nature' },
  { id: 'pinecone', name: '솔방울', emoji: '🌲', description: '숲속 산책로의 소나무 아래에서 주운 솔방울.', category: 'nature' },
  { id: 'shell', name: '조개껍데기', emoji: '🐚', description: '해변 모래사장에서 반짝이는 조개.', category: 'nature' },
  { id: 'maple_leaf', name: '단풍잎', emoji: '🍁', description: '바람에 날려 온 빨간 잎사귀.', category: 'nature' },
  { id: 'daisy', name: '데이지', emoji: '🌼', description: '꽃밭에 피는 작고 하얀 꽃.', category: 'flower', sellable: true },
  { id: 'tulip', name: '튤립', emoji: '🌷', description: '꽃밭의 분홍·빨강 튤립. 동그란 꽃잎이 귀여워요.', category: 'flower', sellable: true },
  { id: 'cosmos', name: '코스모스', emoji: '🪻', description: '바람에 살랑이는 보라·파랑 코스모스.', category: 'flower', sellable: true },
  { id: 'sunflower', name: '해바라기', emoji: '🌻', description: '텃밭에서 정성껏 키워야만 피는 해바라기.', category: 'flower' },
  { id: 'apple', name: '사과', emoji: '🍎', description: '열매 나무를 살살 흔들면 떨어지는 빨간 사과.', category: 'fruit', sellable: true },
  { id: 'raspberry', name: '산딸기', emoji: '🍓', description: '덤불 속에 숨어 있는 새콤달콤한 산딸기.', category: 'fruit', sellable: true },
  { id: 'minnow', name: '송사리', emoji: '🐟', description: '연못을 떼 지어 헤엄치는 작은 물고기.', category: 'fish' },
  { id: 'crucian', name: '붕어', emoji: '🐠', description: '연못에 사는 통통한 붕어.', category: 'fish' },
  { id: 'koi', name: '비단잉어', emoji: '🎏', description: '아주 가끔 낚이는 알록달록 비단잉어.', category: 'fish' },
  { id: 'flower_seed', name: '꽃씨', emoji: '🌱', description: '텃밭에 심고 물을 주면 해바라기가 피어요.', category: 'seed' },
  // Stage 5-2: 마을 곳곳의 땅에서 줍는 채집물 (채집 장소는 activities.ts 의 GROUND_GATHER_SPOTS)
  { id: 'wildflower', name: '들꽃', emoji: '💐', description: '마을 외곽 풀밭에 소복이 핀 작은 들꽃 다발.', category: 'flower', sellable: true },
  { id: 'mushroom', name: '버섯', emoji: '🍄', description: '숲속 나무 그늘에서 몽글몽글 자라난 버섯.', category: 'nature', sellable: true },
  { id: 'branch', name: '나뭇가지', emoji: '🪵', description: '숲길과 나무 아래에 떨어진 잔가지.', category: 'nature', sellable: true },
  // 업데이트 1: 공용 집 안에서 줍는 동전. 광장 분수에 던지는 용도뿐 (팔 수 없고 도토리로 바꿀 수 없다)
  { id: 'silver_coin', name: '은색 동전', emoji: '🪙', description: '모험에서 쓰는 은색 동전. 대장장이와 잡화점에서 쓰고, 분수에 던져 소원을 빌 수도 있어요.', category: 'nature' },
  // 업데이트 3-B: 광산의 광석 (3-C: 포근이에게 팔 수 있다 — 가격은 shop.ts)
  { id: 'stone', name: '돌멩이', emoji: '🪨', description: '광산 어디서나 나오는 단단한 돌.', category: 'ore', sellable: true },
  { id: 'coal', name: '석탄', emoji: '⚫', description: '까맣고 가벼운 돌.', category: 'ore', sellable: true },
  { id: 'copper_ore', name: '구리 광석', emoji: '🟠', description: '주황빛이 도는 부드러운 광석.', category: 'ore', sellable: true },
  { id: 'iron_ore', name: '철 광석', emoji: '⚙️', description: '묵직하고 튼튼한 회색 광석.', category: 'ore', sellable: true },
  { id: 'gold_ore', name: '금 광석', emoji: '🟡', description: '반짝반짝 빛나는 귀한 광석.', category: 'ore', sellable: true },
  { id: 'diamond', name: '다이아몬드', emoji: '💎', description: '광산 깊은 곳에서 아주 드물게 나오는 보석.', category: 'ore', sellable: true },
  // 업데이트 8-4: 모험의 숲에서 먹는 회복 과일과 그 씨앗 (회복량은 consumables.ts, 텃밭 작물은 activities.ts 의 GARDEN_CROPS)
  { id: 'peach', name: '복숭아', emoji: '🍑', description: '말랑하고 달콤한 복숭아. 먹으면 HP 가 40 찬다.', category: 'fruit' },
  { id: 'lemon', name: '레몬', emoji: '🍋', description: '한 입 베어 물면 정신이 번쩍! 먹으면 MP 가 25 찬다.', category: 'fruit' },
  { id: 'peach_seed', name: '복숭아 씨앗', emoji: '🌱', description: '텃밭에 심고 물을 두 번 주면 복숭아가 열리는 작은 나무가 자라요.', category: 'seed' },
  { id: 'lemon_seed', name: '레몬 씨앗', emoji: '🌱', description: '텃밭에 심고 물을 두 번 주면 레몬이 열리는 작은 나무가 자라요.', category: 'seed' },
  // 업데이트 10: 모닥불 부엌에서 만드는 요리 (만드는 법은 cooking.ts, 먹었을 때 회복량은 consumables.ts, 판매가는 shop.ts)
  { id: 'mushroom_saute', name: '버섯 볶음', emoji: '🥘', description: '숲 버섯을 모닥불에 달달 볶았어요. 먹으면 HP 가 60 찬다.', category: 'dish', sellable: true },
  { id: 'grilled_fish', name: '붕어 구이', emoji: '🍢', description: '노릇노릇 구운 통통한 붕어. 먹으면 HP 가 80 찬다.', category: 'dish', sellable: true },
  { id: 'fish_soup', name: '송사리 맑은국', emoji: '🍲', description: '송사리와 버섯을 넣고 보글보글 끓인 국. HP 50 · MP 15.', category: 'dish', sellable: true },
  { id: 'apple_pie', name: '사과 파이', emoji: '🥧', description: '바삭한 껍질 속에 달콤한 사과가 가득. 먹으면 HP 가 70 찬다.', category: 'dish', sellable: true },
  { id: 'raspberry_jam', name: '산딸기 잼', emoji: '🫙', description: '새콤달콤 졸인 산딸기 잼. 먹으면 MP 가 30 찬다.', category: 'dish', sellable: true },
  { id: 'lemonade', name: '레몬에이드', emoji: '🧃', description: '톡 쏘는 시원한 레몬에이드. 먹으면 MP 가 40 찬다.', category: 'dish', sellable: true },
  { id: 'fruit_punch', name: '과일 화채', emoji: '🍹', description: '복숭아·레몬·산딸기를 띄운 알록달록 화채. HP 60 · MP 30.', category: 'dish', sellable: true },
  { id: 'forest_bento', name: '숲속 도시락', emoji: '🍱', description: '붕어 구이에 버섯·사과까지 꾹꾹 담은 든든한 도시락. HP 150 · MP 20.', category: 'dish', sellable: true },
  // 업데이트 20-B: 도토리 실용품 (사는 곳·값은 shop.ts 의 ACORN_GOODS_PRICES, 먹는 값은 consumables.ts, 비료는 homeFarm.ts)
  { id: 'potion_hp', name: '작은 체력 물약', emoji: '🧪', description: '달콤한 물약. 먹으면 HP 가 30 찬다. (복숭아보다 조금 적게 차요)', category: 'goods' },
  { id: 'potion_mp', name: '작은 마력 물약', emoji: '🧴', description: '반짝이는 물약. 먹으면 MP 가 20 찬다.', category: 'goods' },
  { id: 'rice_ball', name: '든든한 주먹밥', emoji: '🍙', description: '꾹꾹 뭉친 간단한 주먹밥. 먹으면 HP 가 50 찬다.', category: 'goods' },
  { id: 'whetstone', name: '날 세우는 숫돌', emoji: '🗡️', description: '모험의 숲에서 쓰면 10분 동안 공격이 15% 세져요.', category: 'goods' },
  { id: 'fertilizer', name: '비료', emoji: '🌿', description: '내 집 발코니 밭에 주면 자라는 시간이 절반으로 줄어요. (칸마다 한 번)', category: 'goods' },
  { id: 'salt', name: '소금', emoji: '🧂', description: '요리에 간을 맞추는 하얀 소금.', category: 'ingredient' },
  { id: 'flour', name: '밀가루', emoji: '🌾', description: '빵과 케이크를 만들 때 쓰는 고운 밀가루.', category: 'ingredient' },
  { id: 'sugar', name: '설탕', emoji: '🍬', description: '달콤한 요리에 쓰는 설탕.', category: 'ingredient' },
  { id: 'salt_mushroom', name: '소금구이 버섯', emoji: '🥓', description: '소금을 솔솔 뿌려 구운 짭짤한 버섯. 먹으면 HP 가 70 찬다.', category: 'dish', sellable: true },
  { id: 'apple_bread', name: '사과 빵', emoji: '🍞', description: '사과 조각을 넣어 폭신하게 구운 빵. 먹으면 HP 가 90 찬다.', category: 'dish', sellable: true },
  { id: 'berry_cake', name: '산딸기 케이크', emoji: '🍰', description: '산딸기를 듬뿍 올린 케이크. HP 50 · MP 40.', category: 'dish', sellable: true },
  // 업데이트 22-B: 제철 채소와 씨앗 (텃밭·발코니 밭 작물은 activities.ts 의 GARDEN_CROPS, 제철은 crops.ts, 씨앗값·판매가는 shop.ts)
  { id: 'carrot', name: '당근', emoji: '🥕', description: '봄이 제철인 아삭한 당근. 제철에 심으면 더 빨리 자라요.', category: 'vegetable', sellable: true },
  { id: 'tomato', name: '토마토', emoji: '🍅', description: '여름이 제철인 새빨간 토마토.', category: 'vegetable', sellable: true },
  { id: 'pumpkin', name: '호박', emoji: '🎃', description: '가을이 제철인 동글동글 커다란 호박.', category: 'vegetable', sellable: true },
  { id: 'cabbage', name: '배추', emoji: '🥬', description: '겨울이 제철인 속이 꽉 찬 배추.', category: 'vegetable', sellable: true },
  { id: 'carrot_seed', name: '당근 씨앗', emoji: '🌱', description: '텃밭에 심고 물을 두 번 주면 당근이 자라요. (봄 제철)', category: 'seed' },
  { id: 'tomato_seed', name: '토마토 씨앗', emoji: '🌱', description: '텃밭에 심고 물을 두 번 주면 토마토가 열려요. (여름 제철)', category: 'seed' },
  { id: 'pumpkin_seed', name: '호박 씨앗', emoji: '🌱', description: '텃밭에 심고 물을 두 번 주면 호박 덩굴이 자라요. (가을 제철)', category: 'seed' },
  { id: 'cabbage_seed', name: '배추 씨앗', emoji: '🌱', description: '텃밭에 심고 물을 두 번 주면 배추가 자라요. (겨울 제철)', category: 'seed' },
  // 업데이트 22-B: 채소 요리 3가지 (만드는 법은 cooking.ts)
  { id: 'carrot_stirfry', name: '당근 볶음', emoji: '🥕', description: '달달하게 볶은 당근. 먹으면 HP 가 60 찬다.', category: 'dish', sellable: true },
  { id: 'tomato_soup', name: '토마토 수프', emoji: '🥣', description: '따끈하고 새콤한 토마토 수프. HP 60 · MP 20.', category: 'dish', sellable: true },
  { id: 'pumpkin_porridge', name: '호박죽', emoji: '🍯', description: '노랗고 달콤한 호박죽. 먹으면 HP 가 80 찬다.', category: 'dish', sellable: true },
  // 업데이트 22-C: 연못·강·바다의 계절 물고기 (나오는 때·곳은 fish.ts). 물고기는 예전처럼 팔지 않는다
  { id: 'freshwater_shrimp', name: '민물새우', emoji: '🦐', description: '여름 연못의 개구리밥 아래에 숨어 사는 작은 새우.', category: 'fish' },
  { id: 'goldfish', name: '금붕어', emoji: '🐡', description: '봄 연못에서 꼬리를 살랑이는 빨간 금붕어.', category: 'fish' },
  { id: 'pale_chub', name: '피라미', emoji: '🐟', description: '맑은 강물을 재빠르게 헤엄치는 피라미.', category: 'fish' },
  { id: 'mandarin_fish', name: '쏘가리', emoji: '🐟', description: '밤이 되면 강 바위 틈에서 나오는 무늬 물고기.', category: 'fish' },
  { id: 'sweetfish', name: '은어', emoji: '🎐', description: '여름 강에서 은빛으로 반짝이는 은어.', category: 'fish' },
  { id: 'smelt', name: '빙어', emoji: '🧊', description: '차가운 겨울 강을 좋아하는 투명한 빙어.', category: 'fish' },
  { id: 'mackerel', name: '고등어', emoji: '🐟', description: '바다에서 떼 지어 다니는 줄무늬 고등어.', category: 'fish' },
  { id: 'horse_mackerel', name: '전갱이', emoji: '🐠', description: '바닷가에서 자주 낚이는 반짝반짝 전갱이.', category: 'fish' },
  { id: 'pufferfish', name: '복어', emoji: '🐡', description: '여름 밤 바다에서 볼을 동그랗게 부풀리는 복어.', category: 'fish' },
  { id: 'squid', name: '오징어', emoji: '🦑', description: '밤바다 불빛을 따라 다가오는 오징어.', category: 'fish' },
  { id: 'rainbow_fish', name: '무지개 물고기', emoji: '🌈', description: '비 오는 날 바다에서 아주 가끔 보이는 일곱 빛깔 물고기.', category: 'fish' },
  // 업데이트 22-C: 마을 곤충 (나오는 때·곳은 bugs.ts). 잡으면 도감에 기록되고 가방에 들어간다
  { id: 'yellow_butterfly', name: '노랑나비', emoji: '🦋', description: '봄날 꽃밭을 팔랑팔랑 날아다니는 노랑나비.', category: 'bug', sellable: true },
  { id: 'ladybug', name: '무당벌레', emoji: '🐞', description: '동글동글 빨간 등에 까만 점이 콕콕.', category: 'bug', sellable: true },
  { id: 'honeybee', name: '꿀벌', emoji: '🐝', description: '꽃밭을 부지런히 오가는 꿀벌. 살살 잡아 주세요.', category: 'bug', sellable: true },
  { id: 'caterpillar', name: '애벌레', emoji: '🐛', description: '봄 풀밭을 꼬물꼬물 기어가는 초록 애벌레.', category: 'bug', sellable: true },
  { id: 'cicada', name: '매미', emoji: '🪲', description: '여름 낮 나무에서 맴맴 노래하는 매미.', category: 'bug', sellable: true },
  { id: 'rhino_beetle', name: '장수풍뎅이', emoji: '🪲', description: '여름 밤 나무에 나타나는 늠름한 장수풍뎅이.', category: 'bug', sellable: true },
  { id: 'firefly', name: '반딧불이', emoji: '✨', description: '여름 밤 물가에서 반짝반짝 빛나는 반딧불이.', category: 'bug', sellable: true },
  { id: 'dragonfly', name: '잠자리', emoji: '🪽', description: '가을 하늘 물가를 휙휙 나는 빨간 잠자리.', category: 'bug', sellable: true },
  { id: 'cricket', name: '귀뚜라미', emoji: '🦗', description: '가을밤 풀밭에서 귀뚤귀뚤 노래하는 귀뚜라미.', category: 'bug', sellable: true },
  { id: 'snow_moth', name: '눈꽃 나방', emoji: '❄️', description: '겨울에만 보이는 하얀 나방. 눈 오는 밤에 더 자주 나와요.', category: 'bug', sellable: true },
] as const satisfies readonly CollectibleDef[];
export type CollectibleId = (typeof COLLECTIBLES)[number]['id'];

export interface DecorationDef {
  id: string;
  name: string;
  emoji: string;
  description: string;
}

/** 마을에 놓을 수 있는 장식물 */
export const DECORATIONS = [
  { id: 'flower_pot', name: '꽃 화분', emoji: '🪴', description: '알록달록 꽃이 핀 작은 화분.' },
  { id: 'mushroom_lamp', name: '버섯 램프', emoji: '🍄', description: '밤이 되면 은은하게 빛날 것 같은 버섯 모양 등.' },
  { id: 'pinwheel', name: '바람개비', emoji: '🎐', description: '바람이 불면 빙글빙글 도는 바람개비.' },
  { id: 'wood_crate', name: '나무 상자', emoji: '📦', description: '무엇이든 담을 수 있는 튼튼한 나무 상자.' },
  // 업데이트 21-B: 마을 이벤트 한정 장식 (이벤트 보상으로만 받는다)
  { id: 'fishing_flag', name: '낚시 깃발', emoji: '🎏', description: '주말 낚시 대회 선물. 바람에 나부끼는 알록달록 깃발.' },
  { id: 'flower_arch', name: '꽃 아치', emoji: '🌸', description: '꽃 축제 선물. 꽃으로 예쁘게 엮은 둥근 아치.' },
  // 업데이트 25-B: 뚝딱의 대장간에서 구리·철로 만드는 장식 (만드는 법은 oreCrafts.ts)
  { id: 'copper_lantern', name: '구리 등불', emoji: '🏮', description: '구리로 두드려 만든 작은 등불. 밤이 되면 은은하게 켜져요.' },
  { id: 'iron_weathervane', name: '철 풍향계', emoji: '🌀', description: '튼튼한 철 풍향계. 바람이 불면 천천히 돌아요.' },
] as const satisfies readonly DecorationDef[];
export type DecorationId = (typeof DECORATIONS)[number]['id'];

const COLLECTIBLE_IDS: ReadonlySet<string> = new Set(COLLECTIBLES.map((c) => c.id));
const DECORATION_IDS: ReadonlySet<string> = new Set(DECORATIONS.map((d) => d.id));

export function isCollectibleId(value: unknown): value is CollectibleId {
  return typeof value === 'string' && COLLECTIBLE_IDS.has(value);
}
export function isDecorationId(value: unknown): value is DecorationId {
  return typeof value === 'string' && DECORATION_IDS.has(value);
}
export function getCollectible(id: string): CollectibleDef | undefined {
  return (COLLECTIBLES as readonly CollectibleDef[]).find((c) => c.id === id);
}
export function getDecoration(id: string): DecorationDef | undefined {
  return DECORATIONS.find((d) => d.id === id);
}

/** 처음 접속한 사람이 받는 선물 (계정당 한 번, DB 가 중복 지급을 막음) */
export const STARTER_KIT = {
  currency: 100,
  items: [
    { itemId: 'clover', quantity: 1 },
    { itemId: 'daisy', quantity: 3 },
  ],
  decorations: [
    { itemId: 'flower_pot', quantity: 2 },
    { itemId: 'mushroom_lamp', quantity: 1 },
    { itemId: 'pinwheel', quantity: 1 },
  ],
} as const satisfies {
  currency: number;
  items: readonly { itemId: CollectibleId; quantity: number }[];
  decorations: readonly { itemId: DecorationId; quantity: number }[];
};

/** 보상 한 묶음 (주민 선물, 낚시, 채집, 텃밭). DB 함수가 한 번에 가방·도감·도토리에 넣는다 */
export interface Reward {
  items: { itemId: CollectibleId; quantity: number }[];
  currency: number;
}
