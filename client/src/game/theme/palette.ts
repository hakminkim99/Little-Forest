/**
 * LITTLE FOREST 색상표. 3D 장면의 모든 색은 여기서 가져온다.
 * 색감을 바꾸고 싶으면 이 파일만 고치면 된다.
 */
export const palette = {
  // 하늘 · 빛
  skyTop: '#8fcbea',
  skyHorizon: '#fde9d4',
  fog: '#f4e4d6',
  sun: '#fff0d4',
  hemiSky: '#fff6e8',
  hemiGround: '#b5d69a',
  cloud: '#ffffff',

  // 바다 · 해변
  sea: '#7fcfd6',
  seaShallow: '#a9e4dc',
  foam: '#ffffff',
  sand: '#f6e3b8',
  cliff: '#c99b74',

  // 업데이트 19-B: 반려동물 공놀이 · 보물 찾기
  petBall: '#ff8fa8',
  petBallStripe: '#fff6e8',
  treasureSparkle: '#fff2a8',
  treasureGlow: '#ffd76a',
  digDust: '#c9a47c',

  // 잔디
  grass: '#a6d886',
  grassLight: '#c0e69d',
  grassDark: '#8cc978',
  tuft: '#8fcd77',

  // 길 · 돌
  path: '#efd6a8',
  pathEdge: '#dcbb8a',
  stone: '#f1e6d4',
  stoneAlt: '#e3d3bb',
  stoneDark: '#cdbba3',
  rock: ['#bdb6cf', '#c9c2d6', '#b1aac6'],

  // 물
  water: '#86d0e8',
  waterDeep: '#68bddc',
  bank: '#ead9ad',
  lily: '#8fcf88',

  // 업데이트 1: 은색 동전 (밝은 회색 + 약한 금속 광택)
  silverCoin: '#d9dee6',
  silverCoinShine: '#ffffff',
  // 업데이트 3-A: 광산 (동굴 바닥·벽 바위·굴 안의 어둠·랜턴 불빛·레일)
  mineFloor: '#5b4f48',
  mineFloorAlt: '#655850',
  mineRock: ['#7a6f6a', '#857a73', '#6c625e'],
  mineRockDark: '#4a413d',
  mineHole: '#17110e',
  mineLantern: '#ffc66e',
  mineRail: '#8a8f99',
  // 업데이트 24-B: 광산 포탈 (따뜻한 주황 고리 · 보라 빛) · 깊은 광산 수정 장식
  minePortal: { portal: '#c79bff', portalCore: '#fff0dc', portalRing: '#ffab5c', stones: ['#ffb870', '#b98cff'] as readonly string[] },
  mineCrystal: ['#8fe3ff', '#c8a2ff', '#ffb3e0'] as readonly string[],
  // 업데이트 3-B: 광석 바위에 박힌 색 점
  ore: { stoneRock: '#a39a92', coalRock: '#2b2725', copperRock: '#e3874a', ironRock: '#d9c7a8', goldRock: '#f5cf45', diamondRock: '#7fe0f2' },
  oreCrack: '#2a221e',
  // 업데이트 8-3A: 모험의 숲 (구역별 바닥·깊은 숲 잎·하늘)
  advGround: { meadow: '#b9e192', forest: '#94c97c', deep: '#6f9f6a' },
  advPath: '#dcc596',
  advDeepLeaf: ['#4f8f6a', '#5a9a72', '#46805f'],
  advSky: '#cfe9d9',
  advFogMeadow: '#e3f2dc',
  advFogDeep: '#6d8f78',
  // 업데이트 20-C: 숨바꼭질 숲 (밝고 포근하게) · 정자 지붕 · 숨는 자리 색
  hide: { ground: '#b4e08f', ground2: '#a3d482', path: '#e2cf9f', sky: '#dff2e4', fog: '#eaf6df', roof: '#e59a7c', hay: '#e9c96d', hayDark: '#c9a64d', crate: '#c99d74', rock: '#b8b0a6', log: '#b78860', hollow: '#8d6a4c', lobbyFloor: '#e7d6aa' },
  // 업데이트 23-C: 수정 동굴 (어둡지만 수정이 빛난다) · 포탈
  cave: {
    sky: '#1b2340',
    fog: '#273050',
    floor: '#2f3550',
    floorDeep: '#262b45',
    path: '#454b6a',
    wall: ['#3a3f5c', '#434866', '#363a55'],
    crystal: ['#8fe3ff', '#c8a2ff', '#ffb3e0'],
    crystalCore: ['#d9f6ff', '#eedcff', '#ffe0f2'],
    rock: ['#575c78', '#61668a', '#4e536d'],
    pool: '#3fb6d9',
    mushroomCap: '#7ff0e0',
    mushroomStem: '#d9e6ee',
    bossFloor: '#3c3566',
    portal: '#9ad8ff',
    portalCore: '#e9f8ff',
    portalRing: '#b48cff',
  },
  // 업데이트 8-3A: 몬스터 (귀엽게, 무섭지 않게)
  monster: {
    // 업데이트 23-C: 수정 동굴 몬스터
    snailBody: '#f2d3b0',
    snailShell: '#7ab8d9',
    batBody: '#6b5a8f',
    batWing: '#8a76b5',
    batGlow: '#ffe27a',
    golemStone: '#7f8aa8',
    golemStoneDark: '#646e8c',
    turtleSkin: '#9fd6a8',
    turtleShell: '#5d7fa8',
    turtleShellDark: '#4a6a90',
    kingStone: '#6c7699',
    crownGold: '#ffd36e',
    jelly: '#9be36b',
    jellyDark: '#6fbf4a',
    thornbean: '#6fbf5a',
    thornbeanPod: '#a7dc78',
    thorn: '#f3f0c8',
    shroomCap: '#ff7b72',
    shroomDot: '#fff6ea',
    shroomStem: '#fbe8cf',
    pebble: '#a8a39b',
    pebbleDark: '#8c877f',
    moss: '#7cbf6a',
    // 강한 몬스터: 도토리 기사 · 이끼 거인
    acorn: '#c58b4e',
    acornCap: '#8a5a32',
    acornCapDot: '#a8743f',
    leafShield: '#6fb24f',
    spear: '#9a6b3f',
    giantStone: '#8f9a8c',
    giantStoneDark: '#737d70',
    giantMoss: '#5fa85a',
    hpFillStrong: '#f2b53d',
    // 업데이트 17: 보스 숲지기 고목왕
    oakBark: '#7a5636',
    oakBarkDark: '#5a3d26',
    oakCut: '#d9b27c',
    oakCrown: '#4f9a4a',
    oakCrownLight: '#7cc062',
    oakBeard: '#6fae5a',
    hpFillBoss: '#c47bff',
    slam: '#ff6b5a',
    arenaStone: '#9aa39a',
    arenaGlow: '#fff3a8',
    eye: '#2b2622',
    cheek: '#ffb0b8',
    hpBack: '#3b3532',
    hpFill: '#ff6f7d',
  },

  // 업데이트 8-3B: 전투 (HP 빨강~분홍, MP 파랑, 숫자 팝업)
  combat: {
    hp: '#ff7a8c',
    hpLow: '#ff4d5e',
    mp: '#6aa8ff',
    damage: '#fff4c2',
    hurt: '#ff5d6c',
    coin: '#f2f4f7',
    poof: '#ffffff',
    // 업데이트 8-4: 먹었을 때 반짝 (💗 HP · 💙 MP)
    heal: '#ff9fb8',
    mana: '#8cc4ff',
  },

  // 나무
  trunk: '#a9785a',
  leaf: ['#8fd07c', '#a5da80', '#7fc79a', '#b8de7c'],
  pine: ['#6db896', '#7cc3a1', '#63aa8a', '#86c9a0'],
  fruit: '#ffab9a',
  bush: ['#93cf86', '#86c88f', '#a2d68a', '#8ccf9c'],
  mushroomCap: ['#ff9a9a', '#ffb98a'],
  mushroomStem: '#fff4e2',

  // 꽃 (shared/FLOWER_COLOR_COUNT 와 개수를 맞춘다)
  flower: ['#ffb3c7', '#ffd27f', '#c9b6ff', '#ffffff', '#ff9fa0', '#9fd8ff'],
  flowerCenter: '#ffe27a',
  stem: '#7cbf6a',

  // 나무 소품
  wood: '#c99d74',
  woodLight: '#ddb68c',
  woodDark: '#a57b57',

  // 업데이트 8-3C: 뚝딱의 대장간
  // 업데이트 25-C: 포근이네 상점 안 (따뜻한 원목·초록 천·과일 상자)
  shopInside: { counter: '#c99566', counterTop: '#e8c39a', cloth: '#8ccf8e', register: '#7fae74', registerKey: '#fff3d6', crate: '#c9a06a', apple: '#ff8a7a', lemon: '#ffe36e', seed: '#b7865a', mini: '#ffd9a8', hanger: '#a3784f', shirtA: '#ffb7c5', shirtB: '#a9d6ff', shirtC: '#c4e8a2', sign: '#fff4dc', signPost: '#b0835a', lamp: '#ffe7b0' },
  smithy: { stone: '#c8b8a6', stoneDark: '#a8978a', coal: '#3a302c', glow: '#ff9a4d', spark: '#ffd27a', anvil: '#5d5966', anvilTop: '#7a7684', leather: '#8a5a3b' },

  // 기타
  lampGlow: '#fff1b8',
  metal: '#6f6a7a',
  soil: '#b88a66',
  /** 업데이트 8-4: 텃밭 열매 나무 (복숭아 분홍 · 레몬 노랑) */
  gardenFruit: { peach: '#ffb3a7', peachBlush: '#ff8f8f', lemon: '#ffe45c', leaf: '#6fbf73' },
  /** 업데이트 22-C: 마을 곤충 (둥글고 밝은 색 — 무섭지 않게) */
  bug: {
    butterfly: '#ffe066',
    butterflyEdge: '#ffb84d',
    ladybug: '#ff6b5e',
    dot: '#3b3340',
    bee: '#ffd34d',
    beeStripe: '#5a4a3a',
    wing: '#f4fbff',
    caterpillar: '#8fd46a',
    caterpillarFace: '#c6ef8f',
    cicada: '#9a8a5c',
    beetle: '#7a5338',
    beetleShine: '#a87a55',
    firefly: '#6b5a48',
    fireflyGlow: '#fff58a',
    dragonfly: '#ff7f6a',
    cricket: '#8a9a4a',
    moth: '#f7f9ff',
    mothEdge: '#cfe3ff',
    eye: '#2e2a33',
  },
  focus: '#ffffff',
} as const;

export function pick<T>(list: readonly T[], index: number): T {
  return list[((index % list.length) + list.length) % list.length];
}
