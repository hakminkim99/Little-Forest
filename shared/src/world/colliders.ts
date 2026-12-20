/**
 * 월드 충돌체 목록. 3단계(이동)에서 클라이언트 예측과 서버 검증이 이 목록을 똑같이 사용한다.
 * 물리 엔진 없이 원(circle)과 회전된 사각형(box)만으로 단순화했다.
 */
import { PLAYER_RADIUS, WORLD } from '../constants';
import { densifyPolyline, localToWorld, worldToLocal } from '../math';
import { BRIDGE, BUILDINGS, DECOR, DECOR_COLLIDERS, GARDEN, GARDEN_SCARECROW_LOCAL, GARDEN_WEST, HOME_GATE, HOME_GATE_POST_R, HOME_GATE_POST_X, PLAZA, POND, RIVER, STEPPING_STONES } from './layout';
import { PROP_COLLIDER_RADIUS, WORLD_PROPS, type GeneratedWorldProps } from './props';
import { MINE_ENTRANCE_COLLIDER } from './mine';
import { ADVENTURE_GATE_COLLIDERS } from './adventure';
import { SMITHY_COLLIDERS } from './smithy';
import { HIDE_PAVILION_COLLIDERS } from './hidePavilion';
import { KITCHEN_COLLIDERS } from './kitchen';

export type ColliderTag = 'building' | 'tree' | 'rock' | 'bush' | 'stump' | 'water' | 'fountain' | 'decor' | 'garden' | 'bridgeRail' | 'wall' | 'furniture' | 'villager';

export type Collider =
  | { type: 'circle'; x: number; z: number; r: number; tag: ColliderTag }
  | { type: 'box'; x: number; z: number; hw: number; hd: number; rotY: number; tag: ColliderTag };

const PROP_TAG = { roundTree: 'tree', pineTree: 'tree', rock: 'rock', bush: 'bush', stump: 'stump' } as const;

