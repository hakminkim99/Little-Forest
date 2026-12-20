/**
 * 업데이트 8-3A: 모험의 숲.
 *  - 공간 id 'adventure'. 광산처럼 별도 공간이라, 숲 안 사람은 마을에 보이지 않고 마을 활동은 서버가 거절한다.
 *  - 좌표는 마을·광산(-100,0)·공용 집(100,0)(100,30)·개인 집(100,-40) 과 멀리 떨어진 (0, -140) 둘레.
 *  - 서버(최종 이동)와 클라(예측 이동)가 같은 충돌체·범위를 쓴다 (movementOptionsFor('adventure')).
 * 숲 로컬 좌표: 입구(출구) = +z 쪽 끝, 안쪽으로 갈수록 -z.
 * 구역: 풀밭(입구 쪽, 밝음) → 숲 → 깊은 숲(나무가 빽빽하고 어두움). 구역마다 나오는 몬스터가 다르다 (data/monsters.ts).
 */
import { PLAYER_RADIUS } from '../constants';
import { createRng, localToWorld, worldToLocal, type Vec2 } from '../math';
import type { Collider } from './colliders';

export const ADVENTURE_SPACE = 'adventure';
export const ADVENTURE_NAME = '모험의 숲';
/** 들어왔을 때 들어간 사람에게만 보이는 안내 */
export const ADVENTURE_ENTER_MESSAGE = '⚔️ 모험의 숲에 들어왔어요. 몬스터를 조심하세요!';
export const ADVENTURE_ORIGIN: Vec2 = { x: 0, z: -140 };

/** 숲 크기 (로컬 x = 폭, z = 깊이). 테두리는 나무 울타리 */
export const ADVENTURE_FIELD = { width: 44, depth: 64, fenceThickness: 0.6 } as const;

/** 드나드는 곳 앞 거리 (광산·집 현관과 같은 값) */
export const ADVENTURE_DOOR_RANGE = 1.3;
/** 들어왔을 때 출구에서 이만큼 안쪽에 선다 */
const SPAWN_INSET = 2.8;

export type AdventureZone = 'meadow' | 'forest' | 'deep';

/** 구역 (로컬 z 범위, 입구 쪽부터). 경계값은 깊은 쪽 구역에 들어간다 */
export const ADVENTURE_ZONES: readonly { id: AdventureZone; name: string; minZ: number; maxZ: number }[] = [
  { id: 'meadow', name: '풀밭', minZ: 10, maxZ: 32 },
  { id: 'forest', name: '숲', minZ: -10, maxZ: 10 },
  { id: 'deep', name: '깊은 숲', minZ: -32, maxZ: -10 },
];

/** 로컬 z → 구역 */
export function zoneAtLocal(lz: number): AdventureZone {
  if (lz > 10) return 'meadow';
  if (lz > -10) return 'forest';
  return 'deep';
}

/** 월드 좌표 → 구역 */
export function adventureZoneAt(x: number, z: number): AdventureZone {
  void x;
  return zoneAtLocal(z - ADVENTURE_ORIGIN.z);
}

/** 숲 안 나무·바위 하나 (로컬 좌표, 충돌 반지름) */
export interface AdventureProp {
  id: string;
  kind: 'tree' | 'pine' | 'rock' | 'bush';
  x: number;
  z: number;
  r: number;
  scale: number;
  rotY: number;
}

/**
 * 비워 둘 자리 (로컬 좌표): 출구 앞 길, 몬스터가 사는 자리 (data/monsters.ts 의 MONSTER_SPAWNS 와 같은 값 — 테스트로 확인).
 * 몬스터 자리는 순환 참조를 피하려고 여기에 숫자로 둔다.
 */
