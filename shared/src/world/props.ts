/**
 * 나무·바위·덤불·꽃의 위치를 시드 난수로 생성한다.
 * 같은 시드면 클라이언트와 서버가 똑같은 결과를 얻으므로, 서버도 나무 충돌 위치를 안다.
 */
import { WORLD } from '../constants';
import { createRng, distance, distanceToPolyline, worldToLocal, type Vec2 } from '../math';
import { MINE_ENTRANCE } from './mine';
import { ADVENTURE_GATE, adventureDoorstep } from './adventure';
import {
  BRIDGE,
  BUILDINGS,
  CORE_DECOR,
  CORE_PATHS,
  GARDEN,
  GARDEN_WEST,
  LEGACY_LAYOUT_DECOR,
  OUTER_DECOR,
  OUTER_PATHS,
  PATHS,
  PLACES,
  PLAZA,
  POND,
  RIVER,
  ROUTE_DECOR,
  ROUTE_PATHS,
  STEPPING_STONES,
  type Decor,
  type PathDef,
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
 * 땅 판정에 쓰는 배치 묶음.
 * - CORE: 업데이트 12 이전의 섬(반지름 30)·길·강·소품 → 안쪽 땅의 나무·꽃이 예전과 똑같이(같은 id·같은 자리) 나온다
 * - FULL: 넓어진 섬 전체 → 바깥 땅 배치에 쓴다
 */
interface GroundLayout {
  radius: number;
  paths: readonly PathDef[];
  river: readonly Vec2[];
  decor: readonly Decor[];
}
// 업데이트 14: 배치 계산은 업데이트 12 때의 길·소품 그대로 (옮긴 광산 표지판의 옛 자리 포함, 새 광산 길 제외)
// → 나무·꽃 id 와 자리가 바뀌지 않는다. 새 길·광산 언덕·모험의 숲 아치에 걸리는 것만 clearRoutes 가 뺀다.
const CORE_GROUND: GroundLayout = {
  radius: WORLD.CORE_RADIUS,
  paths: CORE_PATHS,
  river: RIVER.corePoints,
  decor: [...CORE_DECOR, ...LEGACY_LAYOUT_DECOR],
};
const FULL_GROUND: GroundLayout = {
  radius: WORLD.GRASS_RADIUS,
  paths: [...CORE_PATHS, ...OUTER_PATHS],
  river: RIVER.points,
  decor: [...CORE_DECOR, ...LEGACY_LAYOUT_DECOR, ...OUTER_DECOR],
};

/**
 * (x, z)에 반지름 `clear`짜리 물체를 놓을 수 있는지.
 * margin 은 "길이나 건물에서 얼마나 떨어져야 하나"의 배율 (꽃은 작게, 나무는 크게).
 */
function isOpenGround(p: Vec2, clear: number, margin: number, avoidField: boolean, ground: GroundLayout = CORE_GROUND): boolean {
  if (Math.hypot(p.x, p.z) > ground.radius - 1.2 - clear) return false;
  if (distance(p, PLAZA) < PLAZA.radius + 0.3 + margin + clear) return false;
  for (const b of BUILDINGS) {
    if (distance(p, b) < Math.hypot(b.width, b.depth) / 2 + 0.4 + margin + clear) return false;
  }
  for (const path of ground.paths) {
    if (distanceToPolyline(p, path.points, path.closed) < path.width / 2 + 0.2 + margin * 0.5 + clear)
      return false;
  }
  if (distanceToPolyline(p, ground.river) < RIVER.width / 2 + 0.5 + margin * 0.5 + clear) return false;
  if (distance(p, POND) < POND.bankRadius + margin * 0.5 + clear) return false;
  if (distance(p, BRIDGE) < BRIDGE.length / 2 + 0.5 + clear) return false;
  if (distance(p, GARDEN) < Math.hypot(GARDEN.width, GARDEN.depth) / 2 + 0.3 + margin * 0.5 + clear)
    return false;
  for (const d of ground.decor) {
    // 등대는 크다 (충돌 반지름 1.25)
    const size = d.kind === 'lighthouse' ? 1.8 : 0.6;
    if (distance(p, d) < size + margin * 0.5 + clear) return false;
  }
  if (ground !== CORE_GROUND) {
    const s = STEPPING_STONES;
    if (distance(p, s) < s.length / 2 + 1 + clear) return false;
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
    const r = Math.sqrt(rng()) * WORLD.CORE_RADIUS; // 안쪽 땅 (업데이트 12 이전 섬)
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

  // 업데이트 12: 넓어진 바깥 땅 — 안쪽 땅을 다 만든 뒤, 다른 난수로 따로 만들어 뒤에 붙인다
  // (안쪽 나무·꽃의 id·자리는 위에서 예전과 똑같이 정해졌다)
  addOuterLand(seed, props, flowers);

  return {
    props: props.filter((p) => !blocksRoute(p, PROP_COLLIDER_RADIUS[p.kind] * p.scale)),
    flowers: flowers.filter((f) => f.inField || (!onOuterPath(f) && !blocksRoute(f, 0.15) && !onWestGarden(f))),
  };
}

/**
 * 업데이트 14: 옮긴 광산 입구·모험의 숲 아치와 새 광산 길에 걸리는 나무·바위·덤불·장식 꽃 (빼고 그린다).
 * 빼기만 하므로 남은 것들의 id·자리는 그대로다 (채집 기록이 이어진다).
 */
function blocksRoute(p: Vec2, radius: number): boolean {
  for (const path of ROUTE_PATHS) {
    if (distanceToPolyline(p, path.points, path.closed) < path.width / 2 + 0.3 + radius) return true;
  }
  for (const d of ROUTE_DECOR) {
    if (distance(p, d) < 0.9 + radius) return true;
  }
  // 광산 언덕 (언덕 상자 + 둘레 여유) 과 굴 앞 마당
  const m = worldToLocal(MINE_ENTRANCE.x, MINE_ENTRANCE.z, MINE_ENTRANCE.rotY, p.x, p.z);
  const pad = 0.5 + radius;
  if (Math.abs(m.x) < MINE_ENTRANCE.width / 2 + pad && Math.abs(m.z) < MINE_ENTRANCE.depth / 2 + pad) return true;
  if (Math.abs(m.x) < 1.2 + radius && m.z > 0 && m.z < MINE_ENTRANCE.depth / 2 + 2 + radius) return true;
  // 모험의 숲 아치: 기둥 둘레와, 아치에서 둘레길까지 걸어 나오는 앞마당
  const front = adventureDoorstep(2.4);
  if (distanceToPolyline(p, [ADVENTURE_GATE, front]) < ADVENTURE_GATE.width / 2 + 0.6 + radius) return true;
  return false;
}

/**
 * 업데이트 22-B: 새 마을 밭(GARDEN_WEST) 위에 놓이게 된 장식 꽃은 그리지 않는다 (빼기만 → 다른 것의 id·자리는 그대로).
 * 나무·바위·채집 자리는 처음부터 겹치지 않는 자리를 골랐다 (테스트가 확인).
 */
function onWestGarden(p: Vec2): boolean {
  const l = worldToLocal(GARDEN_WEST.x, GARDEN_WEST.z, GARDEN_WEST.rotY, p.x, p.z);
  return Math.abs(l.x) < GARDEN_WEST.width / 2 + 0.6 && Math.abs(l.z) < GARDEN_WEST.depth / 2 + 0.4;
}

/** 예전부터 있던 길가 들꽃(채집 안 되는 장식 꽃) 중 새 길 위에 놓이게 된 것은 그리지 않는다 */
function onOuterPath(p: Vec2): boolean {
  return PATHS.some((path) => !CORE_PATHS.includes(path) && distanceToPolyline(p, path.points, path.closed) < path.width / 2 + 0.2);
}

/** 각도 (도, -180~180). 0 = 동쪽(+x), 90 = 남쪽(+z), -90 = 북쪽 */
function angleDeg(p: Vec2): number {
  return (Math.atan2(p.z, p.x) * 180) / Math.PI;
}

/** 바깥 땅: 반지름 CORE_RADIUS 보다 바깥 */
function inOuterRing(p: Vec2): boolean {
  return Math.hypot(p.x, p.z) > WORLD.CORE_RADIUS - 0.2;
}

/**
 * 바깥 땅의 성격 (각도로 나눈다)
 * - 북쪽 솔숲 언덕: 빽빽한 소나무 숲 (-155° ~ -32°)
 * - 동쪽 사과 과수원: 줄 맞춘 사과나무 (-19° ~ 16°, 아래 ORCHARD_ROWS)
 * - 서쪽 들꽃 언덕: 나무 없이 트인 풀밭에 들꽃이 가득 (120° ~ 205°)
 * - 나머지(남쪽·북동·북서 가장자리): 마을처럼 둥근 나무가 드문드문
 */
export const OUTER_ZONES = {
  pineHill: { from: -155, to: -32 },
  orchard: { from: -19, to: 16 },
  meadow: { from: 120, to: 205 },
} as const;

function inZone(p: Vec2, zone: { from: number; to: number }): boolean {
  let a = angleDeg(p);
  if (a < zone.from) a += 360;
  return a >= zone.from && a <= zone.to;
}

/**
 * 바깥 땅의 땅 채집 자리 (들꽃·버섯·나뭇가지). data/activities.ts 가 기존 0~7번 뒤에 붙여 8번부터 쓴다.
 * 장식 꽃이 이 자리를 덮지 않도록 여기 둔다 (꽃 배치가 피해 간다).
 */
export const OUTER_GROUND_SPOTS = {
  // 들꽃 언덕과 남서쪽 둘레길 가
  wildflower: [[-38, 4], [-38, 10.5], [-24.5, 19], [-19.5, 26], [-31.5, 13], [-25, 30]],
  // 솔숲 언덕 나무 그늘
  mushroom: [[22, -22], [13, -31.5], [-30, -17.5], [29.5, -25.5]],
  // 솔숲 언덕과 남쪽 둘레길 가
  branch: [[-1.5, 38.5], [-18.5, -27], [7, 33.5], [-27.5, -21]],
} as const satisfies Record<string, readonly (readonly [number, number])[]>;

const OUTER_GROUND_POINTS: readonly Vec2[] = Object.values(OUTER_GROUND_SPOTS).flatMap((list) => list.map(([x, z]) => ({ x, z })));

/** 과수원 사과나무 줄: 둘레길 안쪽 줄(반지름 32.6)과 바깥쪽 줄(반지름 39.4) */
const ORCHARD_ROWS = [
  { r: 32.6, from: -17, to: 14, count: 6 },
  { r: 39.4, from: -17, to: 14, count: 7 },
] as const;

function addOuterLand(seed: number, props: ScatterProp[], flowers: FlowerSpot[]): void {
  const rng = createRng(seed + 12);

  const randomRingPoint = (): Vec2 => {
    const a = rng() * Math.PI * 2;
    const r0 = WORLD.CORE_RADIUS - 0.2;
    const r1 = WORLD.GRASS_RADIUS;
    const r = Math.sqrt(r0 * r0 + rng() * (r1 * r1 - r0 * r0));
    return { x: Math.cos(a) * r, z: Math.sin(a) * r };
  };
  const collidesWithProps = (p: Vec2, radius: number, spacing: number) =>
    props.some((o) => distance(p, o) < Math.max(spacing, radius + PROP_COLLIDER_RADIUS[o.kind] * o.scale));
  const nearFlower = (p: Vec2, radius: number) => flowers.some((f) => distance(p, f) < radius + 0.25);
  const push = (kind: PropKind, p: Vec2, scale: number, variant: number) => {
    props.push({ id: `${kind}-${props.length}`, kind, x: round(p.x), z: round(p.z), scale: round(scale), rotY: round(rng() * Math.PI * 2), variant });
  };

  // 1) 과수원: 줄 맞춘 사과나무 (variant 0 = 열매 나무 → 흔들면 사과)
  for (const row of ORCHARD_ROWS) {
    for (let i = 0; i < row.count; i++) {
      const deg = row.from + ((row.to - row.from) * i) / (row.count - 1);
      const a = (deg * Math.PI) / 180;
      const p = { x: Math.cos(a) * row.r, z: Math.sin(a) * row.r };
      const scale = 0.95 + rng() * 0.15;
      const radius = PROP_COLLIDER_RADIUS.roundTree * scale;
      if (!isOpenGround(p, radius, 0.6, true, FULL_GROUND) || collidesWithProps(p, radius, 2.4)) continue;
      push('roundTree', p, scale, 0);
    }
  }

  const scatter = (opt: ScatterOptions) => {
    let placed = 0;
    for (let attempt = 0; attempt < opt.count * 40 && placed < opt.count; attempt++) {
      const p = randomRingPoint();
      if (!opt.region(p)) continue;
      const kind = typeof opt.kind === 'function' ? opt.kind(rng) : opt.kind;
      const scale = opt.scale[0] + rng() * (opt.scale[1] - opt.scale[0]);
      const radius = PROP_COLLIDER_RADIUS[kind] * scale;
      if (!isOpenGround(p, radius, 1.0, true, FULL_GROUND)) continue;
      if (collidesWithProps(p, radius, opt.spacing) || nearFlower(p, radius)) continue;
      push(kind, p, scale, Math.floor(rng() * 4));
      placed++;
    }
  };

  const pine = (p: Vec2) => inZone(p, OUTER_ZONES.pineHill);
  const orchard = (p: Vec2) => inZone(p, OUTER_ZONES.orchard);
  const meadow = (p: Vec2) => inZone(p, OUTER_ZONES.meadow);
  const plain = (p: Vec2) => !pine(p) && !orchard(p) && !meadow(p);

  // 2) 솔숲 언덕: 소나무가 많은 숲 (북쪽이라 둥근 나무 variant 1 은 도토리나무가 된다)
  scatter({ kind: (r) => (r() < 0.75 ? 'pineTree' : 'roundTree'), count: 60, scale: [0.9, 1.4], spacing: 2.3, region: pine });
  scatter({ kind: 'stump', count: 4, scale: [0.8, 1.1], spacing: 1.5, region: pine });
  // 3) 남쪽·가장자리: 둥근 나무 드문드문
  scatter({ kind: 'roundTree', count: 16, scale: [0.8, 1.2], spacing: 3.6, region: plain });
  // 4) 바위·덤불 (들꽃 언덕엔 바위만 조금, 과수원엔 없음)
  scatter({ kind: 'rock', count: 12, scale: [0.6, 1.4], spacing: 2.4, region: (p) => !orchard(p) });
  scatter({ kind: 'bush', count: 18, scale: [0.7, 1.2], spacing: 1.8, region: (p) => !orchard(p) && !meadow(p) });

  // 5) 장식 꽃: 들꽃 언덕은 빽빽하게, 나머지 바깥 땅은 드문드문 (채집은 안 되는 장식 꽃)
  const flowerOk = (p: Vec2) => {
    if (!isOpenGround(p, 0.15, 0.2, true, FULL_GROUND)) return false;
    if (props.some((o) => distance(p, o) < PROP_COLLIDER_RADIUS[o.kind] * o.scale + 0.25)) return false;
    if (OUTER_GROUND_POINTS.some((g) => distance(p, g) < 0.8)) return false;
    return !flowers.some((f) => distance(p, f) < 0.38);
  };
  const addFlowers = (count: number, region: (p: Vec2) => boolean, scale: [number, number]) => {
    const target = flowers.length + count;
    for (let attempt = 0; attempt < count * 40 && flowers.length < target; attempt++) {
      const p = randomRingPoint();
      if (!region(p) || !flowerOk(p)) continue;
      flowers.push({
        id: `flower-${flowers.length}`,
        x: round(p.x),
        z: round(p.z),
        scale: round(scale[0] + rng() * (scale[1] - scale[0])),
        color: Math.floor(rng() * FLOWER_COLOR_COUNT),
        inField: false,
      });
    }
  };
  addFlowers(200, meadow, [0.8, 1.2]);
  addFlowers(70, (p) => !meadow(p) && inOuterRing(p), [0.7, 1.1]);
}

function round(v: number): number {
  return Math.round(v * 1000) / 1000;
}

/** 기본 시드로 생성된 월드 소품 (모듈 로드 시 한 번 계산) */
export const WORLD_PROPS: GeneratedWorldProps = generateWorldProps();