export function buildWorldColliders(worldProps: GeneratedWorldProps = WORLD_PROPS): Collider[] {
  const colliders: Collider[] = [];

  // 건물: 바닥 기초(+0.2)까지 포함한 사각형
  for (const b of BUILDINGS) {
    colliders.push({ type: 'box', x: b.x, z: b.z, hw: b.width / 2 + 0.2, hd: b.depth / 2 + 0.2, rotY: b.rotY, tag: 'building' });
  }

  // 광장 분수
  colliders.push({ type: 'circle', x: PLAZA.x, z: PLAZA.z, r: PLAZA.fountainRadius, tag: 'fountain' });

  // 연못
  colliders.push({ type: 'circle', x: POND.x, z: POND.z, r: POND.waterRadius, tag: 'water' });

  // 강: 촘촘한 원들로 표현. 다리 밑 구간과 (업데이트 12) 징검다리 구간은 비워서 건널 수 있게 한다.
  const riverR = RIVER.width / 2;
  const crossing = (c: { x: number; z: number; rotY: number; width: number; length: number }, p: { x: number; z: number }) => {
    const local = worldToLocal(c.x, c.z, c.rotY, p.x, p.z);
    return Math.abs(local.x) < c.width / 2 + riverR && Math.abs(local.z) < c.length / 2;
  };
  for (const p of densifyPolyline(RIVER.points, 0.5)) {
    if (crossing(BRIDGE, p) || crossing(STEPPING_STONES, p)) continue;
    colliders.push({ type: 'circle', x: p.x, z: p.z, r: riverR, tag: 'water' });
  }

  // 다리 난간: 다리 옆으로 떨어지지 않게
  for (const side of [-1, 1]) {
    const c = localToWorld(BRIDGE.x, BRIDGE.z, BRIDGE.rotY, side * (BRIDGE.width / 2 + 0.05), 0);
    colliders.push({ type: 'box', x: c.x, z: c.z, hw: 0.1, hd: BRIDGE.length / 2, rotY: BRIDGE.rotY, tag: 'bridgeRail' });
  }

  // 텃밭
  colliders.push({ type: 'box', x: GARDEN.x, z: GARDEN.z, hw: GARDEN.width / 2, hd: GARDEN.depth / 2, rotY: GARDEN.rotY, tag: 'garden' });
  // 업데이트 22-B: 새 밭 + 허수아비
  colliders.push({ type: 'box', x: GARDEN_WEST.x, z: GARDEN_WEST.z, hw: GARDEN_WEST.width / 2, hd: GARDEN_WEST.depth / 2, rotY: GARDEN_WEST.rotY, tag: 'garden' });
  {
    const sc = localToWorld(GARDEN_WEST.x, GARDEN_WEST.z, GARDEN_WEST.rotY, GARDEN_SCARECROW_LOCAL.x, GARDEN_SCARECROW_LOCAL.z);
    colliders.push({ type: 'circle', x: sc.x, z: sc.z, r: 0.22, tag: 'decor' });
  }

  // 벤치·가로등·표지판 등
  for (const d of DECOR) {
    const shape = DECOR_COLLIDERS[d.kind];
    if (shape.type === 'circle') colliders.push({ type: 'circle', x: d.x, z: d.z, r: shape.r, tag: 'decor' });
    else colliders.push({ type: 'box', x: d.x, z: d.z, hw: shape.hw, hd: shape.hd, rotY: d.rotY, tag: 'decor' });
  }

  // 광산 입구 바위 언덕 (업데이트 3-A). 굴 앞은 비어 있어 다가갈 수 있다
  colliders.push(MINE_ENTRANCE_COLLIDER);

  // 모험의 숲 입구 아치의 두 기둥 (업데이트 8-3A). 기둥 사이는 지나갈 수 있다
  colliders.push(...ADVENTURE_GATE_COLLIDERS);

  // 뚝딱의 야외 대장간: 화덕·모루·작업대 (업데이트 8-3C)
  colliders.push(...SMITHY_COLLIDERS);

  // 숨바꼭질 정자 기둥 (업데이트 20-C)
  colliders.push(...HIDE_PAVILION_COLLIDERS);

  // 모닥불 부엌: 손질대·솥·장작더미 (업데이트 10)
  colliders.push(...KITCHEN_COLLIDERS);

  // 개인 집 입구의 두 기둥 (문 사이는 지나갈 수 있다)
  for (const side of [-1, 1]) {
    const c = localToWorld(HOME_GATE.x, HOME_GATE.z, HOME_GATE.rotY, side * HOME_GATE_POST_X, 0);
    colliders.push({ type: 'circle', x: c.x, z: c.z, r: HOME_GATE_POST_R, tag: 'decor' });
  }

  // 나무·바위·덤불·그루터기
  for (const p of worldProps.props) {
    colliders.push({ type: 'circle', x: p.x, z: p.z, r: PROP_COLLIDER_RADIUS[p.kind] * p.scale, tag: PROP_TAG[p.kind] });
  }

  return colliders;
}

export const WORLD_COLLIDERS: readonly Collider[] = buildWorldColliders();

/** 반지름 r 원이 충돌체와 겹치는지 */
export function circleOverlapsCollider(x: number, z: number, r: number, c: Collider): boolean {
  if (c.type === 'circle') return Math.hypot(x - c.x, z - c.z) < r + c.r;
  const local = worldToLocal(c.x, c.z, c.rotY, x, z);
  const cx = Math.max(-c.hw, Math.min(c.hw, local.x));
  const cz = Math.max(-c.hd, Math.min(c.hd, local.z));
  return Math.hypot(local.x - cx, local.z - cz) < r;
}

/** (x, z)에 반지름 r 짜리가 서 있을 수 없는지 (맵 밖이거나 무언가와 겹침) */
export function isCircleBlocked(
  x: number,
  z: number,
  r: number = PLAYER_RADIUS,
  colliders: readonly Collider[] = WORLD_COLLIDERS,
): boolean {
  if (Math.hypot(x, z) > WORLD.WALKABLE_RADIUS - r) return true;
  return colliders.some((c) => circleOverlapsCollider(x, z, r, c));
}
