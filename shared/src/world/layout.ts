/**
 * 마을 배치도 — 클라이언트(렌더링)와 서버(충돌·검증)가 함께 쓰는 "단일 진실 공급원".
 * 장소를 옮기려면 이 파일만 고치면 렌더링·충돌·나무 배치가 모두 따라간다.
 *
 *            북 (-z)
 *      ┌─────────────────────────┐
 *      │      숲속 산책로 (순환)      │
 *      │  주민의 집        플레이어 집 │
 *      │       ⛲ 중앙 광장         │
 *      │  텃밭              상점    │
 *      │    연못 ~~~ 강 ~~[다리]~~~~ │ → 해변으로 흐름
 *      │              꽃밭          │
 *      └─────────────────────────┘
 *            남 (+z)
 */
import { facing, localToWorld, vec2, type Vec2 } from '../math';

// ── 장소 ─────────────────────────────────────────────

export type PlaceId =
  | 'plaza'
  | 'pond'
  | 'playerHouses'
  | 'forestTrail'
  | 'flowerField'
  | 'shop'
  | 'villagerArea'
  | 'bridge'
  | 'smithy'
  | 'kitchen';

export interface Place {
  id: PlaceId;
  name: string;
  x: number;
  z: number;
  radius: number;
}

export const PLACES: readonly Place[] = [
  { id: 'plaza', name: '중앙 광장', x: 0, z: 0, radius: 6.5 },
  { id: 'pond', name: '작은 연못', x: -13, z: 11, radius: 5.5 },
  { id: 'playerHouses', name: '플레이어의 집', x: 15, z: -7, radius: 7 },
  { id: 'forestTrail', name: '숲속 산책로', x: 0, z: -21, radius: 9.5 },
  { id: 'flowerField', name: '꽃밭', x: 3.5, z: 23.5, radius: 5 },
  { id: 'shop', name: '작은 상점', x: 15, z: 8, radius: 5 },
  { id: 'villagerArea', name: '주민 마을', x: -16, z: -5, radius: 6.5 },
  { id: 'bridge', name: '나무다리', x: 2.3, z: 16, radius: 2.6 },
  // 업데이트 8-3C: 뚝딱의 야외 대장간 (smithy.ts 의 SMITHY 와 같은 자리)
  { id: 'smithy', name: '대장간', x: -23.1, z: 4.8, radius: 2.6 },
  // 업데이트 10: 모닥불 부엌 (kitchen.ts 의 KITCHEN 과 같은 자리)
  { id: 'kitchen', name: '모닥불 부엌', x: 18.5, z: 2.5, radius: 2.6 },
];

/** (x, z)가 속한 장소. 여러 곳에 걸치면 중심이 가장 가까운 곳. 없으면 null. */
export function findPlaceAt(x: number, z: number, margin = 1): Place | null {
  let best: Place | null = null;
  let bestDist = Infinity;
  for (const place of PLACES) {
    const d = Math.hypot(x - place.x, z - place.z);
    if (d <= place.radius + margin && d - place.radius < bestDist) {
      best = place;
      bestDist = d - place.radius;
    }
  }
  return best;
}

// ── 광장 · 연못 · 강 · 다리 ───────────────────────────────

export const PLAZA = { x: 0, z: 0, radius: 6.5, fountainRadius: 1.5 } as const;

export const POND = { x: -13, z: 11, waterRadius: 4.4, bankRadius: 5.2 } as const;

export const RIVER = {
  width: 2.6,
  /** 연못에서 시작해 섬 가장자리(반지름 30)에서 끝난다 */
  points: [
    vec2(-12, 12.6),
    vec2(-7.5, 14.6),
    vec2(-3, 15.6),
    vec2(2.3, 16),
    vec2(8, 16.6),
    vec2(14, 15.6),
    vec2(20, 16.4),
    vec2(24.4, 17.4),
  ] as readonly Vec2[],
  /** 섬 밖 해변을 지나 바다로 이어지는 하구 (장식용, 걸을 수 없는 구역) */
  mouth: [vec2(24.4, 17.4), vec2(28, 19.2), vec2(32.5, 21.5)] as readonly Vec2[],
} as const;

export const BRIDGE = {
  x: 2.3,
  z: 16,
  /** 길 방향(거의 남북)을 따라 놓인다 */
  rotY: Math.atan2(0.3, 4),
  length: 5,
  width: 2.0,
  /**
   * 발판 모양 (Bridge.tsx 그리기와 world/height.ts 발 높이 계산이 함께 쓴다).
   * 발판 i 의 "중심" 높이 = baseY + arch × (1 − (s/(length/2))²)  (가운데가 솟은 아치)
   */
  deck: {
    baseY: 0.12,
    arch: 0.4,
    planks: 11,
    /** 발판 두께 — 캐릭터는 중심이 아니라 윗면(중심 + 두께/2)에 선다 */
    plankThickness: 0.1,
    /** 발판 한 장이 자기 칸에서 차지하는 비율 (나머지는 틈) */
    plankFill: 0.92,
  },
  /** 다리 양 끝에서 땅으로 내려오는 나무 경사로의 길이 (발판 끝 높이 → 0) */
  rampLength: 0.6,
} as const;

