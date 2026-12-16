/**
 * 업데이트 6-1: 반려동물 — 종류·가격·수치의 한 곳 (서버·클라 공용).
 *
 * - 포근이의 도토리 상점에서 도토리로 산다. 같은 종류는 한 사람에 하나만, 여러 종류를 가질 수 있지만
 *   데리고 다니는 건 한 마리(player_progress.active_pet).
 * - 가격의 최종 판단은 DB 상품표(public.shop_products, 상품 id = `pet_` + 종류, 거래 종류 'pet')가 한다.
 *   이 파일의 PET_PRICES 와 정확히 같아야 한다 (테스트로 확인, supabase/migrations/20261222000000_pets.sql).
 * - 클라이언트는 요청 id·종류만 보낸다. 가격·잔액·보유 여부는 보내지 않는다 (보내도 쓰지 않는다).
 */

export const PET_KINDS = ['puppy', 'kitten', 'chick', 'hamster', 'duckling'] as const;
export type PetKind = (typeof PET_KINDS)[number];

export interface PetDef {
  kind: PetKind;
  name: string;
  emoji: string;
  description: string;
  /** 도토리 가격 */
  price: number;
}

export const PETS: Record<PetKind, PetDef> = {
  puppy: { kind: 'puppy', name: '강아지', emoji: '🐶', description: '꼬리를 살랑살랑 흔드는 다정한 강아지.', price: 200 },
  kitten: { kind: 'kitten', name: '아기 고양이', emoji: '🐈', description: '호기심 많은 작은 고양이. 가끔 혼자 딴짓을 해요.', price: 200 },
  chick: { kind: 'chick', name: '병아리', emoji: '🐥', description: '삐약삐약, 종종걸음으로 따라와요.', price: 120 },
  hamster: { kind: 'hamster', name: '햄스터', emoji: '🐹', description: '볼이 빵빵한 작은 친구. 해바라기씨를 좋아해요.', price: 150 },
  duckling: { kind: 'duckling', name: '아기 오리', emoji: '🦆', description: '뒤뚱뒤뚱, 연못 근처에서 신나 해요.', price: 180 },
};

/** 개당 도토리 (DB 상품표와 같아야 한다) */
export const PET_PRICES: Record<PetKind, number> = Object.fromEntries(PET_KINDS.map((k) => [k, PETS[k].price])) as Record<PetKind, number>;

/** 상품표의 반려동물 상품 id 접두사 (가구·채집물 id 와 겹치지 않게) */
export const PET_PRODUCT_PREFIX = 'pet_';

export function isPetKind(v: unknown): v is PetKind {
  return typeof v === 'string' && (PET_KINDS as readonly string[]).includes(v);
}

export function petProductId(kind: PetKind): string {
  return `${PET_PRODUCT_PREFIX}${kind}`;
}

/** 상품 id → 반려동물 종류 (반려동물 상품이 아니면 null) */
export function petKindFromProductId(productId: string): PetKind | null {
  if (!productId.startsWith(PET_PRODUCT_PREFIX)) return null;
  const kind = productId.slice(PET_PRODUCT_PREFIX.length);
  return isPetKind(kind) ? kind : null;
}

// ───────────── 업데이트 6-1B·1C 에서 쓰는 수치 ─────────────
/** 주인 뒤에서 이만큼 떨어져 따라온다 */
export const PET_FOLLOW_DISTANCE = 1.2;
/** 따라오는 최대 속도 (플레이어 걷기 4.2 보다 조금 빠르게 → 뒤처지지 않는다) */
export const PET_SPEED = 4.8;
/** 이보다 멀어지면 주인 곁으로 바로 옮긴다 (순간이동, 집·광산 출입 등) */
export const PET_TELEPORT_DISTANCE = 6;
/** 반려동물이 차지하는 반지름 (충돌체에서 밀어낼 때) */
export const PET_RADIUS = 0.2;
/** 쓰다듬기 등 상호작용 거리 */
export const PET_INTERACT_RANGE = 1.8;
/** 플레이어 캐릭터 대비 크기 (작게 → 플레이어 동물과 헷갈리지 않게) */
export const PET_SCALE = 0.45;

/** 구매에 성공했을 때 포근이 한마디 */
export const PET_SHOP_THANKS = '새 친구가 생겼네! 잘 돌봐 줘~ 🐾';

// ───────────── 내 반려동물 (서버 → 나에게만) ─────────────
export interface OwnedPet {
  kind: PetKind;
  /** 별명 (업데이트 19-A: 이름 짓기. 없으면 null) */
  nickname: string | null;
  acquiredAt: string;
  /** 업데이트 19-A: 친밀도 점수 (단계는 affinityLevel) */
  affinity: number;
  /** 업데이트 19-A: 오늘(한국 시간) 간식으로 친밀도가 오른 횟수 */
  treatsToday: number;
  /** 업데이트 19-A: 오늘 쓰다듬기로 오른 친밀도 점수 */
  touchToday: number;
  /** 업데이트 19-B: 오늘 공놀이로 오른 친밀도 점수 */
  playsToday: number;
  /** 업데이트 19-B: 오늘 보물을 주운 횟수 */
  digsToday: number;
}

