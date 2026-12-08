/**
 * 나무·바위·덤불·꽃의 위치를 시드 난수로 생성한다.
 * 같은 시드면 클라이언트와 서버가 똑같은 결과를 얻으므로, 서버도 나무 충돌 위치를 안다.
 */
import { WORLD } from '../constants';
import { createRng, distance, distanceToPolyline, type Vec2 } from '../math';
import {
  BRIDGE,
  BUILDINGS,
  DECOR,
  GARDEN,
  PATHS,
  PLACES,
  PLAZA,
  POND,
  RIVER,
} from './layout';

export type PropKind = 'roundTree' | 'pineTree' | 'rock' | 'bush' | 'stump';

export interface ScatterProp {
  id: string;
  kind: PropKind;
  x: number;
  z: number;
  scale: number;
  rotY: number;
  /** 색/모양 변형 번호 (렌더링용) */
  variant: number;
}

export interface FlowerSpot {
  id: string;
  x: number;
  z: number;
  scale: number;
  /** 색상 팔레트 인덱스 */
  color: number;
  /** 꽃밭 안의 꽃인지 */
  inField: boolean;
}

/** 소품 종류별 충돌 반지름 (scale 1 기준) */
export const PROP_COLLIDER_RADIUS: Record<PropKind, number> = {
  roundTree: 0.45,
  pineTree: 0.4,
  rock: 0.55,
  bush: 0.5,
  stump: 0.38,
};

export const FLOWER_COLOR_COUNT = 6;

const flowerField = PLACES.find((p) => p.id === 'flowerField')!;
const FOREST_EDGE_Z = -11.5;

/**
 * (x, z)에 반지름 `clear`짜리 물체를 놓을 수 있는지.
 * margin 은 "길이나 건물에서 얼마나 떨어져야 하나"의 배율 (꽃은 작게, 나무는 크게).
 */
function isOpenGround(p: Vec2, clear: number, margin: number, avoidField: boolean): boolean {
  if (Math.hypot(p.x, p.z) > WORLD.GRASS_RADIUS - 1.2 - clear) return false;
  if (distance(p, PLAZA) < PLAZA.radius + 0.3 + margin + clear) return false;
  for (const b of BUILDINGS) {
    if (distance(p, b) < Math.hypot(b.width, b.depth) / 2 + 0.4 + margin + clear) return false;
  }
  for (const path of PATHS) {
    if (distanceToPolyline(p, path.points, path.closed) < path.width / 2 + 0.2 + margin * 0.5 + clear)
      return false;
  }
  if (distanceToPolyline(p, RIVER.points) < RIVER.width / 2 + 0.5 + margin * 0.5 + clear) return false;
  if (distance(p, POND) < POND.bankRadius + margin * 0.5 + clear) return false;
  if (distance(p, BRIDGE) < BRIDGE.length / 2 + 0.5 + clear) return false;
  if (distance(p, GARDEN) < Math.hypot(GARDEN.width, GARDEN.depth) / 2 + 0.3 + margin * 0.5 + clear)
    return false;
  for (const d of DECOR) {
    if (distance(p, d) < 0.6 + margin * 0.5 + clear) return false;
  }
  if (avoidField && distance(p, flowerField) < flowerField.radius + clear) return false;
  return true;
}

interface ScatterOptions {
  kind: PropKind | ((rng: () => number) => PropKind);
  count: number;
  scale: [number, number];
  spacing: number;
  region: (p: Vec2) => boolean;
}

export interface GeneratedWorldProps {
  props: ScatterProp[];
  flowers: FlowerSpot[];
}

