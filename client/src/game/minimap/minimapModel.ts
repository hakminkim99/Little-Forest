import {
  ADVENTURE,
  ADVENTURE_GATE,
  ADVENTURE_PROPS,
  ADVENTURE_ZONES,
  isAdventureSpace,
  isCaveSpace,
  CAVE,
  CAVE_PROPS,
  CAVE_ZONES,
  adventurePortalPoint,
  BRIDGE,
  BUILDINGS,
  DECOR,
  GARDEN_BEDS,
  HOME_GATE,
  MINE,
  MINE_ENTRANCE,
  PATHS,
  PLACES,
  SMITHY,
  KITCHEN,
  PLAZA,
  POND,
  RIVER,
  WORLD,
  WORLD_COLLIDERS,
  getHouseInterior,
  HIDE_FIELD_DEF,
  HIDE_LOBBY,
  HIDE_ORIGIN,
  HIDE_PAVILION,
  HIDE_PROPS,
  HIDE_SPOTS,
  hideSpotWorld,
  isHideSeekSpace,
  isMineSpace,
  isDeepMineSpace,
  MINE2,
  minePortalPoint,
  localToWorld,
  type Collider,
  type Vec2,
} from '@little-forest/shared';

/**
 * 미니맵 (업데이트 8-1) — 그릴 범위·배경·점을 정하는 순수 함수. 캔버스에 그리는 일은 ui/Minimap.tsx 가 한다.
 * - 북쪽(-z)이 늘 위. 미니맵은 동그랗게 잘라 그리므로, 공간 전체가 원 안에 들어오게 범위를 잡는다.
 * - 같은 공간에 있는 것만 점으로 그린다 (클라는 같은 공간 사람만 그리는 것과 같은 규칙).
 */

export type MinimapSpaceKind = 'village' | 'mine' | 'house' | 'adventure' | 'hide' | 'cave';

export interface MinimapFrame {
  space: string;
  kind: MinimapSpaceKind;
  /** 미니맵 가운데 (월드 좌표) */
  cx: number;
  cz: number;
  /** 가운데에서 미니맵 가장자리까지 (월드 거리). 미니맵 한 변 = 2 × half */
  half: number;
}

/** 공간별 그릴 범위. 모르는 공간이면 null (미니맵을 숨긴다) */
export function minimapFrameFor(space: string): MinimapFrame | null {
  if (space === '') return { space, kind: 'village', cx: 0, cz: 0, half: WORLD.BEACH_RADIUS };
  if (isMineSpace(space)) return rectFrame(space, 'mine', MINE.bounds);
  // 업데이트 24-B: 깊은 광산도 광산 모양 (공간 id 로 구분)
  if (isDeepMineSpace(space)) return rectFrame(space, 'mine', MINE2.bounds);
  // 업데이트 8-3A: 모험의 숲 (숲 전체가 동그란 미니맵 안에)
  if (isAdventureSpace(space)) return rectFrame(space, 'adventure', ADVENTURE.bounds);
  // 업데이트 23-C: 수정 동굴
  if (isCaveSpace(space)) return rectFrame(space, 'cave', CAVE.bounds);
  // 업데이트 20-C: 숨바꼭질 숲
  if (isHideSeekSpace(space)) return rectFrame(space, 'hide', HIDE_FIELD_DEF.bounds);
  const interior = getHouseInterior(space);
  if (interior) return rectFrame(space, 'house', interior.bounds);
  return null;
}

function rectFrame(space: string, kind: MinimapSpaceKind, b: { minX: number; maxX: number; minZ: number; maxZ: number }): MinimapFrame {
  // 사각형 공간의 네 모서리까지 동그란 미니맵 안에 들어오게 (대각선 절반 + 여유)
  const half = Math.hypot(b.maxX - b.minX, b.maxZ - b.minZ) / 2 + 0.5;
  return { space, kind, cx: (b.minX + b.maxX) / 2, cz: (b.minZ + b.maxZ) / 2, half };
}

/** 월드 좌표 → 미니맵 픽셀 (sizePx × sizePx, 왼쪽 위가 0,0). 북쪽(-z)이 위 */
export function worldToMinimap(frame: MinimapFrame, x: number, z: number, sizePx: number): { px: number; py: number } {
  const k = sizePx / (frame.half * 2);
  return { px: sizePx / 2 + (x - frame.cx) * k, py: sizePx / 2 + (z - frame.cz) * k };
}