export const ADVENTURE_MONSTER_HOMES: readonly { x: number; z: number }[] = [
  // 풀밭
  { x: -12, z: 21 },
  { x: 11, z: 20 },
  { x: -4, z: 15 },
  { x: 15, z: 13 },
  { x: -16, z: 12 },
  { x: 5, z: 12 },
  // 숲
  { x: -10, z: 4 },
  { x: 12, z: 3 },
  { x: 1, z: 6 },
  { x: -14, z: -5 },
  { x: 7, z: -5 },
  // 깊은 숲
  { x: -8, z: -18 },
  { x: 10, z: -22 },
  { x: -2, z: -27 },
];

/**
 * 몬스터 모두 늘리기 요청: 더 많이 나오도록 늘린 자리 (로컬 좌표).
 * 나무·바위 배치(시드)가 바뀌지 않게 위 목록과 따로 두고, 이미 비어 있는 곳만 골랐다 (테스트로 확인).
 * 순서: 풀밭 3 · 숲 4 (그중 2 = 도토리 기사) · 깊은 숲 4 (그중 2 = 이끼 거인).
 */
export const ADVENTURE_EXTRA_MONSTER_HOMES: readonly { x: number; z: number }[] = [
  // 풀밭
  { x: -16, z: 26 },
  { x: 18, z: 17 },
  { x: 6, z: 21 },
  // 숲
  { x: 1, z: 1 },
  { x: 18, z: 3 },
  { x: -14, z: 0 },
  { x: 11, z: -8 },
  // 깊은 숲
  { x: 2, z: -30 },
  { x: 15, z: -17 },
  { x: -16, z: -20 },
  { x: 2, z: -15 },
];

/**
 * 업데이트 17: 보스 "숲지기 고목왕"(data/boss.ts)이 사는 공터 (로컬 좌표) — 깊은 숲 끝 오른쪽.
 * 둘레 ADVENTURE_BOSS_ARENA_RADIUS 안의 나무·바위는 치운다 (나머지 나무 id·자리는 그대로).
 */
export const ADVENTURE_BOSS_HOME = { x: 15, z: -27.5 } as const;
export const ADVENTURE_BOSS_ARENA_RADIUS = 4;

/**
 * 업데이트 23-C: 수정 동굴(world/crystalCave.ts)로 가는 포탈 — 깊은 숲 끝 왼쪽 (보스 공터 반대편).
 * 둘레 ADVENTURE_PORTAL_CLEAR_RADIUS 안의 나무·바위는 보스 공터처럼 빼기만 한다 (다른 물체 id·자리는 그대로).
 * 포탈 자체는 부딪히지 않는 빛 고리다 (안에 서서 E).
 */
export const ADVENTURE_PORTAL = { x: -15, z: -28 } as const;
export const ADVENTURE_PORTAL_CLEAR_RADIUS = 2.6;
/** 포탈 앞으로 판단하는 거리 */
export const ADVENTURE_PORTAL_RANGE = 1.6;

/** 몬스터가 사는 모든 자리 (예전 자리 + 늘린 자리) */
export const ADVENTURE_ALL_MONSTER_HOMES: readonly { x: number; z: number }[] = [...ADVENTURE_MONSTER_HOMES, ...ADVENTURE_EXTRA_MONSTER_HOMES];

const PROP_SEED = 20261224;
/** 두 물체 사이 틈 (캐릭터 지름 0.9 보다 넉넉하게 → 숲 어디든 걸어서 갈 수 있다) */
export const ADVENTURE_PROP_GAP = 1.3;

function round(v: number): number {
  return Math.round(v * 1000) / 1000;
}

/**
 * 숲 안 나무·바위 (로컬 좌표). 시드로 정해져서 서버·클라가 같은 목록을 만든다.
 * 깊이 들어갈수록 빽빽하다. 출구 앞 길·몬스터 자리·울타리 둘레는 비우고, 어떤 두 물체 사이도 ADVENTURE_PROP_GAP 이상 띄운다.
 */
