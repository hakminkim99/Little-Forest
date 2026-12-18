/**
 * 업데이트 20-C: 숨바꼭질 숲.
 *  - 공간 id 'hideseek'. 광산·모험의 숲처럼 별도 공간이라 숲 안 사람은 마을에 보이지 않고 마을 활동은 서버가 거절한다.
 *  - 좌표는 마을·광산(-100,0)·집(100,*)·모험의 숲(0,-140)과 멀리 떨어진 (0, 140) 둘레.
 *  - 서버(최종 이동)와 클라(예측 이동)가 같은 충돌체·범위를 쓴다 (movementOptionsFor('hideseek')).
 * 숲 로컬 좌표: 출구·대기 정자 = +z 쪽 끝, 숨는 자리는 안쪽(-z).
 * 숨는 자리 12곳은 한 자리에 여러 명이 숨어도 된다 (자리가 찼다고 거절하면 거기 누가 있다는 정보가 새므로).
 */
import { createRng, type Vec2 } from '../math';
import type { Collider } from './colliders';

export const HIDE_SPACE = 'hideseek';
export const HIDE_NAME = '숨바꼭질 숲';
/** 들어왔을 때 들어간 사람에게만 보이는 안내 */
export const HIDE_ENTER_MESSAGE = '🙈 숨바꼭질 숲에 놀러 왔어요. 정자에서 친구들과 시작해 보세요!';
export const HIDE_ORIGIN: Vec2 = { x: 0, z: 140 };

/** 숲 크기 (반지름 18 공터). 테두리는 나무 울타리 */
export const HIDE_FIELD = { width: 36, depth: 36, fenceThickness: 0.6 } as const;

/** 드나드는 곳 앞 거리 (광산·집 현관과 같은 값) */
export const HIDE_DOOR_RANGE = 1.3;

/** 대기 정자 (로컬 좌표 직사각). 이 안에서 참가자 목록을 보고 시작한다 */
export const HIDE_LOBBY = { minX: -5, maxX: 5, minZ: 9.5, maxZ: 17.5 } as const;
/** 대기 정자 기둥 (로컬 좌표) */
export const HIDE_LOBBY_POSTS: readonly Vec2[] = [
  { x: -4.6, z: 10 },
  { x: 4.6, z: 10 },
  { x: -4.6, z: 16.4 },
  { x: 4.6, z: 16.4 },
];
export const HIDE_LOBBY_POST_R = 0.25;
/** 스스로 나온 사람이 서는 중립 지점 (대기 정자 가운데) — 나온 자리가 어디였는지 드러나지 않게 */
export const HIDE_NEUTRAL: Vec2 = { x: 0, z: 13 };

/** 숨는 자리·찾는 자리에서 이 거리 안이어야 한다 (자리 가운데 기준) */
export const HIDE_SPOT_RANGE = 2.6;
/** 서버 검사 여유 (내 화면이 서버보다 조금 앞서 있을 수 있어서) */
export const HIDE_SPOT_SERVER_SLACK = 0.5;

export type HideSpotKind = 'bush' | 'log' | 'rock' | 'hollowTree' | 'haystack' | 'crate';

export interface HideSpot {
  id: string;
  kind: HideSpotKind;
  /** 로컬 좌표 (자리 가운데) */
  x: number;
  z: number;
  /** 충돌 반지름 */
  r: number;
  rotY: number;
}

const SPOT_RADIUS: Record<HideSpotKind, number> = { bush: 0.8, log: 0.9, rock: 1.0, hollowTree: 0.9, haystack: 1.0, crate: 0.7 };