// ── 건물 ─────────────────────────────────────────────

/** homeGate = 개인 집 입구 (마을에 하나, 모두에게 보인다. 쓰면 각자 자기 집으로 간다) */
export type BuildingKind = 'house' | 'villagerHouse' | 'shop' | 'homeGate';

export interface Building {
  id: string;
  kind: BuildingKind;
  name: string;
  x: number;
  z: number;
  /** 정면(문)이 광장을 향하도록 계산된 회전 */
  rotY: number;
  /** 로컬 x 방향 폭 */
  width: number;
  /** 로컬 z 방향 깊이 (정면 = +z) */
  depth: number;
}

function building(
  id: string,
  kind: BuildingKind,
  name: string,
  x: number,
  z: number,
  width: number,
  depth: number,
): Building {
  return { id, kind, name, x, z, width, depth, rotY: facing(x, z, PLAZA.x, PLAZA.z) };
}

export const BUILDINGS: readonly Building[] = [
  building('house-sky', 'house', '하늘색 지붕 집', 12, -10, 4, 4),
  building('house-peach', 'house', '복숭아색 지붕 집', 18, -3, 4, 4),
  building('villager-house', 'villagerHouse', '주민의 집', -15, -8, 4.4, 4),
  building('shop', 'shop', '작은 상점', 15, 8, 6, 4.5),
];

/**
 * 개인 집 입구 (개인 집 시스템 3단계): 플레이어 집 동네, 복숭아색 집 가는 길 옆의 나무 문.
 * 누가 지나가든 같은 문이지만, 들어가면 "그 사람 자기 집"으로 간다 (서버가 인증된 사용자로 정한다).
 * 정면(+z) = 길 쪽. 위치는 길·다리·강·연못·채집 자리·광장 입장 자리와 떨어진 빈터 (테스트로 확인).
 * 건물이 아니라서 BUILDINGS 에는 넣지 않는다 (마을 집 그리기·건물 충돌과 따로).
 */
export const HOME_GATE: Building = {
  id: 'home-gate',
  kind: 'homeGate',
  name: '내 집',
  x: 11.75,
  z: -0.5,
  rotY: facing(11.75, -0.5, 11.15, -3),
  /** 두 기둥 사이 폭 */
  width: 2.2,
  depth: 0.4,
};
/** 문 기둥 (로컬 x = ±이 값, 반지름 HOME_GATE_POST_R) */
export const HOME_GATE_POST_X = 1.15;
export const HOME_GATE_POST_R = 0.2;

export function getBuilding(id: string): Building {
  const found = BUILDINGS.find((b) => b.id === id);
  if (!found) throw new Error(`Unknown building: ${id}`);
  return found;
}

/** 건물 문 앞 지점 (길이 끝나는 곳) */
export function doorstep(b: Building, gap = 0.9): Vec2 {
  return localToWorld(b.x, b.z, b.rotY, 0, b.depth / 2 + gap);
}

/** 주민의 집 옆 텃밭 */
export const GARDEN = { x: -19.5, z: -1.5, width: 3.6, depth: 2.6, rotY: 0.25 } as const;

// ── 길 ───────────────────────────────────────────────

export interface PathDef {
  id: string;
  points: readonly Vec2[];
  width: number;
  closed?: boolean;
}

const FOREST_LOOP = { x: 0, z: -21, rx: 8, rz: 5.5 } as const;

function ellipseLoop(cx: number, cz: number, rx: number, rz: number, count: number): Vec2[] {
  // 북쪽 진입로와 만나는 남쪽 끝(각도 90°)에서 시작
  return Array.from({ length: count }, (_, i) => {
    const a = Math.PI / 2 + (i / count) * Math.PI * 2;
    return vec2(cx + Math.cos(a) * rx, cz + Math.sin(a) * rz);
  });
}

const houseSky = getBuilding('house-sky');
const housePeach = getBuilding('house-peach');
const villagerHouse = getBuilding('villager-house');
const shop = getBuilding('shop');

