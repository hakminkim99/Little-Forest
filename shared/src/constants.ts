/** 월드 크기 (1 유닛 ≈ 1m) */
export const WORLD = {
  /** 잔디 섬의 반지름 */
  GRASS_RADIUS: 30,
  /** 모래 해변 바깥 반지름 */
  BEACH_RADIUS: 34,
  /** 플레이어가 걸어다닐 수 있는 최대 반지름 (서버가 이 안으로 고정) */
  WALKABLE_RADIUS: 28.5,
  /** 월드 배치 난수 시드 — 바꾸면 나무·꽃 위치가 바뀐다 */
  SCATTER_SEED: 20261208,
} as const;

/** 마을 하나에 동시에 접속할 수 있는 최대 인원 */
export const MAX_PLAYERS = 8;

/** 플레이어 충돌 반지름 */
export const PLAYER_RADIUS = 0.45;

/** 플레이어 걷는 속도 (유닛/초). 서버도 이 값을 상한으로 검증한다. */
export const MOVE_SPEED = 4.2;
