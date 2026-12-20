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
 *
 * 업데이트 12: 섬이 넓어져(반지름 30 → 42) 위 마을 바깥을 "섬 둘레길"(반지름 36.5)이 한 바퀴 돈다.
 *   북쪽 솔숲 언덕 · 동쪽 사과 과수원 · 남동쪽 징검다리와 바닷가 등대 · 서쪽 들꽃 언덕.
 *   예전 길·소품·강(CORE_*)은 그대로 두고, 새 것(OUTER_*)을 뒤에 붙인다 (props.ts 가 안쪽 나무를 예전과 똑같이 만들 수 있게).
 * 업데이트 14: 광산 입구를 섬 서쪽(주민 마을에서 서쪽으로 뻗은 광산 길 끝), 모험의 숲 입구를 북서쪽 솔숲 둘레길 옆으로 옮겼다.
 *   새 길·표지판은 ROUTE_* 에 따로 둔다 (나무 배치는 업데이트 12 그대로 두고, 새 길·입구에 걸리는 나무만 props.ts 가 뺀다).
 */
import { facing, localToWorld, vec2, type Vec2 } from '../math';
import { mineDoorstep } from './mine';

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
  | 'hidePavilion'
  | 'kitchen'
  // 업데이트 12: 넓어진 바깥 땅
  | 'pineHill'
  | 'orchard'
  | 'lighthouse'
  | 'meadow'
  | 'steppingStones';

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
  // 업데이트 20-C: 숨바꼭질 정자 (hidePavilion.ts 의 HIDE_PAVILION 과 같은 자리)
  { id: 'hidePavilion', name: '숨바꼭질 정자', x: -19, z: 22, radius: 2.6 },
  // 업데이트 10: 모닥불 부엌 (kitchen.ts 의 KITCHEN 과 같은 자리)
  { id: 'kitchen', name: '모닥불 부엌', x: 18.5, z: 2.5, radius: 2.6 },
  // 업데이트 12: 섬을 넓히며 생긴 바깥 땅 (섬 둘레길을 따라 한 바퀴)
  { id: 'pineHill', name: '솔숲 언덕', x: -12, z: -35, radius: 6.5 },
  { id: 'orchard', name: '사과 과수원', x: 36, z: -1.5, radius: 6 },
  { id: 'lighthouse', name: '바닷가 등대', x: 20.8, z: 33.3, radius: 4 },
  { id: 'meadow', name: '들꽃 언덕', x: -34, z: 13, radius: 6.5 },
  { id: 'steppingStones', name: '징검다리', x: 30.08, z: 20.68, radius: 2.2 },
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

/** 업데이트 12 이전의 강 (연못 → 옛 섬 가장자리). 안쪽 땅 나무 배치(props.ts)가 예전과 똑같이 나오도록 따로 둔다 */
const CORE_RIVER_POINTS: readonly Vec2[] = [
  vec2(-12, 12.6),
  vec2(-7.5, 14.6),
  vec2(-3, 15.6),
  vec2(2.3, 16),
  vec2(8, 16.6),
  vec2(14, 15.6),
  vec2(20, 16.4),
  vec2(24.4, 17.4),
];

/** 업데이트 12: 섬 둘레길이 강을 건너는 곳 (둘레길 반지름 36.5, 각도 34.5°) */
const STONES_ANGLE = (34.5 * Math.PI) / 180;
const STONES_AT = vec2(Math.round(36.5 * Math.cos(STONES_ANGLE) * 100) / 100, Math.round(36.5 * Math.sin(STONES_ANGLE) * 100) / 100);