/** 미니맵(동그라미) 밖이면 가장자리 안쪽으로 끌어 온다. edge = 끌어 왔는지 */
export function clampToFrame(frame: MinimapFrame, x: number, z: number, inset = 0.06): { x: number; z: number; edge: boolean } {
  const max = frame.half * (1 - inset);
  const dx = x - frame.cx;
  const dz = z - frame.cz;
  const d = Math.hypot(dx, dz);
  if (d <= max) return { x, z, edge: false };
  return { x: frame.cx + (dx / d) * max, z: frame.cz + (dz / d) * max, edge: true };
}

// ───────────── 점 ─────────────

export const MINIMAP_COLORS = {
  me: '#2ecc71',
  player: '#a3e4b8',
  villager: '#f6c945',
  monster: '#e74c3c',
} as const;

export type MarkerKind = 'me' | 'player' | 'villager' | 'monster' | 'poi';

export interface MinimapMarker {
  kind: MarkerKind;
  x: number;
  z: number;
  /** 나: 바라보는 방향 (rotY, +z 가 0) */
  rotY?: number;
  /** 장소 아이콘 (이모지) */
  icon?: string;
  /** 범위 밖이라 가장자리에 붙인 점 */
  edge?: boolean;
}

export interface MinimapInput {
  space: string;
  me: { x: number; z: number; rotY: number };
  /** 다른 플레이어 (어느 공간에 있는지 함께) */
  players: readonly { x: number; z: number; space: string }[];
  /** 주민 (space 없으면 마을 — 업데이트 25-C: 포근이는 상점 안) */
  villagers: readonly { x: number; z: number; space?: string }[];
  /** 몬스터 (업데이트 8-3A: 방 상태의 monsters, 모두 모험의 숲에 있다) */
  monsters: readonly { x: number; z: number; space: string }[];
}

/** 그릴 점 목록. 그리는 순서대로: 장소 → 주민 → 몬스터 → 다른 플레이어 → 나(맨 위) */
export function minimapMarkers(input: MinimapInput): MinimapMarker[] {
  const frame = minimapFrameFor(input.space);
  if (!frame) return [];
  const out: MinimapMarker[] = minimapPois(frame).map((p) => ({ kind: 'poi', x: p.x, z: p.z, icon: p.icon }));
  // 같은 공간의 주민만 (마을 주민은 마을 지도, 포근이는 상점 안 지도)
  for (const v of input.villagers) {
    if ((v.space ?? '') !== input.space) continue;
    const c = clampToFrame(frame, v.x, v.z);
    if (!c.edge) out.push({ kind: 'villager', x: v.x, z: v.z });
  }
  for (const m of input.monsters) {
    if (m.space !== input.space) continue;
    const c = clampToFrame(frame, m.x, m.z);
    out.push({ kind: 'monster', x: c.x, z: c.z, edge: c.edge });
  }
  for (const p of input.players) {
    if (p.space !== input.space) continue;
    const c = clampToFrame(frame, p.x, p.z);
    out.push({ kind: 'player', x: c.x, z: c.z, edge: c.edge });
  }
  const me = clampToFrame(frame, input.me.x, input.me.z);
  out.push({ kind: 'me', x: me.x, z: me.z, rotY: input.me.rotY, edge: me.edge });
  return out;
}