export const PATHS: readonly PathDef[] = [
  { id: 'to-houses', width: 1.8, points: [vec2(0, 0), vec2(6, -3.5), doorstep(houseSky)] },
  { id: 'to-house-peach', width: 1.6, points: [vec2(6, -3.5), vec2(11, -3), doorstep(housePeach)] },
  { id: 'to-shop', width: 1.8, points: [vec2(0, 0), vec2(7, 3.5), doorstep(shop)] },
  { id: 'to-villagers', width: 1.8, points: [vec2(0, 0), vec2(-7, -3.5), doorstep(villagerHouse)] },
  { id: 'to-pond', width: 1.6, points: [vec2(0, 0), vec2(-5.5, 4.5), vec2(-8.6, 7.6)] },
  {
    id: 'to-flowers',
    width: 1.8,
    points: [vec2(0, 0), vec2(1, 7), vec2(2, 12), vec2(2.3, 16), vec2(2.6, 20), vec2(3, 22.5)],
  },
  { id: 'to-forest', width: 1.8, points: [vec2(0, 0), vec2(0, -8), vec2(0, -15.5)] },
  {
    id: 'forest-loop',
    width: 1.5,
    closed: true,
    points: ellipseLoop(FOREST_LOOP.x, FOREST_LOOP.z, FOREST_LOOP.rx, FOREST_LOOP.rz, 14),
  },
];

// ── 소품 (벤치, 가로등, 표지판 등) ─────────────────────────

export type DecorKind = 'bench' | 'lamp' | 'signpost' | 'mailbox' | 'logSeat';

export interface Decor {
  id: string;
  kind: DecorKind;
  x: number;
  z: number;
  rotY: number;
  /** 표지판에 적힌 글 (상호작용으로 읽을 수 있음) */
  label?: string;
}

/** 소품별 충돌 모양 (로컬 좌표 기준) */
export const DECOR_COLLIDERS: Record<
  DecorKind,
  { type: 'circle'; r: number } | { type: 'box'; hw: number; hd: number }
> = {
  bench: { type: 'box', hw: 0.85, hd: 0.35 },
  lamp: { type: 'circle', r: 0.25 },
  signpost: { type: 'circle', r: 0.2 },
  mailbox: { type: 'circle', r: 0.25 },
  logSeat: { type: 'box', hw: 0.9, hd: 0.35 },
};

function onPlazaRing(id: string, kind: DecorKind, deg: number, r: number): Decor {
  const a = (deg * Math.PI) / 180;
  const x = Math.cos(a) * r;
  const z = Math.sin(a) * r;
  return { id, kind, x, z, rotY: facing(x, z, PLAZA.x, PLAZA.z) };
}

function mailboxFor(b: Building): Decor {
  const door = localToWorld(b.x, b.z, b.rotY, 1.6, b.depth / 2 + 0.8);
  return { id: `mailbox-${b.id}`, kind: 'mailbox', x: door.x, z: door.z, rotY: b.rotY };
}

/** 각도는 광장으로 들어오는 길들(-90°, -30°, 27°, 82°, 140°, 207°)을 피해서 골랐다 */
export const DECOR: readonly Decor[] = [
  ...[-120, -60, 54, 112, 180].map((deg, i) => onPlazaRing(`plaza-bench-${i}`, 'bench', deg, 5.2)),
  ...[-108, -12, 66, 162].map((deg, i) => onPlazaRing(`plaza-lamp-${i}`, 'lamp', deg, 6.0)),
  { id: 'sign-forest', kind: 'signpost', x: 1.5, z: -13.2, rotY: 0, label: '↑ 숲속 산책로 — 나무 사이를 한 바퀴 천천히 걸어 보세요.' },
  { id: 'sign-flowers', kind: 'signpost', x: 4.6, z: 20.2, rotY: Math.PI, label: '꽃밭 — 나비가 놀라지 않게 살금살금 걸어 주세요.' },
  { id: 'sign-pond', kind: 'signpost', x: -6.9, z: 8.6, rotY: 0.6, label: '작은 연못 — 연잎 위에서 쉬어 갈 개구리를 기다리는 중이에요.' },
  // 업데이트 3-C: 광산 입구 옆 표지판 (입구 정면에서 오른쪽 앞, 광장 쪽을 바라봄)
  { id: 'sign-mine', kind: 'signpost', x: -19.74, z: -7.78, rotY: 1.309, label: '⛏️ 광산 — 반짝이는 바위를 캐 보세요. 깊이 들어갈수록 귀한 광석이 나와요.' },
  { id: 'sign-villagers', kind: 'signpost', x: -10.6, z: -3.6, rotY: 1.2, label: '주민 마을 — 텃밭의 채소는 주민이 정성껏 기르고 있어요.' },
  mailboxFor(houseSky),
  mailboxFor(housePeach),
  mailboxFor(villagerHouse),
  { id: 'forest-log-1', kind: 'logSeat', x: -2.5, z: -21, rotY: 0.4 },
  { id: 'forest-log-2', kind: 'logSeat', x: 3, z: -22.5, rotY: -0.3 },
];
