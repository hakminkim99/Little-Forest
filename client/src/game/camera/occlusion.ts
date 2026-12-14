import * as THREE from 'three';
import { ADVENTURE, ADVENTURE_PROPS, BUILDINGS, distanceToSegment, worldToLocal, WORLD_PROPS } from '@little-forest/shared';

/**
 * 카메라와 캐릭터 사이를 가리는 큰 물체(건물·나무)를 단순한 기둥 모양으로 근사한 목록.
 * 실제 메시에 광선을 쏘는 대신 이 데이터로 계산해서 가볍고 예측 가능하다.
 */
type Occluder =
  | { type: 'circle'; x: number; z: number; r: number; h: number; bottom: number }
  | { type: 'box'; x: number; z: number; hw: number; hd: number; rotY: number; h: number };

const OCCLUDERS: Occluder[] = [
  ...BUILDINGS.map<Occluder>((b) => ({
    type: 'box',
    x: b.x,
    z: b.z,
    hw: b.width / 2 + 0.3,
    hd: b.depth / 2 + 0.3,
    rotY: b.rotY,
    h: b.kind === 'shop' ? 4.4 : 4.1,
  })),
  ...WORLD_PROPS.props
    .filter((p) => p.kind === 'roundTree' || p.kind === 'pineTree')
    // 나무는 줄기 아래(잎 아래쪽)로는 보이므로 잎 높이 구간만 가림으로 친다
    .map<Occluder>((p) => ({ type: 'circle', x: p.x, z: p.z, r: 1.05 * p.scale, h: 3.5 * p.scale, bottom: 1.2 * p.scale })),
  // 업데이트 8-3A: 모험의 숲 나무 (마을과 멀리 떨어진 좌표라 서로 섞이지 않는다)
  ...ADVENTURE_PROPS.filter((p) => p.kind === 'tree' || p.kind === 'pine').map<Occluder>((p) => ({
    type: 'circle',
    x: ADVENTURE.origin.x + p.x,
    z: ADVENTURE.origin.z + p.z,
    r: 1.0 * p.scale,
    h: 3.0 * p.scale,
    bottom: 1.0 * p.scale,
  })),
];

function boundingRadius(o: Occluder): number {
  return o.type === 'circle' ? o.r : Math.hypot(o.hw, o.hd);
}

function contains(o: Occluder, x: number, y: number, z: number): boolean {
  if (y > o.h) return false;
  if (o.type === 'circle') return y > o.bottom && Math.hypot(x - o.x, z - o.z) < o.r;
  const local = worldToLocal(o.x, o.z, o.rotY, x, z);
  return Math.abs(local.x) < o.hw && Math.abs(local.z) < o.hd;
}

const STEP = 0.2;
const MARGIN = 0.5;

/**
 * from(캐릭터 머리)에서 to(카메라가 가고 싶은 위치)까지 가는 동안 처음 부딪히는 물체 직전까지의 거리.
 * 가리는 것이 없으면 원래 거리 그대로.
 */
export function unobstructedDistance(from: THREE.Vector3, to: THREE.Vector3, minDistance: number): number {
  const full = from.distanceTo(to);
  if (full < 1e-3) return full;
  const a = { x: from.x, z: from.z };
  const b = { x: to.x, z: to.z };
  // 선분 근처의 물체만 골라서 검사
  const candidates = OCCLUDERS.filter((o) => distanceToSegment(o, a, b) < boundingRadius(o) + 0.1);
  if (candidates.length === 0) return full;

  const dir = new THREE.Vector3().subVectors(to, from).divideScalar(full);
  for (let t = STEP; t <= full; t += STEP) {
    const x = from.x + dir.x * t;
    const y = from.y + dir.y * t;
    const z = from.z + dir.z * t;
    if (candidates.some((o) => contains(o, x, y, z))) return Math.max(minDistance, t - MARGIN);
  }
  return full;
}
