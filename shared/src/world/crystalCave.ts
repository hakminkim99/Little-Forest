/**
 * 업데이트 23-C: 수정 동굴 — 모험의 숲 깊은 곳 포탈(ADVENTURE_PORTAL)로만 오는 다음 지역.
 *  - 공간 id 'cave'. 모험의 숲처럼 별도 공간이라, 동굴 안 사람은 마을·숲에 보이지 않고 마을 활동은 서버가 거절한다.
 *  - 좌표는 마을·광산(-100,0)·모험의 숲(0,-140)·숨바꼭질 숲(0,140)·집들과 멀리 떨어진 (-100, -140) 둘레.
 *  - 서버(최종 이동)와 클라(예측 이동)가 같은 충돌체·범위를 쓴다 (movementOptionsFor('cave')).
 * 동굴 로컬 좌표: 출구 포탈 = +z 쪽 끝, 안쪽으로 갈수록 -z.
 * 구역: 입구 → 수정 숲 → 깊은 곳, 깊은 곳 끝에 보스 방 (수정 골렘왕, data/boss.ts).
 * 숲보다 몬스터가 훨씬 강하다 (data/monsters.ts). 쓰러지면 모험의 숲처럼 마을 분수 옆에서 깨어난다 (잃는 것 없음).
 */
import { createRng, type Vec2 } from '../math';
import { ADVENTURE_SPACE } from './adventure';
import type { Collider } from './colliders';

export const CAVE_SPACE = 'cave';
export const CAVE_NAME = '수정 동굴';
/** 들어왔을 때 들어간 사람에게만 보이는 안내 */
export const CAVE_ENTER_MESSAGE = '🔮 수정 동굴에 들어왔어요. 숲보다 훨씬 강해요!';
export const CAVE_ORIGIN: Vec2 = { x: -100, z: -140 };

/** 동굴 크기 (로컬 x = 폭, z = 깊이). 테두리는 바위벽 */
export const CAVE_FIELD = { width: 40, depth: 56, wallThickness: 0.8 } as const;

/** 출구 포탈 앞 거리 */
export const CAVE_EXIT_RANGE = 1.6;
/** 들어왔을 때 출구 포탈에서 이만큼 안쪽에 선다 */
const SPAWN_INSET = 3;
/** 출구 포탈 자리 (로컬, 벽에서 조금 안쪽) */
const EXIT_LOCAL = { x: 0, z: CAVE_FIELD.depth / 2 - 1.2 } as const;

/** 들어가기 전 확인창에서 권하는 장비 (칼·갑옷 등급, data/equipment.ts — 3 = 철) */
export const CAVE_RECOMMEND = { weaponTier: 3, armorTier: 3 } as const;
/** 포탈 앞 확인창 문구 */
export const CAVE_WARNING = '여기 몬스터는 숲보다 훨씬 강해요! (추천: 철 칼·철 갑옷 이상)';

export type CaveZone = 'entrance' | 'crystal' | 'depths';

/** 구역 (로컬 z 범위, 입구 쪽부터). 경계값은 깊은 쪽 구역에 들어간다 */
export const CAVE_ZONES: readonly { id: CaveZone; name: string; minZ: number; maxZ: number }[] = [
  { id: 'entrance', name: '입구', minZ: 8, maxZ: 28 },
  { id: 'crystal', name: '수정 숲', minZ: -12, maxZ: 8 },
  { id: 'depths', name: '깊은 곳', minZ: -28, maxZ: -12 },
];

export function caveZoneAtLocal(lz: number): CaveZone {
  if (lz > 8) return 'entrance';
  if (lz > -12) return 'crystal';
  return 'depths';
}

/** 월드 좌표 → 구역 */
export function caveZoneAt(x: number, z: number): CaveZone {
  void x;
  return caveZoneAtLocal(z - CAVE_ORIGIN.z);
}

/** 보스 방 (로컬, 깊은 곳 끝 가운데). 둘레는 비워 둔다 */
export const CAVE_BOSS_HOME = { x: 0, z: -21 } as const;
export const CAVE_BOSS_ROOM_RADIUS = 5;

/**
 * 몬스터가 사는 자리 (로컬). 순서: 입구 5 · 수정 숲 5 · 깊은 곳 4 (data/monsters.ts 의 CAVE_SPAWN_KINDS 와 같은 순서).
 * 순환 참조를 피하려고 여기에 숫자로 둔다.
 */
