/** 월드 크기 (1 유닛 ≈ 1m) */
export const WORLD = {
  /** 잔디 섬의 반지름 (업데이트 12: 30 → 42 로 넓힘) */
  GRASS_RADIUS: 42,
  /** 모래 해변 바깥 반지름 (업데이트 12: 34 → 46) */
  BEACH_RADIUS: 46,
  /** 플레이어가 걸어다닐 수 있는 최대 반지름 (서버가 이 안으로 고정. 업데이트 12: 28.5 → 40.5) */
  WALKABLE_RADIUS: 40.5,
  /**
   * 업데이트 12 이전의 섬 반지름. 원래 마을(안쪽 땅)의 나무·꽃은 이 반지름으로 예전과 똑같이 만들어서
   * 기존 나무·채집 자리의 id·위치가 하나도 바뀌지 않게 한다 (world/props.ts).
   */
  CORE_RADIUS: 30,
  /** 월드 배치 난수 시드 — 바꾸면 나무·꽃 위치가 바뀐다 */
  SCATTER_SEED: 20261208,
} as const;

/** 마을 하나에 동시에 접속할 수 있는 최대 인원 */
export const MAX_PLAYERS = 8;

/** 플레이어 충돌 반지름 */
export const PLAYER_RADIUS = 0.45;

/** 플레이어 걷는 속도 (유닛/초). 서버도 이 값을 상한으로 검증한다. */
export const MOVE_SPEED = 4.2;
