import { afterEach, describe, expect, it } from 'vitest';
import {
  BRIDGE,
  GATHER_SPOTS,
  HOME_GATE,
  HOME_GATE_POST_X,
  HOME_ORIGIN,
  HOUSE_INTERIORS,
  PATHS,
  POND,
  RIVER,
  SPAWN_POINTS,
  WORLD_COLLIDERS,
  buildHomeInterior,
  doorstep,
  dynamicInteriorCount,
  furnitureFor,
  furnitureSpotsFor,
  getHomeTemplate,
  getHouseInterior,
  homeIdOfSpace,
  homeSpaceId,
  isAtHomeGate,
  isCircleBlocked,
  isHomeSpace,
  isStandableIndoors,
  localToWorld,
  movementOptionsFor,
  registerDynamicInterior,
  releaseDynamicInterior,
  stepMovement,
  type HomeFurniture,
} from '../index';

const HOME_ID = '11111111-1111-4111-8111-111111111111';
const template = getHomeTemplate('cozy-basic')!;
const rows = (): HomeFurniture[] =>
  template.furniture.map((f, i) => ({ ...f, id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, variant: null }));
const home = (furniture = rows(), extra: Partial<{ homeId: string; template: string; revision: number }> = {}) => ({
  homeId: HOME_ID,
  template: 'cozy-basic',
  revision: 0,
  furniture,
  ...extra,
});
const segDist = (p: { x: number; z: number }, a: { x: number; z: number }, b: { x: number; z: number }) => {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(p.x - a.x - t * dx, p.z - a.z - t * dz);
};

afterEach(() => {
  // 테스트끼리 등록이 남지 않게
  for (const h of ['t', 'a', 'b']) releaseDynamicInterior(homeSpaceId(HOME_ID), h);
});

describe('개인 집 공간 id', () => {
  it("'home:<uuid>' 만 개인 집 공간이다 (공용 집·마을과 구분)", () => {
    expect(homeSpaceId(HOME_ID)).toBe(`home:${HOME_ID}`);
    expect(isHomeSpace(`home:${HOME_ID}`)).toBe(true);
    expect(homeIdOfSpace(`home:${HOME_ID}`)).toBe(HOME_ID);
    for (const bad of ['', 'house-sky', 'house-peach', 'home:', 'home:abc', `home:${HOME_ID}x`, `Home:${HOME_ID}`, 'home:AAAAAAAA-1111-4111-8111-111111111111']) {
      expect(isHomeSpace(bad), bad).toBe(false);
    }
  });
});

describe('마을의 개인 집 입구', () => {
  const posts = [-1, 1].map((s) => localToWorld(HOME_GATE.x, HOME_GATE.z, HOME_GATE.rotY, s * HOME_GATE_POST_X, 0));

  it('기둥 두 개만 충돌체로 들어가고, 두 기둥 사이·문 앞은 지나갈 수 있다', () => {
    for (const p of posts) expect(WORLD_COLLIDERS.some((c) => c.type === 'circle' && Math.hypot(c.x - p.x, c.z - p.z) < 1e-6)).toBe(true);
    expect(isCircleBlocked(HOME_GATE.x, HOME_GATE.z)).toBe(false);
    const step = doorstep(HOME_GATE);
    expect(isCircleBlocked(step.x, step.z)).toBe(false);
  });

  it('길·다리·강·연못·채집 자리·광장 입장 자리를 막지 않는다', () => {
    for (const p of posts) {
      for (const path of PATHS) {
        const pts = path.closed ? [...path.points, path.points[0]] : path.points;
        for (let i = 0; i < pts.length - 1; i++) expect(segDist(p, pts[i], pts[i + 1]) - path.width / 2, path.id).toBeGreaterThan(0.8);
      }
      for (let i = 0; i < RIVER.points.length - 1; i++) expect(segDist(p, RIVER.points[i], RIVER.points[i + 1])).toBeGreaterThan(5);
      expect(Math.hypot(p.x - BRIDGE.x, p.z - BRIDGE.z)).toBeGreaterThan(10);
      expect(Math.hypot(p.x - POND.x, p.z - POND.z)).toBeGreaterThan(10);
      for (const s of GATHER_SPOTS) expect(Math.hypot(p.x - s.x, p.z - s.z)).toBeGreaterThan(2);
      for (const s of SPAWN_POINTS) expect(Math.hypot(p.x - s.x, p.z - s.z)).toBeGreaterThan(3);
    }
  });

  it('문 앞(길 쪽)에서만 "들어가기" 범위, 뒤쪽·먼 곳은 아니다', () => {
    const front = localToWorld(HOME_GATE.x, HOME_GATE.z, HOME_GATE.rotY, 0, 1.0);
    const back = localToWorld(HOME_GATE.x, HOME_GATE.z, HOME_GATE.rotY, 0, -1.0);
    const far = localToWorld(HOME_GATE.x, HOME_GATE.z, HOME_GATE.rotY, 0, 4);
    expect(isAtHomeGate(front.x, front.z)).toBe(true);
    expect(isAtHomeGate(back.x, back.z)).toBe(false);
    expect(isAtHomeGate(far.x, far.z)).toBe(false);
  });
});