const SPOT_DEFS: readonly { kind: HideSpotKind; x: number; z: number; rotY: number }[] = [
  { kind: 'bush', x: -12, z: -14, rotY: 0.4 },
  { kind: 'log', x: -4, z: -14.5, rotY: 1.2 },
  { kind: 'rock', x: 5, z: -14, rotY: 0.2 },
  { kind: 'hollowTree', x: 13, z: -14.5, rotY: 2.1 },
  { kind: 'haystack', x: -15, z: -6, rotY: 0.9 },
  { kind: 'crate', x: -7, z: -6.5, rotY: 0.3 },
  { kind: 'bush', x: 3, z: -6, rotY: 1.7 },
  { kind: 'log', x: 11, z: -6.5, rotY: 0.6 },
  { kind: 'rock', x: -12, z: 2, rotY: 2.6 },
  { kind: 'hollowTree', x: -3, z: 1.5, rotY: 0.1 },
  { kind: 'haystack', x: 7, z: 2, rotY: 1.4 },
  { kind: 'crate', x: 14.5, z: 1, rotY: 0.8 },
];

/** 숨는 자리 12곳 */
export const HIDE_SPOTS: readonly HideSpot[] = SPOT_DEFS.map((d, i) => ({ id: `spot-${i}`, kind: d.kind, x: d.x, z: d.z, r: SPOT_RADIUS[d.kind], rotY: d.rotY }));

export function getHideSpot(id: string): HideSpot | undefined {
  return HIDE_SPOTS.find((s) => s.id === id);
}
export function isHideSpotId(v: unknown): v is string {
  return typeof v === 'string' && HIDE_SPOTS.some((s) => s.id === v);
}

/** 자리 뒤쪽(대기 정자 반대편)에 숨는 지점 — 숨은 사람이 고정되는 곳 (로컬 좌표) */
export function hideAtLocal(spot: HideSpot): Vec2 {
  const dx = spot.x - HIDE_NEUTRAL.x;
  const dz = spot.z - HIDE_NEUTRAL.z;
  const d = Math.hypot(dx, dz) || 1;
  const k = spot.r + 0.6;
  return { x: spot.x + (dx / d) * k, z: spot.z + (dz / d) * k };
}

/** 자리 앞쪽(대기 정자 쪽)에 찾는 지점 — 두리가 확인하러 서는 곳 (로컬 좌표) */
export function searchAtLocal(spot: HideSpot): Vec2 {
  const dx = HIDE_NEUTRAL.x - spot.x;
  const dz = HIDE_NEUTRAL.z - spot.z;
  const d = Math.hypot(dx, dz) || 1;
  const k = spot.r + 0.9;
  return { x: spot.x + (dx / d) * k, z: spot.z + (dz / d) * k };
}

export interface HideProp {
  id: string;
  kind: 'tree' | 'pine' | 'bush';
  x: number;
  z: number;
  r: number;
  scale: number;
  rotY: number;
}

const PROP_SEED = 20270105;
/** 두 물체 사이 틈 (캐릭터 지름 0.9 보다 넉넉하게 → 숲 어디든 걸어서 갈 수 있다) */
export const HIDE_PROP_GAP = 1.3;

function round(v: number): number {
  return Math.round(v * 1000) / 1000;
}

function inLobby(x: number, z: number, pad: number): boolean {
  const l = HIDE_LOBBY;
  return x > l.minX - pad && x < l.maxX + pad && z > l.minZ - pad && z < l.maxZ + pad;
}