/** 장소 아이콘 (상점·광산·분수·내 집 입구 / 광산·집 안의 출구) */
export function minimapPois(frame: MinimapFrame): { x: number; z: number; icon: string; name: string }[] {
  if (frame.kind === 'village') {
    const shop = BUILDINGS.find((b) => b.kind === 'shop');
    return [
      { x: PLAZA.x, z: PLAZA.z, icon: '⛲', name: '분수' },
      ...(shop ? [{ x: shop.x, z: shop.z, icon: '🛒', name: shop.name }] : []),
      { x: MINE_ENTRANCE.x, z: MINE_ENTRANCE.z, icon: '⛏️', name: MINE_ENTRANCE.name },
      { x: SMITHY.x, z: SMITHY.z, icon: '🔨', name: SMITHY.name },
      // 업데이트 10: 모닥불 부엌
      { x: KITCHEN.x, z: KITCHEN.z, icon: '🍳', name: KITCHEN.name },
      { x: ADVENTURE_GATE.x, z: ADVENTURE_GATE.z, icon: '⚔️', name: ADVENTURE_GATE.name },
      { x: HOME_GATE.x, z: HOME_GATE.z, icon: '🏡', name: HOME_GATE.name },
      { x: HIDE_PAVILION.x, z: HIDE_PAVILION.z, icon: '🙈', name: HIDE_PAVILION.name },
      // 업데이트 12: 바닷가 등대
      ...LIGHTHOUSES.map((d) => ({ x: d.x, z: d.z, icon: '🗼', name: '바닷가 등대' })),
    ];
  }
  if (frame.kind === 'mine' && isDeepMineSpace(frame.space)) return [{ x: MINE2.exit.x, z: MINE2.exit.z, icon: '🌀', name: '광산으로 돌아가는 포탈' }];
  if (frame.kind === 'mine') {
    const portal = minePortalPoint();
    return [
      { x: MINE.exit.x, z: MINE.exit.z, icon: '🚪', name: '나가는 곳' },
      // 업데이트 24-B: 깊은 광산 포탈
      { x: portal.x, z: portal.z, icon: '💎', name: '깊은 광산 포탈' },
    ];
  }
  if (frame.kind === 'adventure') {
    const portal = adventurePortalPoint();
    return [
      { x: ADVENTURE.exit.x, z: ADVENTURE.exit.z, icon: '🚪', name: '나가는 곳' },
      // 업데이트 23-C: 수정 동굴 포탈
      { x: portal.x, z: portal.z, icon: '🔮', name: '수정 동굴 포탈' },
    ];
  }
  if (frame.kind === 'cave') return [{ x: CAVE.exit.x, z: CAVE.exit.z, icon: '🌀', name: '숲으로 나가는 포탈' }];
  // 숨는 자리는 누구나 아는 자리라 표시해도 된다 (누가 숨었는지는 아니다)
  if (frame.kind === 'hide') return [{ x: HIDE_FIELD_DEF.exit.x, z: HIDE_FIELD_DEF.exit.z, icon: '🚪', name: '나가는 곳' }];
  const interior = getHouseInterior(frame.space);
  return interior ? [{ x: interior.door.x, z: interior.door.z, icon: '🚪', name: '현관문' }] : [];
}

/** 큰 지도에 쓸 장소 이름 (마을 장소 / 모험의 숲 구역) */
export function minimapLabels(frame: MinimapFrame): { x: number; z: number; text: string }[] {
  if (frame.kind === 'adventure') {
    return ADVENTURE_ZONES.map((zn) => ({ x: ADVENTURE.origin.x, z: ADVENTURE.origin.z + (zn.minZ + zn.maxZ) / 2, text: zn.name }));
  }
  if (frame.kind === 'cave') {
    return CAVE_ZONES.map((zn) => ({ x: CAVE.origin.x, z: CAVE.origin.z + (zn.minZ + zn.maxZ) / 2, text: zn.name }));
  }
  if (frame.kind !== 'village') return [];
  return PLACES.map((p) => ({ x: p.x, z: p.z, text: p.name }));
}

// ───────────── 배경 ─────────────

export type BgShape =
  | { t: 'circle'; x: number; z: number; r: number; fill: string }
  | { t: 'poly'; pts: Vec2[]; fill: string }
  | { t: 'line'; pts: readonly Vec2[]; width: number; stroke: string; closed?: boolean };

