/**
 * 업데이트 20-C: 마을의 "숨바꼭질 정자".
 * 마을 남서쪽 빈터(연못 아래쪽, 길·채집 장소·주민 산책 구역과 떨어진 곳)에 서 있는 작은 정자. 정면(+z)이 광장을 바라본다.
 * 정자 안(가운데)에서 E 를 누르거나 두리에게 "놀러 들어가기"를 고르면 숨바꼭질 숲(world/hideSeek.ts)으로 들어간다.
 * 네 기둥만 충돌체라 사방으로 드나들 수 있다. 자리는 hidePavilion.test.ts 에서 확인한다.
 */
import { localToWorld, type Vec2 } from '../math';
import type { Collider } from './colliders';

const PAVILION_X = -19;
const PAVILION_Z = 22;

export const HIDE_PAVILION = {
  id: 'hide-pavilion',
  name: '숨바꼭질 정자',
  x: PAVILION_X,
  z: PAVILION_Z,
  /** 정면 = 광장 쪽 */
  rotY: Math.atan2(0 - PAVILION_X, 0 - PAVILION_Z),
  /** 기둥 사이 폭(x)·깊이(z) */
  width: 3.4,
  depth: 3,
  label: '🙈 숨바꼭질 정자',
} as const;

/** 정자 가운데에서 이 거리 안이면 E 로 들어갈 수 있다 */
export const HIDE_GATE_RANGE = 2;

/** 기둥 네 개 (로컬 좌표) */
export const HIDE_PAVILION_POSTS: readonly Vec2[] = [
  { x: -HIDE_PAVILION.width / 2, z: -HIDE_PAVILION.depth / 2 },
  { x: HIDE_PAVILION.width / 2, z: -HIDE_PAVILION.depth / 2 },
  { x: -HIDE_PAVILION.width / 2, z: HIDE_PAVILION.depth / 2 },
  { x: HIDE_PAVILION.width / 2, z: HIDE_PAVILION.depth / 2 },
];
export const HIDE_PAVILION_POST_R = 0.22;

/** 기둥 네 개 (마을 충돌 목록에 들어간다) */
export const HIDE_PAVILION_COLLIDERS: readonly Collider[] = HIDE_PAVILION_POSTS.map((p): Collider => {
  const c = localToWorld(HIDE_PAVILION.x, HIDE_PAVILION.z, HIDE_PAVILION.rotY, p.x, p.z);
  return { type: 'circle', x: c.x, z: c.z, r: HIDE_PAVILION_POST_R, tag: 'decor' };
});

/** 정자 가운데 (E 로 들어가는 자리) */
export function hidePavilionGatePoint(): Vec2 {
  return { x: HIDE_PAVILION.x, z: HIDE_PAVILION.z };
}

/** (x, z)가 정자 안쪽·둘레 range 안인지 */
export function isAtHideGate(x: number, z: number, range = HIDE_GATE_RANGE): boolean {
  return Math.hypot(x - HIDE_PAVILION.x, z - HIDE_PAVILION.z) <= range;
}

/** 숲에서 나왔을 때 서는 자리: 정자 앞(광장 쪽) */
export function hideDoorstep(gap = 2.6): Vec2 {
  return localToWorld(HIDE_PAVILION.x, HIDE_PAVILION.z, HIDE_PAVILION.rotY, 0, gap);
}