export const RIVER = {
  width: 2.6,
  /** 옛 강 (업데이트 12 이전 섬 가장자리까지) — props.ts 의 안쪽 땅 배치 전용 */
  corePoints: CORE_RIVER_POINTS,
  /** 연못에서 시작해 섬 가장자리(반지름 42)에서 끝난다 (업데이트 12: 넓어진 땅을 지나 새 가장자리까지 이어짐) */
  points: [
    vec2(-12, 12.6),
    vec2(-7.5, 14.6),
    vec2(-3, 15.6),
    vec2(2.3, 16),
    vec2(8, 16.6),
    vec2(14, 15.6),
    vec2(20, 16.4),
    vec2(24.4, 17.4),
    vec2(27.6, 19),
    STONES_AT,
    vec2(32.6, 22.4),
    vec2(34.5, 23.75),
  ] as readonly Vec2[],
  /** 섬 밖 해변을 지나 바다로 이어지는 하구 (장식용, 걸을 수 없는 구역) */
  mouth: [vec2(34.5, 23.75), vec2(38.3, 26.4), vec2(43.6, 29.8)] as readonly Vec2[],
} as const;

/**
 * 업데이트 12: 섬 둘레길이 강을 건너는 징검다리.
 * 다리처럼 이 구간만 강 충돌을 비워서(colliders.ts) 납작한 돌을 밟고 건넌다. 돌은 물 높이라 발 높이는 그대로 0.
 * rotY = 걷는 방향 (로컬 +z), length = 걷는 방향 길이, width = 옆 폭
 */
