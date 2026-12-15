/**
 * 업데이트 8-3C: 뚝딱의 야외 대장간 (텃밭 서쪽 외곽, 연못 가는 길 바깥. 업데이트 14부터 바로 북쪽에 광산 길이 지난다).
 * 정면(+z)이 광장을 바라본다. 왼쪽부터 화덕 · 모루 · 작업대, 대장장이는 그 앞에 선다.
 * 자리는 길·채집 장소·다른 주민 산책 구역·광산 굴 입구와 떨어진 곳 (smithy.test.ts 에서 확인).
 */
import { localToWorld, type Vec2 } from '../math';
import type { Collider } from './colliders';

const SMITHY_X = -23.5;
const SMITHY_Z = 5;

export const SMITHY = {
  id: 'smithy',
  name: '대장간',
  x: SMITHY_X,
  z: SMITHY_Z,
  rotY: Math.atan2(0 - SMITHY_X, 0 - SMITHY_Z),
  label: '🔨 대장간',
} as const;

/** 대장간 물건 (로컬 좌표, 정면 +z). 화면 그리기와 충돌체가 같이 쓴다 */
export const SMITHY_PARTS = {
  forge: { x: -1.15, z: -0.35, hw: 0.6, hd: 0.5 },
  anvil: { x: 0.25, z: 0.05, r: 0.32 },
  bench: { x: 1.3, z: -0.35, hw: 0.6, hd: 0.32 },
} as const;

function world(local: { x: number; z: number }): Vec2 {
  return localToWorld(SMITHY.x, SMITHY.z, SMITHY.rotY, local.x, local.z);
}

/** 화덕·모루·작업대 (마을 충돌 목록에 들어간다) */
export const SMITHY_COLLIDERS: readonly Collider[] = (() => {
  const { forge, anvil, bench } = SMITHY_PARTS;
  const f = world(forge);
  const a = world(anvil);
  const b = world(bench);
  return [
    { type: 'box', x: f.x, z: f.z, hw: forge.hw, hd: forge.hd, rotY: SMITHY.rotY, tag: 'decor' },
    { type: 'circle', x: a.x, z: a.z, r: anvil.r, tag: 'decor' },
    { type: 'box', x: b.x, z: b.z, hw: bench.hw, hd: bench.hd, rotY: SMITHY.rotY, tag: 'decor' },
  ];
})();

/** 대장장이가 서는 자리 (모루 앞) */
export function smithyFront(gap = 1.5): Vec2 {
  return world({ x: 0, z: gap });
}

/** 화덕 불 (화면에서 빛·불똥 위치) */
export function smithyForgePoint(): Vec2 {
  return world(SMITHY_PARTS.forge);
}