function buildProps(): AdventureProp[] {
  const rng = createRng(PROP_SEED);
  const { width: w, depth: d } = ADVENTURE_FIELD;
  const props: AdventureProp[] = [];
  const exitZ = d / 2;
  const fits = (x: number, z: number, r: number) => {
    if (Math.abs(x) > w / 2 - r - 1.2 || Math.abs(z) > d / 2 - r - 1.2) return false;
    // 출구에서 안쪽으로 난 길 (폭 6, 입구 쪽 10)
    if (z > exitZ - 10 && Math.abs(x) < 3 + r) return false;
    for (const h of ADVENTURE_MONSTER_HOMES) if (Math.hypot(h.x - x, h.z - z) < r + 2.4) return false;
    return props.every((p) => Math.hypot(p.x - x, p.z - z) >= p.r + r + ADVENTURE_PROP_GAP);
  };
  const plan: { zone: AdventureZone; count: number; pick: () => AdventureProp['kind'] }[] = [
    { zone: 'meadow', count: 14, pick: () => (rng() < 0.45 ? 'bush' : rng() < 0.6 ? 'tree' : 'rock') },
    { zone: 'forest', count: 34, pick: () => (rng() < 0.55 ? 'tree' : rng() < 0.7 ? 'pine' : rng() < 0.6 ? 'bush' : 'rock') },
    { zone: 'deep', count: 48, pick: () => (rng() < 0.7 ? 'pine' : rng() < 0.6 ? 'tree' : 'rock') },
  ];
  const radiusOf = (kind: AdventureProp['kind'], scale: number) =>
    (kind === 'tree' ? 0.55 : kind === 'pine' ? 0.45 : kind === 'rock' ? 0.6 : 0.5) * scale;
  for (const p of plan) {
    const zone = ADVENTURE_ZONES.find((z) => z.id === p.zone)!;
    let placed = 0;
    for (let attempt = 0; attempt < p.count * 60 && placed < p.count; attempt++) {
      const x = (rng() - 0.5) * w;
      const z = zone.minZ + rng() * (zone.maxZ - zone.minZ);
      const kind = p.pick();
      const scale = 0.85 + rng() * 0.5;
      const r = radiusOf(kind, scale);
      if (!fits(x, z, r)) continue;
      props.push({ id: `adv-${kind}-${props.length}`, kind, x: round(x), z: round(z), r: round(r), scale: round(scale), rotY: round(rng() * Math.PI * 2) });
      placed++;
    }
  }
  return props;
}

/** 업데이트 17: 보스 공터 안 물체는 빼기만 한다 (시드·다른 물체 id 는 그대로) */
function inBossArena(p: AdventureProp): boolean {
  return Math.hypot(p.x - ADVENTURE_BOSS_HOME.x, p.z - ADVENTURE_BOSS_HOME.z) < ADVENTURE_BOSS_ARENA_RADIUS + p.r;
}

/** 업데이트 23-C: 포탈 둘레 물체도 빼기만 한다 */
function inPortalClearing(p: AdventureProp): boolean {
  return Math.hypot(p.x - ADVENTURE_PORTAL.x, p.z - ADVENTURE_PORTAL.z) < ADVENTURE_PORTAL_CLEAR_RADIUS + p.r;
}

/** 업데이트 23-C 이전 물체 목록 (포탈 둘레를 빼기 전 — 테스트용: 남은 물체의 id·자리가 그대로인지) */
export const ADVENTURE_PROPS_BEFORE_PORTAL: readonly AdventureProp[] = buildProps().filter((p) => !inBossArena(p));

export const ADVENTURE_PROPS: readonly AdventureProp[] = ADVENTURE_PROPS_BEFORE_PORTAL.filter((p) => !inPortalClearing(p));

export interface AdventureFieldDef {
  id: string;
  origin: Vec2;
  bounds: { type: 'rect'; minX: number; maxX: number; minZ: number; maxZ: number };
  colliders: readonly Collider[];
  /** 숲 안 출구 (+z 쪽 울타리 가운데) */
  exit: Vec2;
  /** 들어왔을 때 서는 자리 (숲 안쪽 = -z 를 바라봄) */
  spawn: { x: number; z: number; rotY: number };
}