export const CAVE_MONSTER_HOMES: readonly { x: number; z: number }[] = [
  // 입구
  { x: -11, z: 20 },
  { x: 10, z: 19 },
  { x: -5, z: 13 },
  { x: 13, z: 12 },
  { x: -14, z: 10 },
  // 수정 숲
  { x: -10, z: 3 },
  { x: 11, z: 2 },
  { x: 2, z: 5 },
  { x: -13, z: -6 },
  { x: 9, z: -7 },
  // 깊은 곳
  { x: -12, z: -16 },
  { x: 12, z: -16 },
  { x: -14, z: -25 },
  { x: 14, z: -25 },
];

/** 부딪히는 수정 기둥·바위 하나 (로컬 좌표, 충돌 반지름) */
export interface CaveProp {
  id: string;
  kind: 'crystal' | 'rock' | 'stalagmite';
  x: number;
  z: number;
  r: number;
  scale: number;
  rotY: number;
  /** 수정 색 (0 = 하늘, 1 = 보라, 2 = 분홍) */
  hue: number;
}

/** 부딪히지 않는 꾸밈 (물웅덩이·빛 버섯) */
export interface CaveDecor {
  id: string;
  kind: 'pool' | 'mushroom';
  x: number;
  z: number;
  scale: number;
}

const PROP_SEED = 20270113;
/** 두 물체 사이 틈 (캐릭터 지름 0.9 보다 넉넉하게 → 어디든 걸어갈 수 있다) */
export const CAVE_PROP_GAP = 1.3;

const round = (v: number) => Math.round(v * 1000) / 1000;

function buildProps(): { props: CaveProp[]; decor: CaveDecor[] } {
  const rng = createRng(PROP_SEED);
  const { width: w, depth: d } = CAVE_FIELD;
  const props: CaveProp[] = [];
  const exitZ = d / 2;
  const clearOfSpecial = (x: number, z: number, r: number) => {
    // 출구에서 안쪽으로 난 길 (폭 6, 입구 쪽 10)
    if (z > exitZ - 10 && Math.abs(x) < 3 + r) return false;
    for (const h of CAVE_MONSTER_HOMES) if (Math.hypot(h.x - x, h.z - z) < r + 2.4) return false;
    if (Math.hypot(CAVE_BOSS_HOME.x - x, CAVE_BOSS_HOME.z - z) < CAVE_BOSS_ROOM_RADIUS + r) return false;
    return true;
  };
  const fits = (x: number, z: number, r: number) => {
    if (Math.abs(x) > w / 2 - r - 1.2 || Math.abs(z) > d / 2 - r - 1.2) return false;
    if (!clearOfSpecial(x, z, r)) return false;
    return props.every((p) => Math.hypot(p.x - x, p.z - z) >= p.r + r + CAVE_PROP_GAP);
  };
  const plan: { zone: CaveZone; count: number }[] = [
    { zone: 'entrance', count: 12 },
    { zone: 'crystal', count: 22 },
    { zone: 'depths', count: 16 },
  ];
  const radiusOf = (kind: CaveProp['kind'], scale: number) => (kind === 'crystal' ? 0.5 : kind === 'rock' ? 0.65 : 0.4) * scale;
  for (const p of plan) {
    const zone = CAVE_ZONES.find((z) => z.id === p.zone)!;
    let placed = 0;
    for (let attempt = 0; attempt < p.count * 60 && placed < p.count; attempt++) {
      const x = (rng() - 0.5) * w;
      const z = zone.minZ + rng() * (zone.maxZ - zone.minZ);
      const roll = rng();
      const kind: CaveProp['kind'] = p.zone === 'crystal' ? (roll < 0.65 ? 'crystal' : roll < 0.85 ? 'stalagmite' : 'rock') : roll < 0.4 ? 'crystal' : roll < 0.7 ? 'rock' : 'stalagmite';
      const scale = 0.85 + rng() * 0.6;
      const hue = Math.floor(rng() * 3);
      const r = radiusOf(kind, scale);
      if (!fits(x, z, r)) continue;
      props.push({ id: `cave-${kind}-${props.length}`, kind, x: round(x), z: round(z), r: round(r), scale: round(scale), rotY: round(rng() * Math.PI * 2), hue });
      placed++;
    }
  }
  // 꾸밈: 물웅덩이 6 · 빛 버섯 무리 18 (부딪히지 않지만 물체와 겹치지 않게)
  const decor: CaveDecor[] = [];
  const wanted: { kind: CaveDecor['kind']; count: number; r: number }[] = [
    { kind: 'pool', count: 6, r: 1.4 },
    { kind: 'mushroom', count: 18, r: 0.4 },
  ];
  for (const want of wanted) {
    let placed = 0;
    for (let attempt = 0; attempt < want.count * 60 && placed < want.count; attempt++) {
      const x = (rng() - 0.5) * (w - 4);
      const z = (rng() - 0.5) * (d - 4);
      const scale = 0.8 + rng() * 0.5;
      const r = want.r * scale;
      if (want.kind === 'pool' && !clearOfSpecial(x, z, r)) continue;
      if (props.some((p) => Math.hypot(p.x - x, p.z - z) < p.r + r + 0.2)) continue;
      if (decor.some((q) => Math.hypot(q.x - x, q.z - z) < r + 1)) continue;
      decor.push({ id: `cave-${want.kind}-${decor.length}`, kind: want.kind, x: round(x), z: round(z), scale: round(scale) });
      placed++;
    }
  }
  return { props, decor };
}