export function generateWorldProps(seed: number = WORLD.SCATTER_SEED): GeneratedWorldProps {
  const rng = createRng(seed);
  const props: ScatterProp[] = [];

  const randomPoint = (): Vec2 => {
    const a = rng() * Math.PI * 2;
    const r = Math.sqrt(rng()) * WORLD.GRASS_RADIUS;
    return { x: Math.cos(a) * r, z: Math.sin(a) * r };
  };

  const collidesWithProps = (p: Vec2, radius: number, spacing: number) =>
    props.some((o) => distance(p, o) < Math.max(spacing, radius + PROP_COLLIDER_RADIUS[o.kind] * o.scale));

  const scatter = (opt: ScatterOptions) => {
    let placed = 0;
    for (let attempt = 0; attempt < opt.count * 40 && placed < opt.count; attempt++) {
      const p = randomPoint();
      if (!opt.region(p)) continue;
      const kind = typeof opt.kind === 'function' ? opt.kind(rng) : opt.kind;
      const scale = opt.scale[0] + rng() * (opt.scale[1] - opt.scale[0]);
      const radius = PROP_COLLIDER_RADIUS[kind] * scale;
      if (!isOpenGround(p, radius, 1.0, true)) continue;
      if (collidesWithProps(p, radius, opt.spacing)) continue;
      props.push({
        id: `${kind}-${props.length}`,
        kind,
        x: round(p.x),
        z: round(p.z),
        scale: round(scale),
        rotY: round(rng() * Math.PI * 2),
        variant: Math.floor(rng() * 4),
      });
      placed++;
    }
  };

  const inForest = (p: Vec2) => p.z < FOREST_EDGE_Z;
  const outsideForest = (p: Vec2) => p.z >= FOREST_EDGE_Z;

  // 1) 북쪽 숲: 빽빽한 침엽수 + 둥근 나무
  scatter({
    kind: (r) => (r() < 0.62 ? 'pineTree' : 'roundTree'),
    count: 60,
    scale: [0.85, 1.35],
    spacing: 2.3,
    region: inForest,
  });
  // 2) 마을 곳곳의 둥근 나무
  scatter({ kind: 'roundTree', count: 30, scale: [0.8, 1.2], spacing: 3.4, region: outsideForest });
  // 3) 바위
  scatter({ kind: 'rock', count: 16, scale: [0.6, 1.3], spacing: 2.2, region: () => true });
  // 4) 덤불
  scatter({ kind: 'bush', count: 28, scale: [0.7, 1.2], spacing: 1.6, region: () => true });
  // 5) 숲속 그루터기
  scatter({ kind: 'stump', count: 6, scale: [0.8, 1.1], spacing: 1.5, region: inForest });

  // 꽃: 꽃밭은 빽빽하게, 나머지는 드문드문
  const flowers: FlowerSpot[] = [];
  const flowerOk = (p: Vec2, inField: boolean) => {
    if (!isOpenGround(p, 0.15, inField ? 0 : 0.2, !inField)) return false;
    if (props.some((o) => distance(p, o) < PROP_COLLIDER_RADIUS[o.kind] * o.scale + 0.25)) return false;
    return !flowers.some((f) => distance(p, f) < 0.38);
  };
  for (let attempt = 0; attempt < 4000 && flowers.length < 150; attempt++) {
    const a = rng() * Math.PI * 2;
    const r = Math.sqrt(rng()) * (flowerField.radius - 0.3);
    const p = { x: flowerField.x + Math.cos(a) * r, z: flowerField.z + Math.sin(a) * r };
    if (!flowerOk(p, true)) continue;
    // 꽃밭은 색깔별로 구역이 나뉘도록 각도로 색을 정함
    const color = Math.floor(((a / (Math.PI * 2)) * FLOWER_COLOR_COUNT + rng() * 0.6) % FLOWER_COLOR_COUNT);
    flowers.push({ id: `flower-${flowers.length}`, x: round(p.x), z: round(p.z), scale: round(1.25 + rng() * 0.45), color, inField: true });
  }
  const fieldCount = flowers.length;
  for (let attempt = 0; attempt < 6000 && flowers.length < fieldCount + 130; attempt++) {
    const p = randomPoint();
    if (!flowerOk(p, false)) continue;
    flowers.push({
      id: `flower-${flowers.length}`,
      x: round(p.x),
      z: round(p.z),
      scale: round(0.7 + rng() * 0.4),
      color: Math.floor(rng() * FLOWER_COLOR_COUNT),
      inField: false,
    });
  }

  return { props, flowers };
}

function round(v: number): number {
  return Math.round(v * 1000) / 1000;
}

/** 기본 시드로 생성된 월드 소품 (모듈 로드 시 한 번 계산) */
export const WORLD_PROPS: GeneratedWorldProps = generateWorldProps();