export interface MyPets {
  pets: OwnedPet[];
  /** 데리고 다니는 반려동물 (null = 모두 쉬는 중) */
  activePet: PetKind | null;
}

/** 0 이상 정수만 (없거나 이상한 값은 0). 예전 서버가 보낸 값에는 이 칸들이 없다 */
function count(v: unknown, max: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(0, Math.floor(v))) : 0;
}

/** DB 함수(lf_my_pets 등)가 돌려준 값을 안전하게 읽는다. 모르는 종류는 버린다 */
export function parseMyPets(raw: unknown): MyPets {
  const r = (raw && typeof raw === 'object' ? raw : {}) as { pets?: unknown; activePet?: unknown };
  const pets: OwnedPet[] = [];
  if (Array.isArray(r.pets)) {
    for (const p of r.pets as Record<string, unknown>[]) {
      if (!p || !isPetKind(p.kind)) continue;
      pets.push({
        kind: p.kind,
        nickname: typeof p.nickname === 'string' ? p.nickname : null,
        acquiredAt: typeof p.acquiredAt === 'string' ? p.acquiredAt : '',
        affinity: count(p.affinity, 100000),
        treatsToday: count(p.treatsToday, 99),
        touchToday: count(p.touchToday, 99),
        playsToday: count(p.playsToday, 99),
        digsToday: count(p.digsToday, 99),
      });
    }
  }
  pets.sort((a, b) => PET_KINDS.indexOf(a.kind) - PET_KINDS.indexOf(b.kind));
  const activePet = isPetKind(r.activePet) && pets.some((p) => p.kind === r.activePet) ? r.activePet : null;
  return { pets, activePet };
}

// ───────────── 업데이트 6-1C: 쓰다듬기 ─────────────
// 간식 주기·이름·친밀도는 업데이트 19-A (petCare.ts) 에서 넣었다.
/** 쓰다듬었을 때 반응 (서버가 무작위로 고른다): 하트 뿅 · 폴짝 · 꼬리 흔들기 · 울음소리 */
export const PET_REACTIONS = ['heart', 'hop', 'wag', 'sound'] as const;
/**
 * 업데이트 19-A: 돌봄 반응. 간식 = eat(냠냠, 보통) · love(냠냠 + 큰 하트, 좋아하는 간식),
 * 업데이트 19-B: dig(땅 파기) · fetch(공놀이, seed 와 함께). 친밀도 단계가 오르면 내 반려동물 쓰다듬기에 spin(♥2) · sit(♥3) · shower(♥4, 단계가 오를 때도) · special(♥5) 이 더해진다.
 * 예전 화면은 모르는 반응을 isPetReaction 으로 걸러 무시한다.
 */
export const PET_CARE_REACTIONS = ['eat', 'love', 'spin', 'sit', 'shower', 'special', 'dig', 'fetch'] as const;
export type PetReaction = (typeof PET_REACTIONS)[number] | (typeof PET_CARE_REACTIONS)[number];

export const PET_SOUNDS: Record<PetKind, string> = {
  puppy: '멍멍!',
  kitten: '야옹~',
  chick: '삐약!',
  hamster: '찍찍!',
  duckling: '꽥꽥!',
};

/** 같은 사람이 다시 쓰다듬을 수 있을 때까지 (서버가 확인) */
export const PET_INTERACT_COOLDOWN_MS = 1500;
/**
 * 서버가 허용하는 "쓰다듬는 사람 ↔ 주인" 거리. 서버는 반려동물 위치를 모르므로(각 화면이 그린다)
 * 반려동물이 주인 뒤 PET_FOLLOW_DISTANCE 쯤에 있다고 보고 여유를 둔다.
 */
export const PET_INTERACT_SERVER_RANGE = PET_INTERACT_RANGE + PET_FOLLOW_DISTANCE + 0.8;

export function isPetReaction(v: unknown): v is PetReaction {
  return typeof v === 'string' && ((PET_REACTIONS as readonly string[]).includes(v) || (PET_CARE_REACTIONS as readonly string[]).includes(v));
}

/** ♥5 특별한 한마디 (종류마다) */
export const PET_SPECIAL_LINES: Record<PetKind, string> = {
  puppy: '멍! (제일 좋아해요!)',
  kitten: '야옹~ (…곁에 있을게)',
  chick: '삐약! (최고예요!)',
  hamster: '찍찍! (단짝이에요!)',
  duckling: '꽥! (함께라서 좋아요!)',
};

/** 반응 말풍선 글자: 하트는 💕, 간식은 😋💕·💖, 하트 샤워는 💕💕💕, 나머지는 그 종류의 울음소리 */
export function petReactionLine(kind: PetKind, reaction: PetReaction): string {
  switch (reaction) {
    case 'heart':
      return '💕';
    case 'eat':
      return '😋💕';
    case 'love':
      return '💖';
    case 'shower':
      return '💕💕💕';
    case 'spin':
      return '✨';
    case 'dig':
      return '🔍';
    case 'fetch':
      return '🎾';
    case 'special':
      return PET_SPECIAL_LINES[kind];
    default:
      return PET_SOUNDS[kind];
  }
}
