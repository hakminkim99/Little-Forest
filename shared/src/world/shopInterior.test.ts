import { describe, expect, it } from 'vitest';
import { PLAYER_RADIUS } from '../constants';
import { SHOP_KEEPER_ID, SHOP_RANGE } from '../data/shop';
import { TALK_RANGE, VILLAGERS, getVillager, villagerSpace } from '../data/villagers';
import { circleOverlapsCollider, type Collider } from './colliders';
import {
  HOUSE_INTERIORS,
  SHOP_INTERIOR,
  getHouseInterior,
  houseDoorPoint,
  isAtHouseDoor,
  isAtInteriorDoor,
  isCircleBlockedIn,
  isVillagePosition,
  movementOptionsFor,
} from './interior';
import { villageOnlyReason } from './mine';
import { MINE2 } from './deepMine';
import { HOME_ORIGIN } from './personalHome';
import { ADVENTURE } from './adventure';
import { CAVE } from './crystalCave';
import { HIDE_FIELD_DEF } from './hideSeek';
import { MINE } from './mine';
import { PATHS } from './layout';
import { distanceToPolyline } from '../math';
import { SHOP_COUNTER, SHOP_KEEPER_LOCAL, SHOP_ORIGIN, SHOP_SIGN, SHOP_SPACE, isShopSpace, shopWorld } from './shopInterior';

type Bounds = { minX: number; maxX: number; minZ: number; maxZ: number };

/** 들어온 자리에서 걸어서 갈 수 있는 격자 칸들 (0.25 간격 BFS — deepMine.test.ts 와 같은 방식) */
function walkable(colliders: readonly Collider[], b: Bounds, start: { x: number; z: number }): { x: number; z: number }[] {
  const step = 0.25;
  const blocked = (x: number, z: number) => colliders.some((c) => circleOverlapsCollider(x, z, PLAYER_RADIUS, c));
  const key = (x: number, z: number) => `${x.toFixed(2)},${z.toFixed(2)}`;
  const seen = new Set([key(start.x, start.z)]);
  const queue = [start];
  const out = [start];
  while (queue.length) {
    const c = queue.shift()!;
    for (const [dx, dz] of [[step, 0], [-step, 0], [0, step], [0, -step]]) {
      const n = { x: c.x + dx, z: c.z + dz };
      if (n.x < b.minX + PLAYER_RADIUS || n.x > b.maxX - PLAYER_RADIUS || n.z < b.minZ + PLAYER_RADIUS || n.z > b.maxZ - PLAYER_RADIUS) continue;
      const k = key(n.x, n.z);
      if (seen.has(k) || blocked(n.x, n.z)) continue;
      seen.add(k);
      queue.push(n);
      out.push(n);
    }
  }
  return out;
}

const overlaps = (a: Bounds, b: Bounds) => a.minX < b.maxX && b.minX < a.maxX && a.minZ < b.maxZ && b.minZ < a.maxZ;
const keeperHome = getVillager(SHOP_KEEPER_ID)!.home;