function buildAdventure(): AdventureFieldDef {
  const { width: w, depth: d, fenceThickness: t } = ADVENTURE_FIELD;
  const o = ADVENTURE_ORIGIN;
  const fence = (x: number, z: number, hw: number, hd: number): Collider => ({ type: 'box', x, z, hw, hd, rotY: 0, tag: 'wall' });
  return {
    id: ADVENTURE_SPACE,
    origin: o,
    bounds: { type: 'rect', minX: o.x - w / 2, maxX: o.x + w / 2, minZ: o.z - d / 2, maxZ: o.z + d / 2 },
    colliders: [
      fence(o.x, o.z - d / 2 - t / 2, w / 2 + t, t / 2),
      fence(o.x, o.z + d / 2 + t / 2, w / 2 + t, t / 2),
      fence(o.x - w / 2 - t / 2, o.z, t / 2, d / 2 + t),
      fence(o.x + w / 2 + t / 2, o.z, t / 2, d / 2 + t),
      ...ADVENTURE_PROPS.map((p): Collider => ({ type: 'circle', x: o.x + p.x, z: o.z + p.z, r: p.r, tag: p.kind === 'rock' ? 'rock' : p.kind === 'bush' ? 'bush' : 'tree' })),
    ],
    exit: { x: o.x, z: o.z + d / 2 },
    spawn: { x: o.x, z: o.z + d / 2 - SPAWN_INSET, rotY: Math.PI },
  };
}

export const ADVENTURE: AdventureFieldDef = buildAdventure();

export function isAdventureSpace(space: string): boolean {
  return space === ADVENTURE_SPACE;
}

/** (x, z)가 숲 안 출구 앞 range 안인지 */
export function isAtAdventureExit(x: number, z: number, range = ADVENTURE_DOOR_RANGE): boolean {
  return Math.hypot(x - ADVENTURE.exit.x, z - ADVENTURE.exit.z) <= range;
}

/** 모험의 숲 안 좌표인지 (숲 범위 안) */
export function isInsideAdventure(x: number, z: number): boolean {
  const b = ADVENTURE.bounds;
  return x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ;
}

/** 들어온 자리 둘레로 비켜 설 거리 (다른 사람과 겹치지 않게) */
export const ADVENTURE_SPAWN_OFFSETS: readonly number[] = [0, 1.1, -1.1, 2.2, -2.2];
const SPAWN_CLEARANCE = 0.95;

/** 들어올 때 설 자리 — occupied: 숲 안에 이미 있는 사람들의 위치 */
export function adventureSpawnFor(occupied: readonly Vec2[]): { x: number; z: number; rotY: number } {
  const base = ADVENTURE.spawn;
  for (const dx of ADVENTURE_SPAWN_OFFSETS) {
    const x = base.x + dx;
    if (occupied.every((p) => Math.hypot(p.x - x, p.z - base.z) >= SPAWN_CLEARANCE)) return { x, z: base.z, rotY: base.rotY };
  }
  return { ...base };
}

// ───────────── 마을 쪽 입구 (나무 아치) ─────────────

/**
 * 업데이트 14: 섬이 넓어져(업데이트 12) 아치를 섬 북서쪽 솔숲 언덕, 섬 둘레길 바로 안쪽으로 옮겼다.
 * - 예전 자리(-14.25, -21)는 길이 없는 숲속이라 찾기 어려웠고, 평화로운 숲속 산책로 바로 옆이었다.
 * - 지금은 둘레길을 걷다 보면 길가에서 바로 보이는 자리. 광산(서쪽)에서 둘레길로 조금만 북쪽으로 가면 닿는다.
 * 각도 -135°(북서쪽), 섬 가운데에서 33.3m. 정면(+z)이 둘레길(섬 바깥쪽)을 바라보고, 뒤는 빽빽한 솔숲이다.
 * 아치 기둥 둘만 충돌체 — 아치 아래(기둥 사이)에 서서 E 로 들어간다.
 */