export const BG_COLORS = {
  sea: '#8fd0e8',
  sand: '#f3dfb1',
  grass: '#a5d68a',
  path: '#ead3a0',
  water: '#79c2e2',
  bank: '#d8c48e',
  bridge: '#b98a5a',
  plaza: '#e7dcc6',
  building: '#c98f6b',
  shop: '#e3a65f',
  garden: '#a7774f',
  tree: '#5f9c55',
  rock: '#9a9a92',
  mineFloor: '#6f645a',
  mineRock: '#463f38',
  advMeadow: '#b9e192',
  advForest: '#8fc477',
  advDeep: '#5f8f5f',
  advTree: '#3f7a4c',
  caveFloor: '#2f3550',
  caveDeep: '#262b45',
  caveCrystal: '#8fe3ff',
  caveRock: '#575c78',
  hideGround: '#b4e08f',
  hideLobby: '#e7d6aa',
  hideSpot: '#c9a64d',
  houseFloor: '#ead6b4',
  furniture: '#b8936d',
} as const;

/** 회전된 상자 (가운데 x,z, 반폭 hw, 반깊이 hd) 의 네 꼭짓점 */
export function boxCorners(x: number, z: number, hw: number, hd: number, rotY: number): Vec2[] {
  return [
    localToWorld(x, z, rotY, -hw, -hd),
    localToWorld(x, z, rotY, hw, -hd),
    localToWorld(x, z, rotY, hw, hd),
    localToWorld(x, z, rotY, -hw, hd),
  ];
}

function colliderShape(c: Collider, fill: string): BgShape {
  return c.type === 'circle' ? { t: 'circle', x: c.x, z: c.z, r: c.r, fill } : { t: 'poly', pts: boxCorners(c.x, c.z, c.hw, c.hd, c.rotY), fill };
}

/** 배경 도형 목록 (뒤 → 앞 순서). 공간이 바뀔 때 한 번만 그려 캐시한다 */
export function minimapBackground(frame: MinimapFrame): BgShape[] {
  if (frame.kind === 'village') return villageBackground();
  if (frame.kind === 'adventure') {
    const o = ADVENTURE.origin;
    const b = ADVENTURE.bounds;
    const zoneFill = { meadow: BG_COLORS.advMeadow, forest: BG_COLORS.advForest, deep: BG_COLORS.advDeep } as const;
    return [
      ...ADVENTURE_ZONES.map(
        (zn): BgShape => ({ t: 'poly', pts: rectPts({ minX: b.minX, maxX: b.maxX, minZ: o.z + zn.minZ, maxZ: o.z + zn.maxZ }), fill: zoneFill[zn.id] }),
      ),
      ...ADVENTURE_PROPS.map(
        (p): BgShape => ({ t: 'circle', x: o.x + p.x, z: o.z + p.z, r: Math.max(p.r, 0.5), fill: p.kind === 'rock' ? BG_COLORS.rock : BG_COLORS.advTree }),
      ),
    ];
  }
  if (frame.kind === 'cave') {
    const o = CAVE.origin;
    const b = CAVE.bounds;
    return [
      ...CAVE_ZONES.map(
        (zn): BgShape => ({ t: 'poly', pts: rectPts({ minX: b.minX, maxX: b.maxX, minZ: o.z + zn.minZ, maxZ: o.z + zn.maxZ }), fill: zn.id === 'depths' ? BG_COLORS.caveDeep : BG_COLORS.caveFloor }),
      ),
      ...CAVE_PROPS.map(
        (p): BgShape => ({ t: 'circle', x: o.x + p.x, z: o.z + p.z, r: Math.max(p.r, 0.5), fill: p.kind === 'crystal' ? BG_COLORS.caveCrystal : BG_COLORS.caveRock }),
      ),
    ];
  }
  if (frame.kind === 'hide') {
    const o = HIDE_ORIGIN;
    return [
      { t: 'poly', pts: rectPts(HIDE_FIELD_DEF.bounds), fill: BG_COLORS.hideGround },
      {
        t: 'poly',
        pts: rectPts({ minX: o.x + HIDE_LOBBY.minX, maxX: o.x + HIDE_LOBBY.maxX, minZ: o.z + HIDE_LOBBY.minZ, maxZ: o.z + HIDE_LOBBY.maxZ }),
        fill: BG_COLORS.hideLobby,
      },
      ...HIDE_PROPS.map((p): BgShape => ({ t: 'circle', x: o.x + p.x, z: o.z + p.z, r: Math.max(p.r, 0.5), fill: BG_COLORS.advTree })),
      ...HIDE_SPOTS.map((sp): BgShape => {
        const c = hideSpotWorld(sp);
        return { t: 'circle', x: c.x, z: c.z, r: Math.max(sp.r, 0.7), fill: BG_COLORS.hideSpot };
      }),
    ];
  }
  if (frame.kind === 'mine') {
    const cave = isDeepMineSpace(frame.space) ? MINE2 : MINE;
    return [
      { t: 'poly', pts: rectPts(cave.bounds), fill: BG_COLORS.mineFloor },
      ...cave.colliders.filter((c) => c.type === 'circle').map((c) => colliderShape(c, BG_COLORS.mineRock)),
    ];
  }
  const interior = getHouseInterior(frame.space);
  if (!interior) return [];
  return [
    { t: 'poly', pts: rectPts(interior.bounds), fill: BG_COLORS.houseFloor },
    ...interior.colliders.filter((c) => c.tag === 'furniture').map((c) => colliderShape(c, BG_COLORS.furniture)),
  ];
}