export const STEPPING_STONES = {
  x: STONES_AT.x,
  z: STONES_AT.z,
  /** 둘레길 접선 방향 (시계 방향으로 걸을 때) */
  rotY: -STONES_ANGLE,
  length: 4.6,
  width: 1.6,
  /** 돌 개수 */
  stones: 5,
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
/**
 * 업데이트 22-B: 마을 텃밭 새 밭 (plot-6 ~ plot-11). 기존 밭 서쪽 바로 옆, 같은 크기·같은 방향
 * (기존 밭 기준 로컬 x -4.6, z -1.0). 나무·바위·채집 자리·길과 겹치지 않는 자리를 골랐다 (shared 테스트가 확인).
 * 나무·꽃 배치 생성(props.ts)에는 넣지 않는다 → 기존 나무·꽃의 id·자리가 그대로다.
 */
export const GARDEN_WEST = { x: -24.2, z: -1.33, width: 3.6, depth: 2.6, rotY: 0.25 } as const;
/** 새 밭의 허수아비 (밭 왼쪽 울타리 바깥, 밭 로컬 좌표) */
export const GARDEN_SCARECROW_LOCAL = { x: -2.3, z: -0.55 } as const;
/** 마을 텃밭 밭 두 개 (순서 = 칸 번호 순서: 0~5, 6~11) */
export const GARDEN_BEDS = [GARDEN, GARDEN_WEST] as const;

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

/** 업데이트 12 이전부터 있던 길 (안쪽 땅 나무 배치용으로 따로 둔다) */
export const CORE_PATHS: readonly PathDef[] = [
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

/** 업데이트 12: 섬 둘레길 (넓어진 바깥 땅을 한 바퀴 도는 길) */
export const COAST_TRAIL = { radius: 36.5, width: 1.6, segments: 48 } as const;

function circleLoop(r: number, count: number): Vec2[] {
  // 북쪽(각도 -90°, 숲길에서 올라오는 길이 닿는 곳)에서 시작해 시계 방향
  return Array.from({ length: count }, (_, i) => {
    const a = -Math.PI / 2 + (i / count) * Math.PI * 2;
    return vec2(Math.round(Math.cos(a) * r * 1000) / 1000, Math.round(Math.sin(a) * r * 1000) / 1000);
  });
}

/** 둘레길 위 각도 deg(°) 의 점 */
export function coastTrailPoint(deg: number, r: number = COAST_TRAIL.radius): Vec2 {
  const a = (deg * Math.PI) / 180;
  return vec2(Math.round(Math.cos(a) * r * 100) / 100, Math.round(Math.sin(a) * r * 100) / 100);
}

/** 업데이트 12: 새로 생긴 길 — 섬 둘레길과, 안쪽 마을에서 둘레길로 이어지는 두 갈래 */
export const OUTER_PATHS: readonly PathDef[] = [
  { id: 'coast-loop', width: COAST_TRAIL.width, closed: true, points: circleLoop(COAST_TRAIL.radius, COAST_TRAIL.segments) },
  // 숲속 산책로 북쪽 끝 → 솔숲 언덕
  { id: 'to-pine-hill', width: 1.5, points: [vec2(0, -FOREST_LOOP.rz + FOREST_LOOP.z), coastTrailPoint(-90)] },
  // 플레이어 집 동네(두 집 사이) → 과수원 북쪽
  { id: 'to-orchard', width: 1.5, points: [vec2(11, -3), vec2(15.5, -6), vec2(23.5, -11), vec2(24.5, -13), coastTrailPoint(-31)] },
];

/**
 * 업데이트 14: 광산 길 — 주민 마을 길에서 갈라져 주민의 집과 텃밭 사이를 지나 서쪽 광산 입구 앞까지.
 * 끝 무렵에서 한 갈래가 북서쪽으로 섬 둘레길에 닿는다 (둘레길을 따라 북쪽으로 가면 모험의 숲 입구).
 */
const MINE_STEP = mineDoorstep();
export const ROUTE_PATHS: readonly PathDef[] = [
  {
    id: 'to-mine',
    width: 1.5,
    points: [vec2(-9.72, -5.07), vec2(-13.6, -4.05), vec2(-18.3, -4.15), vec2(-22.6, -4.9), vec2(-25.6, -6), vec2(MINE_STEP.x, MINE_STEP.z)],
  },
  { id: 'mine-to-coast', width: 1.4, points: [vec2(-27.2, -5.66), vec2(-29.6, -9), coastTrailPoint(-162)] },
];

export const PATHS: readonly PathDef[] = [...CORE_PATHS, ...OUTER_PATHS, ...ROUTE_PATHS];

// ── 소품 (벤치, 가로등, 표지판 등) ─────────────────────────

export type DecorKind = 'bench' | 'lamp' | 'signpost' | 'mailbox' | 'logSeat' | 'lighthouse' | 'noticeBoard';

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
  lighthouse: { type: 'circle', r: 1.25 },
  noticeBoard: { type: 'box', hw: 0.8, hd: 0.18 },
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
export const CORE_DECOR: readonly Decor[] = [
  ...[-120, -60, 54, 112, 180].map((deg, i) => onPlazaRing(`plaza-bench-${i}`, 'bench', deg, 5.2)),
  ...[-108, -12, 66, 162].map((deg, i) => onPlazaRing(`plaza-lamp-${i}`, 'lamp', deg, 6.0)),
  { id: 'sign-forest', kind: 'signpost', x: 1.5, z: -13.2, rotY: 0, label: '↑ 숲속 산책로 — 나무 사이를 한 바퀴 천천히 걸어 보세요.' },
  { id: 'sign-flowers', kind: 'signpost', x: 4.6, z: 20.2, rotY: Math.PI, label: '꽃밭 — 나비가 놀라지 않게 살금살금 걸어 주세요.' },
  { id: 'sign-pond', kind: 'signpost', x: -6.9, z: 8.6, rotY: 0.6, label: '작은 연못 — 연잎 위에서 쉬어 갈 개구리를 기다리는 중이에요.' },
  { id: 'sign-villagers', kind: 'signpost', x: -10.6, z: -3.6, rotY: 1.2, label: '주민 마을 — 텃밭의 채소는 주민이 정성껏 기르고 있어요.' },
  mailboxFor(houseSky),
  mailboxFor(housePeach),
  mailboxFor(villagerHouse),
  { id: 'forest-log-1', kind: 'logSeat', x: -2.5, z: -21, rotY: 0.4 },
  { id: 'forest-log-2', kind: 'logSeat', x: 3, z: -22.5, rotY: -0.3 },
];

/**
 * 업데이트 14 이전 광산 표지판 자리. 지금은 그리지 않지만, 안쪽 땅 나무·꽃 배치(props.ts)가
 * 예전과 똑같이(같은 id·같은 자리) 나오도록 배치 계산에만 넣는다.
 */
export const LEGACY_LAYOUT_DECOR: readonly Decor[] = [
  { id: 'sign-mine-legacy', kind: 'signpost', x: -19.74, z: -7.78, rotY: 1.309 },
];

/** 바깥(섬 가장자리) 쪽을 바라보는 소품 — 둘레길 바깥 r 에, 각도 deg 에 */
function seaView(id: string, kind: DecorKind, deg: number, r: number, label?: string): Decor {
  const p = coastTrailPoint(deg, r);
  return { id, kind, x: p.x, z: p.z, rotY: facing(p.x, p.z, p.x * 2, p.z * 2), ...(label ? { label } : {}) };
}
/** 섬 가운데 쪽을 바라보는 소품 */
function islandView(id: string, kind: DecorKind, deg: number, r: number, label?: string): Decor {
  const p = coastTrailPoint(deg, r);
  return { id, kind, x: p.x, z: p.z, rotY: facing(p.x, p.z, 0, 0), ...(label ? { label } : {}) };
}

/** 업데이트 12: 바깥 땅의 소품 (둘레길 가로등·표지판·등대·쉼터) */
export const OUTER_DECOR: readonly Decor[] = [
  // 둘레길 가로등 (길 바깥쪽 가장자리, 8곳)
  ...[-67.5, -22.5, 22.5, 67.5, 112.5, 157.5, 202.5, 247.5].map((deg, i) => islandView(`coast-lamp-${i}`, 'lamp', deg, 38)),
  // 갈림길 표지판
  { id: 'sign-pine-hill', kind: 'signpost', x: 1.3, z: -33.6, rotY: 0, label: '솔숲 언덕 — 소나무 사이로 둘레길이 섬을 한 바퀴 돌아요. 버섯과 솔방울을 찾아보세요.' },
  islandView('sign-orchard', 'signpost', -26.5, 35, '사과 과수원 — 사과나무를 살살 흔들면 사과가 떨어져요. 둘레길을 따라 남쪽으로 가면 등대가 있어요.'),
  islandView('sign-stones', 'signpost', 30.5, 34.9, '징검다리 — 돌을 하나씩 밟고 개울을 건너요. 물에 빠지지 않게 조심!'),
  islandView('sign-meadow', 'signpost', 166, 35, '들꽃 언덕 — 바람에 흔들리는 들꽃 사이에서 쉬어 가세요.'),
  // 바닷가 등대와 바다를 보는 벤치
  seaView('lighthouse', 'lighthouse', 58, 39.3, '바닷가 등대 — 밤이 되면 불을 밝혀 섬을 지켜요.'),
  seaView('lighthouse-bench-0', 'bench', 51.5, 38.9),
  seaView('lighthouse-bench-1', 'bench', 64.5, 38.9),
  // 들꽃 언덕 쉼터
  seaView('meadow-bench-0', 'bench', 152, 38.9),
  islandView('meadow-log-0', 'logSeat', 172, 33.4),
  islandView('meadow-log-1', 'logSeat', 182, 33.6),
  // 솔숲 언덕 통나무 의자
  islandView('pine-log-0', 'logSeat', -118, 34),
  seaView('pine-bench-0', 'bench', -105, 38.9),
  // 과수원 끝 바다 전망 벤치
  seaView('orchard-bench-0', 'bench', 17, 38.9),
];

/** 업데이트 14: 옮긴 광산 입구 앞 표지판 (광산 길 북쪽 길가, 길을 바라봄) */
export const ROUTE_DECOR: readonly Decor[] = [
  {
    id: 'sign-mine',
    kind: 'signpost',
    x: -24,
    z: -7.5,
    rotY: 0,
    label: '⛏️ 광산 — 반짝이는 바위를 캐 보세요. 깊이 들어갈수록 귀한 광석이 나와요. 둘레길을 따라 북쪽으로 조금 가면 모험의 숲 입구가 있어요.',
  },
];

/**
 * 업데이트 18: 광장 동쪽 가장자리의 마을 게시판 (광장 가운데를 바라봄). 들어오는 길(-30°, 27°)과 가로등(-12°) 사이.
 * 광장 안이라 나무·꽃 배치와는 상관없다.
 */
export const NOTICE_BOARD: Decor = onPlazaRing('notice-board', 'noticeBoard', 7, 6.05);

export const DECOR: readonly Decor[] = [...CORE_DECOR, ...OUTER_DECOR, ...ROUTE_DECOR, NOTICE_BOARD];