const BUILT = buildProps();
export const CAVE_PROPS: readonly CaveProp[] = BUILT.props;
export const CAVE_DECOR: readonly CaveDecor[] = BUILT.decor;

export interface CaveFieldDef {
  id: string;
  origin: Vec2;
  bounds: { type: 'rect'; minX: number; maxX: number; minZ: number; maxZ: number };
  colliders: readonly Collider[];
  /** 동굴 안 출구 포탈 (월드 좌표) */
  exit: Vec2;
  /** 들어왔을 때 서는 자리 (동굴 안쪽 = -z 를 바라봄) */
  spawn: { x: number; z: number; rotY: number };
}

function buildCave(): CaveFieldDef {
  const { width: w, depth: d, wallThickness: t } = CAVE_FIELD;
  const o = CAVE_ORIGIN;
  const wall = (x: number, z: number, hw: number, hd: number): Collider => ({ type: 'box', x, z, hw, hd, rotY: 0, tag: 'wall' });
  return {
    id: CAVE_SPACE,
    origin: o,
    bounds: { type: 'rect', minX: o.x - w / 2, maxX: o.x + w / 2, minZ: o.z - d / 2, maxZ: o.z + d / 2 },
    colliders: [
      wall(o.x, o.z - d / 2 - t / 2, w / 2 + t, t / 2),
      wall(o.x, o.z + d / 2 + t / 2, w / 2 + t, t / 2),
      wall(o.x - w / 2 - t / 2, o.z, t / 2, d / 2 + t),
      wall(o.x + w / 2 + t / 2, o.z, t / 2, d / 2 + t),
      ...CAVE_PROPS.map((p): Collider => ({ type: 'circle', x: o.x + p.x, z: o.z + p.z, r: p.r, tag: 'rock' })),
    ],
    exit: { x: o.x + EXIT_LOCAL.x, z: o.z + EXIT_LOCAL.z },
    spawn: { x: o.x + EXIT_LOCAL.x, z: o.z + EXIT_LOCAL.z - SPAWN_INSET, rotY: Math.PI },
  };
}

export const CAVE: CaveFieldDef = buildCave();

export function isCaveSpace(space: string): boolean {
  return space === CAVE_SPACE;
}

/** 업데이트 23-C: 몬스터와 싸울 수 있는 공간 (모험의 숲·수정 동굴) */
export function isBattleSpace(space: string): boolean {
  return space === ADVENTURE_SPACE || space === CAVE_SPACE;
}

/** (x, z)가 동굴 출구 포탈 앞인지 */
export function isAtCaveExit(x: number, z: number, range = CAVE_EXIT_RANGE): boolean {
  return Math.hypot(x - CAVE.exit.x, z - CAVE.exit.z) <= range;
}

/** 동굴 안 좌표인지 */
export function isInsideCave(x: number, z: number): boolean {
  const b = CAVE.bounds;
  return x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ;
}

const SPAWN_OFFSETS: readonly number[] = [0, 1.1, -1.1, 2.2, -2.2];
const SPAWN_CLEARANCE = 0.95;

/** 들어올 때 설 자리 — occupied: 동굴 안에 이미 있는 사람들의 위치 */
export function caveSpawnFor(occupied: readonly Vec2[]): { x: number; z: number; rotY: number } {
  const base = CAVE.spawn;
  for (const dx of SPAWN_OFFSETS) {
    const x = base.x + dx;
    if (occupied.every((p) => Math.hypot(p.x - x, p.z - base.z) >= SPAWN_CLEARANCE)) return { x, z: base.z, rotY: base.rotY };
  }
  return { ...base };
}

/** 확인창: 추천 장비보다 약하면 한 줄 더 (weaponTier·armorTier = 지금 장비 등급) */
export function cavePortalAdvice(weaponTier: number, armorTier: number): string | null {
  if (weaponTier >= CAVE_RECOMMEND.weaponTier && armorTier >= CAVE_RECOMMEND.armorTier) return null;
  return '⚠️ 지금 장비로는 많이 힘들 수 있어요. 대장장이 뚝딱에게 철 장비를 먼저 만들어 보세요.';
}