/** 숲 안 나무·덤불 (로컬 좌표). 시드로 정해져서 서버·클라가 같은 목록을 만든다 */
function buildProps(): HideProp[] {
  const rng = createRng(PROP_SEED);
  const { width: w, depth: d } = HIDE_FIELD;
  const props: HideProp[] = [];
  const radiusOf = (kind: HideProp['kind'], scale: number) => (kind === 'tree' ? 0.55 : kind === 'pine' ? 0.45 : 0.5) * scale;
  const reserved: { x: number; z: number; r: number }[] = [];
  for (const s of HIDE_SPOTS) {
    reserved.push({ x: s.x, z: s.z, r: s.r });
    const h = hideAtLocal(s);
    const f = searchAtLocal(s);
    reserved.push({ x: h.x, z: h.z, r: 0.6 }, { x: f.x, z: f.z, r: 0.6 });
  }
  const fits = (x: number, z: number, r: number) => {
    if (Math.abs(x) > w / 2 - r - 1.2 || Math.abs(z) > d / 2 - r - 1.2) return false;
    if (inLobby(x, z, r + 1.4)) return false;
    // 출구 앞 길
    if (z > d / 2 - 4 && Math.abs(x) < 3 + r) return false;
    for (const s of reserved) if (Math.hypot(s.x - x, s.z - z) < s.r + r + 1.4) return false;
    return props.every((p) => Math.hypot(p.x - x, p.z - z) >= p.r + r + HIDE_PROP_GAP);
  };
  for (let attempt = 0; attempt < 2400 && props.length < 46; attempt++) {
    const x = (rng() - 0.5) * w;
    const z = (rng() - 0.5) * d;
    const kind: HideProp['kind'] = rng() < 0.45 ? 'tree' : rng() < 0.6 ? 'pine' : 'bush';
    const scale = 0.85 + rng() * 0.5;
    const r = radiusOf(kind, scale);
    if (!fits(x, z, r)) continue;
    props.push({ id: `hide-${kind}-${props.length}`, kind, x: round(x), z: round(z), r: round(r), scale: round(scale), rotY: round(rng() * Math.PI * 2) });
  }
  return props;
}

export const HIDE_PROPS: readonly HideProp[] = buildProps();

export interface HideFieldDef {
  id: string;
  origin: Vec2;
  bounds: { type: 'rect'; minX: number; maxX: number; minZ: number; maxZ: number };
  colliders: readonly Collider[];
  /** 숲 안 출구 (+z 쪽 울타리 가운데, 대기 정자 뒤) */
  exit: Vec2;
  /** 들어왔을 때 서는 자리 (숲 안쪽 = -z 를 바라봄) */
  spawn: { x: number; z: number; rotY: number };
}

function buildField(): HideFieldDef {
  const { width: w, depth: d, fenceThickness: t } = HIDE_FIELD;
  const o = HIDE_ORIGIN;
  const fence = (x: number, z: number, hw: number, hd: number): Collider => ({ type: 'box', x, z, hw, hd, rotY: 0, tag: 'wall' });
  return {
    id: HIDE_SPACE,
    origin: o,
    bounds: { type: 'rect', minX: o.x - w / 2, maxX: o.x + w / 2, minZ: o.z - d / 2, maxZ: o.z + d / 2 },
    colliders: [
      fence(o.x, o.z - d / 2 - t / 2, w / 2 + t, t / 2),
      fence(o.x, o.z + d / 2 + t / 2, w / 2 + t, t / 2),
      fence(o.x - w / 2 - t / 2, o.z, t / 2, d / 2 + t),
      fence(o.x + w / 2 + t / 2, o.z, t / 2, d / 2 + t),
      ...HIDE_LOBBY_POSTS.map((p): Collider => ({ type: 'circle', x: o.x + p.x, z: o.z + p.z, r: HIDE_LOBBY_POST_R, tag: 'decor' })),
      ...HIDE_SPOTS.map((s): Collider => ({ type: 'circle', x: o.x + s.x, z: o.z + s.z, r: s.r, tag: s.kind === 'rock' ? 'rock' : s.kind === 'bush' ? 'bush' : 'decor' })),
      ...HIDE_PROPS.map((p): Collider => ({ type: 'circle', x: o.x + p.x, z: o.z + p.z, r: p.r, tag: p.kind === 'bush' ? 'bush' : 'tree' })),
    ],
    exit: { x: o.x, z: o.z + d / 2 },
    spawn: { x: o.x, z: o.z + 14.6, rotY: Math.PI },
  };
}

export const HIDE_FIELD_DEF: HideFieldDef = buildField();

export function isHideSeekSpace(space: string): boolean {
  return space === HIDE_SPACE;
}

/** 로컬 → 월드 */
export function hideLocalToWorld(p: Vec2): Vec2 {
  return { x: HIDE_ORIGIN.x + p.x, z: HIDE_ORIGIN.z + p.z };
}