describe('포근이네 상점 공간 (업데이트 25-C)', () => {
  it('공간 id·이름·실내: getHouseInterior 로 찾지만 집 목록에는 없다', () => {
    expect(SHOP_SPACE).toBe('shop');
    expect(isShopSpace('shop')).toBe(true);
    expect(isShopSpace('')).toBe(false);
    expect(getHouseInterior('shop')).toBe(SHOP_INTERIOR);
    expect(SHOP_INTERIOR.building.name).toBe('포근이네 상점');
    expect(SHOP_INTERIOR.origin).toEqual(SHOP_ORIGIN);
    expect(HOUSE_INTERIORS.map((h) => h.id)).not.toContain('shop');
    expect(movementOptionsFor('shop')).toEqual({ colliders: SHOP_INTERIOR.colliders, bounds: SHOP_INTERIOR.bounds });
    expect(villageOnlyReason('shop', '거래할 수')).toContain('포근이네 상점');
  });

  it('다른 공간·마을과 겹치지 않는다', () => {
    const shop = SHOP_INTERIOR.bounds;
    const others: Bounds[] = [
      ...HOUSE_INTERIORS.map((h) => h.bounds),
      MINE.bounds,
      MINE2.bounds,
      ADVENTURE.bounds as Bounds,
      CAVE.bounds as Bounds,
      HIDE_FIELD_DEF.bounds as Bounds,
      // 개인 집 (발코니까지 넉넉히)
      { minX: HOME_ORIGIN.x - 8, maxX: HOME_ORIGIN.x + 8, minZ: HOME_ORIGIN.z - 12, maxZ: HOME_ORIGIN.z + 8 },
    ];
    for (const o of others) expect(overlaps(shop, o), JSON.stringify(o)).toBe(false);
    for (const [x, z] of [[shop.minX, shop.minZ], [shop.maxX, shop.maxZ]]) expect(isVillagePosition(x, z)).toBe(false);
  });

  it('들어온 자리에서 계산대 앞과 출구까지 걸어갈 수 있고, 계산대 앞에서 포근이에게 말을 걸 수 있다', () => {
    const area = walkable(SHOP_INTERIOR.colliders, SHOP_INTERIOR.bounds, SHOP_INTERIOR.spawn);
    // 출구 (현관문 앞) 에 닿는다
    expect(area.some((p) => isAtInteriorDoor(SHOP_INTERIOR, p.x, p.z))).toBe(true);
    // 계산대 앞 한가운데 (계산대 앞면에서 몸 반지름 + 조금)
    const front = { x: SHOP_ORIGIN.x + SHOP_COUNTER.x, z: SHOP_ORIGIN.z + SHOP_COUNTER.z + SHOP_COUNTER.hd + PLAYER_RADIUS + 0.1 };
    const reach = area.filter((p) => Math.hypot(p.x - front.x, p.z - front.z) < 0.3);
    expect(reach.length).toBeGreaterThan(0);
    for (const p of reach) {
      expect(Math.hypot(p.x - keeperHome.x, p.z - keeperHome.z)).toBeLessThan(TALK_RANGE);
      expect(Math.hypot(p.x - keeperHome.x, p.z - keeperHome.z)).toBeLessThan(SHOP_RANGE);
    }
  });

  it('들어온 자리 후보(가운데·양옆)와 출구 앞이 가구·계산대로 막히지 않는다', () => {
    for (const dx of [0, -1.1, 1.1, -2.2, 2.2]) expect(isCircleBlockedIn('shop', SHOP_INTERIOR.spawn.x + dx, SHOP_INTERIOR.spawn.z, PLAYER_RADIUS)).toBe(false);
    expect(isCircleBlockedIn('shop', SHOP_INTERIOR.door.x, SHOP_INTERIOR.door.z - 0.6, PLAYER_RADIUS)).toBe(false);
  });

  it('포근이는 상점 안 계산대 뒤에 산다 (다른 주민은 모두 마을)', () => {
    expect(villagerSpace(SHOP_KEEPER_ID)).toBe('shop');
    expect(keeperHome).toEqual(shopWorld(SHOP_KEEPER_LOCAL));
    expect(SHOP_KEEPER_LOCAL.z).toBeLessThan(SHOP_COUNTER.z - SHOP_COUNTER.hd);
    expect(isCircleBlockedIn('shop', keeperHome.x, keeperHome.z, 0.4)).toBe(false);
    for (const v of VILLAGERS) if (v.id !== SHOP_KEEPER_ID) expect(v.space ?? '', v.id).toBe('');
  });

  it('마을 쪽: 작은 상점 문 앞에서 들어가고, 안내판은 문·길을 막지 않는다', () => {
    const b = SHOP_INTERIOR.building;
    const door = houseDoorPoint(b);
    // 문 바로 앞(바깥쪽 0.5) 에서 문 범위 안
    const ux = Math.sin(b.rotY);
    const uz = Math.cos(b.rotY);
    expect(isAtHouseDoor(b, door.x + ux * 0.5, door.z + uz * 0.5)).toBe(true);
    // 안내판은 문 범위 밖, 길 위가 아님
    expect(isAtHouseDoor(b, SHOP_SIGN.x, SHOP_SIGN.z)).toBe(false);
    for (const path of PATHS) expect(distanceToPolyline(SHOP_SIGN, path.points, path.closed), path.id).toBeGreaterThan(path.width / 2);
  });
});