function rectPts(b: { minX: number; maxX: number; minZ: number; maxZ: number }): Vec2[] {
  return [
    { x: b.minX, z: b.minZ },
    { x: b.maxX, z: b.minZ },
    { x: b.maxX, z: b.maxZ },
    { x: b.minX, z: b.maxZ },
  ];
}

/** 업데이트 12: 바닷가 등대 (DECOR 의 lighthouse) */
const LIGHTHOUSES = DECOR.filter((d) => d.kind === 'lighthouse');

let villageCache: BgShape[] | null = null;

function villageBackground(): BgShape[] {
  if (villageCache) return villageCache;
  const shapes: BgShape[] = [
    { t: 'circle', x: 0, z: 0, r: WORLD.BEACH_RADIUS, fill: BG_COLORS.sand },
    { t: 'circle', x: 0, z: 0, r: WORLD.GRASS_RADIUS, fill: BG_COLORS.grass },
    // 강 (연못 → 하구)
    { t: 'line', pts: [...RIVER.points, ...RIVER.mouth.slice(1)], width: RIVER.width, stroke: BG_COLORS.water },
    { t: 'circle', x: POND.x, z: POND.z, r: POND.bankRadius, fill: BG_COLORS.bank },
    { t: 'circle', x: POND.x, z: POND.z, r: POND.waterRadius, fill: BG_COLORS.water },
    ...PATHS.map((p): BgShape => ({ t: 'line', pts: p.points, width: p.width, stroke: BG_COLORS.path, closed: p.closed })),
    { t: 'circle', x: PLAZA.x, z: PLAZA.z, r: PLAZA.radius, fill: BG_COLORS.plaza },
    { t: 'circle', x: PLAZA.x, z: PLAZA.z, r: PLAZA.fountainRadius, fill: BG_COLORS.water },
    // 다리: 길 방향(로컬 z)으로 길게
    { t: 'poly', pts: boxCorners(BRIDGE.x, BRIDGE.z, BRIDGE.width / 2, BRIDGE.length / 2, BRIDGE.rotY), fill: BG_COLORS.bridge },
    ...GARDEN_BEDS.map((g): BgShape => ({ t: 'poly', pts: boxCorners(g.x, g.z, g.width / 2, g.depth / 2, g.rotY), fill: BG_COLORS.garden })),
    ...WORLD_COLLIDERS.filter((c) => c.tag === 'tree').map((c) => colliderShape(c.type === 'circle' ? { ...c, r: Math.max(c.r, 0.6) } : c, BG_COLORS.tree)),
    { t: 'poly', pts: boxCorners(MINE_ENTRANCE.x, MINE_ENTRANCE.z, MINE_ENTRANCE.width / 2, MINE_ENTRANCE.depth / 2, MINE_ENTRANCE.rotY), fill: BG_COLORS.rock },
    ...BUILDINGS.map(
      (b): BgShape => ({ t: 'poly', pts: boxCorners(b.x, b.z, b.width / 2, b.depth / 2, b.rotY), fill: b.kind === 'shop' ? BG_COLORS.shop : BG_COLORS.building }),
    ),
    ...LIGHTHOUSES.map((d): BgShape => ({ t: 'circle', x: d.x, z: d.z, r: 1.25, fill: BG_COLORS.building })),
  ];
  villageCache = shapes;
  return shapes;
}