/** 자리 가운데 (월드 좌표) */
export function hideSpotWorld(spot: HideSpot): Vec2 {
  return hideLocalToWorld(spot);
}
export function hideSpotHidePoint(spot: HideSpot): Vec2 {
  return hideLocalToWorld(hideAtLocal(spot));
}
export function hideSpotSearchPoint(spot: HideSpot): Vec2 {
  return hideLocalToWorld(searchAtLocal(spot));
}

/** (x, z)가 숲 안 출구 앞 range 안인지 */
export function isAtHideExit(x: number, z: number, range = HIDE_DOOR_RANGE): boolean {
  return Math.hypot(x - HIDE_FIELD_DEF.exit.x, z - HIDE_FIELD_DEF.exit.z) <= range;
}

/** 숲 안 좌표인지 (숲 범위 안) */
export function isInsideHideForest(x: number, z: number): boolean {
  const b = HIDE_FIELD_DEF.bounds;
  return x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ;
}

/** (x, z)가 대기 정자 안인지 (월드 좌표) */
export function isInHideLobby(x: number, z: number): boolean {
  const l = HIDE_LOBBY;
  const lx = x - HIDE_ORIGIN.x;
  const lz = z - HIDE_ORIGIN.z;
  return lx >= l.minX && lx <= l.maxX && lz >= l.minZ && lz <= l.maxZ;
}

/** (x, z)에서 range 안에 있는 숨는 자리 (월드 좌표, 거리 검사만) */
export function isNearHideSpot(spot: HideSpot, x: number, z: number, range = HIDE_SPOT_RANGE): boolean {
  const c = hideSpotWorld(spot);
  return Math.hypot(x - c.x, z - c.z) <= range;
}

/** (x, z) 가까이의 가장 가까운 숨는 자리 (range 밖이면 null) */
export function nearestHideSpot(x: number, z: number, range = HIDE_SPOT_RANGE): HideSpot | null {
  let best: HideSpot | null = null;
  let bd = Infinity;
  for (const s of HIDE_SPOTS) {
    const c = hideSpotWorld(s);
    const d = Math.hypot(x - c.x, z - c.z);
    if (d <= range && d < bd) {
      best = s;
      bd = d;
    }
  }
  return best;
}

/** 들어올 때 설 자리 후보 (대기 정자 안, 가로로 비켜 서기). 서로 겹치지 않는 첫 자리 */
export const HIDE_SPAWN_OFFSETS: readonly { dx: number; dz: number }[] = [
  { dx: 0, dz: 0 },
  { dx: -1.2, dz: 0 },
  { dx: 1.2, dz: 0 },
  { dx: -2.4, dz: 0 },
  { dx: 2.4, dz: 0 },
  { dx: -1.2, dz: -1.3 },
  { dx: 1.2, dz: -1.3 },
  { dx: 0, dz: -1.3 },
  { dx: -2.4, dz: -1.3 },
  { dx: 2.4, dz: -1.3 },
];
const SPAWN_CLEARANCE = 0.95;

/** 대기 정자 안에서 아무도 없는 자리 (들어올 때·중립 지점으로 돌아올 때). occupied: 이미 있는 사람들 (월드 좌표) */
export function hideSeekSpawnFor(occupied: readonly Vec2[], base: { x: number; z: number } = HIDE_FIELD_DEF.spawn): { x: number; z: number; rotY: number } {
  for (const o of HIDE_SPAWN_OFFSETS) {
    const x = base.x + o.dx;
    const z = base.z + o.dz;
    if (occupied.every((p) => Math.hypot(p.x - x, p.z - z) >= SPAWN_CLEARANCE)) return { x, z, rotY: Math.PI };
  }
  return { x: base.x, z: base.z, rotY: Math.PI };
}

/** 중립 지점 둘레의 빈자리 (스스로 나온 사람·판이 끝난 뒤 로비로 돌아올 때) */
export function hideNeutralFor(occupied: readonly Vec2[]): { x: number; z: number; rotY: number } {
  return hideSeekSpawnFor(occupied, hideLocalToWorld(HIDE_NEUTRAL));
}
