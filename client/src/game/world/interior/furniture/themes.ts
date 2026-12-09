/**
 * 집마다 다른 가구 색 (배치·크기는 shared/world/interior.ts 의 HOUSE_FURNITURE).
 * 같은 가구 모델을 두 집이 함께 쓰고, 색·작은 모양 차이만 여기서 정한다.
 */
export interface InteriorTheme {
  /** 가구 원목 (밝은 면 / 기본 / 어두운 면) */
  woodLight: string;
  wood: string;
  woodDark: string;
  /** 침대 */
  mattress: string;
  blanket: string;
  blanketFold: string;
  pillow: string;
  /** 소파 몸통 · 방석 · 쿠션 */
  sofa: string;
  sofaSeat: string;
  cushion: string;
  /** 옷장 몸통 · 문 */
  wardrobe: string;
  wardrobeDoor: string;
  /** 주방 선반 몸통 · 문 */
  counter: string;
  counterDoor: string;
  /** 의자 방석 */
  seat: string;
  /** 러그: 배치 순서대로 [바깥 색, 안쪽 색] */
  rugs: readonly (readonly [string, string])[];
  lampShade: string;
  books: readonly string[];
  pot: string;
  leaf: readonly string[];
  flower: readonly string[];
  /** 포인트 색 (시계 테두리·작은 소품) */
  accent: string;
  /** 둥근 모양 (머리판·등받이·옷장 위가 아치형) */
  rounded: boolean;
  /** 책장 맨 위 장식 */
  shelfTop: 'plant' | 'bear';
}

export const INTERIOR_THEMES: Record<string, InteriorTheme> = {
  // 하늘색 지붕 집: 하늘색 · 크림 · 밝은 베이지 · 밝은 원목 · 민트 포인트
  'house-sky': {
    woodLight: '#ecd3b0',
    wood: '#dcb98f',
    woodDark: '#c49c74',
    mattress: '#fffaf2',
    blanket: '#9fd0f0',
    blanketFold: '#ffffff',
    pillow: '#fff6e6',
    sofa: '#f3e5cc',
    sofaSeat: '#fbf1de',
    cushion: '#9edcc4',
    wardrobe: '#f6ecda',
    wardrobeDoor: '#cfe7f7',
    counter: '#fbf3e4',
    counterDoor: '#a9dcc8',
    seat: '#b5e2f5',
    rugs: [
      ['#bfe6d4', '#e4f5ec'],
      ['#cfe6f5', '#f7efe0'],
    ],
    lampShade: '#fff3d6',
    books: ['#8ec5f0', '#9edcc4', '#f3d49a', '#ffffff', '#c7b6f0'],
    pot: '#f3e5cc',
    leaf: ['#7fc79a', '#8fd07c', '#6db896'],
    flower: ['#9fd8ff', '#ffffff'],
    accent: '#8ec5f0',
    rounded: false,
    shelfTop: 'plant',
  },
  // 복숭아색 지붕 집: 복숭아색 · 연한 분홍 · 크림 · 따뜻한 베이지 · 중간 톤 원목
  'house-peach': {
    woodLight: '#d7ab82',
    wood: '#bf8c63',
    woodDark: '#9f714e',
    mattress: '#fff6ee',
    blanket: '#ffbea4',
    blanketFold: '#ffdfe6',
    pillow: '#ffd6df',
    sofa: '#f7c4c8',
    sofaSeat: '#fbd7d6',
    cushion: '#ffae94',
    wardrobe: '#f8e6d4',
    wardrobeDoor: '#ffcfbd',
    counter: '#fbeee2',
    counterDoor: '#f6bfc6',
    seat: '#ffc9b6',
    rugs: [
      ['#f9cdd5', '#ffe9ea'],
      ['#ffd9c2', '#fff1e2'],
    ],
    lampShade: '#ffe4d6',
    books: ['#ffab92', '#f6bfc6', '#f3d49a', '#fff6ea', '#c9b6ff'],
    pot: '#f6c9b0',
    leaf: ['#8fcf88', '#a5da80', '#7fc79a'],
    flower: ['#ffb3c7', '#ff9fa0', '#fff1b8'],
    accent: '#ffab92',
    rounded: true,
    shelfTop: 'bear',
  },
  // 개인 집 'cozy-basic' 템플릿 (개인 집 시스템 3단계): 세이지 초록 · 크림 · 머스터드 포인트 · 꿀빛 원목
  'home-cozy-basic': {
    woodLight: '#e6c28f',
    wood: '#d1a56c',
    woodDark: '#b0844f',
    mattress: '#fffbf0',
    blanket: '#b7d89a',
    blanketFold: '#fff4d6',
    pillow: '#fdf3dc',
    sofa: '#c9ddb2',
    sofaSeat: '#e2edcf',
    cushion: '#f2c96b',
    wardrobe: '#f4ecd8',
    wardrobeDoor: '#d7e8c3',
    counter: '#f8f1e0',
    counterDoor: '#c3dcae',
    seat: '#f2d48a',
    rugs: [
      ['#d6e6bf', '#f4f8e8'],
      ['#f2d9a0', '#fff6dc'],
    ],
    lampShade: '#fff2cf',
    books: ['#a8cf8e', '#f2c96b', '#e8b4a0', '#fff6ea', '#9fc6e0'],
    pot: '#e9d6b4',
    leaf: ['#7fbf7a', '#94cc6e', '#6aae84'],
    flower: ['#fff1a8', '#ffffff'],
    accent: '#e8b04f',
    rounded: true,
    shelfTop: 'plant',
  },
};

export function interiorTheme(houseId: string): InteriorTheme {
  return INTERIOR_THEMES[houseId] ?? INTERIOR_THEMES['house-sky'];
}