describe('개인 집 실내 만들기 (DB 배치 → 실내)', () => {
  it('cozy-basic 17개가 DB 에 저장된 자리·회전 그대로, 크기는 공용 가구 크기표에서', () => {
    const r = buildHomeInterior(home());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const h = r.interior;
    expect(h.id).toBe(`home:${HOME_ID}`);
    expect(h.styleId).toBe('home-cozy-basic');
    expect(h.revision).toBe(0);
    expect(h.origin).toEqual(HOME_ORIGIN);
    expect(h.building).toBe(HOME_GATE);
    expect(h.furniture).toHaveLength(17);
    h.furniture.forEach((p, i) => {
      const row = rows()[i];
      expect(p).toMatchObject({ id: row.id, kind: row.kind, x: row.x, z: row.z, rotY: row.rotY, y: 0 });
    });
    // 벽 4 + 단단한 가구 (러그는 통과)
    const solid = h.furniture.filter((f) => f.solid).length;
    expect(h.colliders).toHaveLength(4 + solid);
    expect(isStandableIndoors(h, h.spawn.x, h.spawn.z)).toBe(true);
  });

  it('잘못된 배치는 실내를 만들지 않는다', () => {
    const r = rows();
    const bad = (furniture: HomeFurniture[], extra = {}) => buildHomeInterior(home(furniture, extra)).ok;
    expect(bad(Array.from({ length: 41 }, (_, i) => ({ ...r[0], id: `00000000-0000-4000-8000-${String(100 + i).padStart(12, '0')}` })))).toBe(false);
    expect(bad([r[0], { ...r[1], id: r[0].id }])).toBe(false);
    expect(bad([{ ...r[0], kind: 'throne' as never }])).toBe(false);
    expect(bad([{ ...r[0], kind: 'wallClock' as never }])).toBe(false);
    expect(bad([{ ...r[0], x: Number.NaN }])).toBe(false);
    expect(bad([{ ...r[0], z: Number.POSITIVE_INFINITY }])).toBe(false);
    expect(bad([{ ...r[0], x: 9 }])).toBe(false);
    expect(bad([{ ...r[0], rotY: 4 }])).toBe(false);
    expect(bad([{ ...r[0], id: 'house-sky:bed' }])).toBe(false);
    expect(bad(r, { homeId: 'not-a-uuid' })).toBe(false);
    expect(bad(r, { template: '../../etc' })).toBe(false);
    expect(bad(r, { revision: -1 })).toBe(false);
    // 들어온 자리를 소파가 막고 있음
    expect(bad([{ id: r[0].id, kind: 'sofa', x: 0, z: 2.1, rotY: 0, variant: null }])).toBe(false);
    // 빈 집은 된다
    expect(bad([])).toBe(true);
  });
});