const GATE_ANGLE = (-135 * Math.PI) / 180;
const GATE_RADIUS = 33.3;
const GATE_X = Math.round(Math.cos(GATE_ANGLE) * GATE_RADIUS * 100) / 100;
const GATE_Z = Math.round(Math.sin(GATE_ANGLE) * GATE_RADIUS * 100) / 100;
export const ADVENTURE_GATE = {
  id: 'adventure-gate',
  name: ADVENTURE_NAME,
  x: GATE_X,
  z: GATE_Z,
  /** 정면 = 섬 바깥쪽(둘레길) */
  rotY: Math.atan2(GATE_X, GATE_Z),
  /** 두 기둥 사이 폭 */
  width: 2.4,
  /** 아치 높이 */
  height: 2.8,
  /** 아치에 걸린 나무판 글 */
  label: '⚔️ 모험의 숲 — 몬스터가 살아요!',
} as const;
/** 기둥 (로컬 x = ±이 값, 반지름 ADVENTURE_GATE_POST_R) */
export const ADVENTURE_GATE_POST_X = 1.2;
export const ADVENTURE_GATE_POST_R = 0.25;

/** 아치 기둥 두 개 (마을 충돌 목록에 들어간다) */
export const ADVENTURE_GATE_COLLIDERS: readonly Collider[] = [-1, 1].map((side): Collider => {
  const c = localToWorld(ADVENTURE_GATE.x, ADVENTURE_GATE.z, ADVENTURE_GATE.rotY, side * ADVENTURE_GATE_POST_X, 0);
  return { type: 'circle', x: c.x, z: c.z, r: ADVENTURE_GATE_POST_R, tag: 'decor' };
});

/** 아치 가운데 */
export function adventureGatePoint(): Vec2 {
  return { x: ADVENTURE_GATE.x, z: ADVENTURE_GATE.z };
}

/** 업데이트 14 이전의 아치 자리 (옮기기 전 자리 — 테스트용) */
export const LEGACY_ADVENTURE_GATE: Vec2 = { x: -14.25, z: -21 };

/** 아치 앞 (나왔을 때 서는 자리, 둘레길 쪽) */
export function adventureDoorstep(gap = 1.2): Vec2 {
  return localToWorld(ADVENTURE_GATE.x, ADVENTURE_GATE.z, ADVENTURE_GATE.rotY, 0, gap);
}

/** (x, z)가 아치 앞 range 안인지 — 정면(둘레길 쪽, 아치 아래 포함)에 있을 때만 */
export function isAtAdventureGate(x: number, z: number, range = ADVENTURE_DOOR_RANGE): boolean {
  const local = worldToLocal(ADVENTURE_GATE.x, ADVENTURE_GATE.z, ADVENTURE_GATE.rotY, x, z);
  if (local.z < -PLAYER_RADIUS) return false;
  return Math.hypot(local.x, local.z) <= range;
}

// ───────────── 업데이트 23-C: 수정 동굴 포탈 (월드 좌표) ─────────────

/** 포탈 가운데 (월드 좌표) */
export function adventurePortalPoint(): Vec2 {
  return { x: ADVENTURE_ORIGIN.x + ADVENTURE_PORTAL.x, z: ADVENTURE_ORIGIN.z + ADVENTURE_PORTAL.z };
}

/** (x, z)가 포탈 앞(안)인지 */
export function isAtAdventurePortal(x: number, z: number, range = ADVENTURE_PORTAL_RANGE): boolean {
  const p = adventurePortalPoint();
  return Math.hypot(x - p.x, z - p.z) <= range;
}

/** 동굴에서 돌아왔을 때 서는 자리: 포탈 바로 앞 (숲 입구 쪽 = +z 를 바라봄) */
export function adventurePortalReturnPose(): { x: number; z: number; rotY: number } {
  const p = adventurePortalPoint();
  return { x: p.x, z: p.z + 2.2, rotY: 0 };
}