describe('개인 집 실내 등록 (서버·클라 공용)', () => {
  it('등록하면 getHouseInterior·이동 규칙·가구 자리가 그 실내를 쓰고, holder 가 모두 빠지면 지워진다', () => {
    const r = buildHomeInterior(home());
    if (!r.ok) throw new Error(r.reason);
    const before = dynamicInteriorCount();
    expect(getHouseInterior(r.interior.id)).toBeNull();
    registerDynamicInterior(r.interior, 'a');
    registerDynamicInterior(r.interior, 'b');
    expect(getHouseInterior(r.interior.id)).toBe(r.interior);
    expect(movementOptionsFor(r.interior.id).colliders).toBe(r.interior.colliders);
    const spots = furnitureSpotsFor(r.interior.id);
    expect(spots.map((s) => s.kind).sort()).toEqual(['bed', 'chair', 'chair', 'chair', 'sofa', 'sofa']);
    expect(spots.every((s) => s.houseId === r.interior.id)).toBe(true);
    releaseDynamicInterior(r.interior.id, 'a');
    expect(getHouseInterior(r.interior.id)).toBe(r.interior);
    releaseDynamicInterior(r.interior.id, 'b');
    expect(getHouseInterior(r.interior.id)).toBeNull();
    expect(furnitureSpotsFor(r.interior.id)).toHaveLength(0);
    expect(dynamicInteriorCount()).toBe(before);
  });

  it('배치가 바뀌어 다시 등록하면 앉기 자리도 새 배치로 계산된다 (예전 값을 쓰지 않음)', () => {
    const r1 = buildHomeInterior(home());
    const moved = rows().map((f) => (f.kind === 'bed' ? { ...f, x: -4.2, z: -1.5 } : f));
    const r2 = buildHomeInterior(home(moved, { revision: 1 }));
    if (!r1.ok || !r2.ok) throw new Error('실내 생성 실패');
    registerDynamicInterior(r1.interior, 't');
    const bed1 = furnitureSpotsFor(r1.interior.id).find((s) => s.kind === 'bed')!;
    registerDynamicInterior(r2.interior, 't');
    const bed2 = furnitureSpotsFor(r2.interior.id).find((s) => s.kind === 'bed')!;
    expect(bed2.z).not.toBeCloseTo(bed1.z, 3);
  });

  it("공용 집 id 는 등록할 수 없고, 공용 집 실내·가구는 그대로", () => {
    const r = buildHomeInterior(home());
    if (!r.ok) throw new Error(r.reason);
    expect(() => registerDynamicInterior({ ...r.interior, id: 'house-sky' }, 't')).toThrow();
    expect(getHouseInterior('house-sky')).toBe(HOUSE_INTERIORS[0]);
    expect(HOUSE_INTERIORS.map((h) => [h.id, h.furniture.length])).toEqual([
      ['house-sky', 20],
      ['house-peach', 21],
    ]);
    expect(furnitureFor('house-sky')[0].id).toBe('house-sky:bed');
  });

  it('실내 이동: 벽 밖으로 못 나가고 침대를 통과하지 못한다 (마을 규칙과 따로)', () => {
    const r = buildHomeInterior(home());
    if (!r.ok) throw new Error(r.reason);
    const h = r.interior;
    const rules = { colliders: h.colliders, bounds: h.bounds };
    // 들어온 자리에서 뒤로(-z) 오래 걸어도 방 안
    let p = { x: h.spawn.x, z: h.spawn.z };
    for (let i = 0; i < 200; i++) p = stepMovement(p, { x: 0, z: -1 }, 0.05, rules);
    expect(p.z).toBeGreaterThan(h.bounds.minZ);
    // 침대 옆에서 침대 쪽으로 걸어도 침대 안으로 들어가지 않는다
    const bed = h.furniture.find((f) => f.kind === 'bed')!;
    p = { x: h.origin.x + bed.x + 1.2, z: h.origin.z + bed.z + 0.3 };
    for (let i = 0; i < 100; i++) p = stepMovement(p, { x: -1, z: 0 }, 0.05, rules);
    expect(p.x - (h.origin.x + bed.x)).toBeGreaterThan(bed.width / 2);
    // 마을 충돌체(다리 난간 등)는 실내 이동에 쓰이지 않는다
    expect(h.colliders.some((c) => c.tag === 'bridgeRail' || c.tag === 'building')).toBe(false);
  });
});
