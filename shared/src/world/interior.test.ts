import { describe, expect, it } from 'vitest';
import { PLAYER_RADIUS, WORLD } from '../constants';
import { localToWorld } from '../math';
import { INPUT_DT } from '../net/protocol';
import { MovementPredictor } from '../net/prediction';
import { resolveCollisions, stepMovement, VILLAGE_BOUNDS } from '../movement/stepMovement';
import { circleOverlapsCollider, isCircleBlocked, WORLD_COLLIDERS } from './colliders';
import {
  HOUSE_DOOR_RANGE,
  HOUSE_INTERIORS,
  INTERIOR_ROOM,
  getHouseInterior,
  interiorSpawnFor,
  houseDoorPoint,
  houseExitPose,
  isAtHouseDoor,
  isAtInteriorDoor,
  isVillagePosition,
  movementOptionsFor,
} from './interior';
import { BUILDINGS, doorstep, getBuilding } from './layout';

/** 같은 방향으로 n 번 걷기 (서버와 같은 단위: 입력 1개 = INPUT_DT) */
function walk(start: { x: number; z: number }, dx: number, dz: number, n: number, space: string) {
  let p = { ...start };
  for (let i = 0; i < n; i++) p = stepMovement(p, { x: dx, z: dz }, INPUT_DT, movementOptionsFor(space));
  return p;
}

describe('들어갈 수 있는 집', () => {
  it('kind === house 인 하늘색·복숭아색 지붕 집만 집 실내가 있다 (주민의 집은 없음, 상점은 25-C 의 포근이네 상점)', () => {
    expect(HOUSE_INTERIORS.map((h) => h.id).sort()).toEqual(['house-peach', 'house-sky']);
    expect(getHouseInterior('villager-house')).toBeNull();
    expect(getHouseInterior('shop')?.building.name).toBe('포근이네 상점');
    expect(getHouseInterior('')).toBeNull();
    expect(getHouseInterior('house-nope')).toBeNull();
  });

  it('집마다 실내 좌표가 따로 있고, 마을과도 겹치지 않는다', () => {
    const [a, b] = HOUSE_INTERIORS;
    expect(a.origin).not.toEqual(b.origin);
    for (const h of HOUSE_INTERIORS) {
      // 방 전체가 마을 이동 범위(반지름 28.5)·해변(34) 밖
      const nearest = Math.hypot(Math.abs(h.origin.x) - INTERIOR_ROOM.width / 2, Math.abs(h.origin.z) - INTERIOR_ROOM.depth / 2);
      expect(nearest).toBeGreaterThan(WORLD.BEACH_RADIUS + 10);
      expect(isVillagePosition(h.spawn.x, h.spawn.z)).toBe(false);
    }
  });
});

describe('바깥 현관문 위치', () => {
  for (const id of ['house-sky', 'house-peach']) {
    it(`${id}: 문은 건물 중심이 아니라 정면 벽 가운데, 회전을 따라간다`, () => {
      const b = getBuilding(id);
      const door = houseDoorPoint(b);
      // 중심에서 정확히 깊이/2 만큼 떨어져 있고, 광장 쪽(정면)을 향한다
      expect(Math.hypot(door.x - b.x, door.z - b.z)).toBeCloseTo(b.depth / 2, 6);
      const front = localToWorld(b.x, b.z, b.rotY, 0, 1);
      expect(Math.hypot(door.x - front.x, door.z - front.z)).toBeCloseTo(b.depth / 2 - 1, 6);
      // 길 끝(문 앞 디딤돌 앞)은 문 범위 안이고, 실제로 서 있을 수 있는 자리
      const step = doorstep(b);
      expect(isAtHouseDoor(b, step.x, step.z)).toBe(true);
      expect(isCircleBlocked(step.x, step.z)).toBe(false);
    });

    it(`${id}: 문에서 1.3 보다 멀거나 집 옆·뒤면 문 범위 밖`, () => {
      const b = getBuilding(id);
      const at = (lx: number, lz: number) => localToWorld(b.x, b.z, b.rotY, lx, lz);
      const far = at(0, b.depth / 2 + HOUSE_DOOR_RANGE + 0.2);
      const side = at(b.width / 2 + 0.7, 0);
      const back = at(0, -b.depth / 2 - 0.7);
      expect(isAtHouseDoor(b, far.x, far.z)).toBe(false);
      expect(isAtHouseDoor(b, side.x, side.z)).toBe(false);
      expect(isAtHouseDoor(b, back.x, back.z)).toBe(false);
      // 건물 중심은 문이 아니다
      expect(isAtHouseDoor(b, b.x, b.z)).toBe(false);
    });
  }

  it('건물 위치·방향이 바뀌면 문 위치도 함께 바뀐다', () => {
    const b = getBuilding('house-sky');
    const moved = { ...b, x: b.x + 3, rotY: b.rotY + 0.5 };
    const d1 = houseDoorPoint(b);
    const d2 = houseDoorPoint(moved);
    expect(Math.hypot(d1.x - d2.x, d1.z - d2.z)).toBeGreaterThan(1);
    expect(Math.hypot(d2.x - moved.x, d2.z - moved.z)).toBeCloseTo(b.depth / 2, 6);
  });
});

describe('실내 이동', () => {
  const sky = getHouseInterior('house-sky')!;

  it('들어온 자리는 방 안이고 벽과 겹치지 않으며, 들어오자마자 "나가기" 범위는 아니다', () => {
    // (isCircleBlocked 는 마을 범위까지 검사하므로 여기서는 실내 벽·범위만 직접 확인)
    expect(sky.colliders.some((c) => circleOverlapsCollider(sky.spawn.x, sky.spawn.z, PLAYER_RADIUS, c))).toBe(false);
    const r = movementOptionsFor(sky.id);
    expect(resolveCollisions(sky.spawn, PLAYER_RADIUS, r.colliders, r.bounds)).toEqual({ x: sky.spawn.x, z: sky.spawn.z });
    expect(isAtInteriorDoor(sky, sky.spawn.x, sky.spawn.z)).toBe(false);
    // 현관문 쪽으로 조금 걸으면 나가기 범위
    const p = walk(sky.spawn, 0, 1, 20, sky.id);
    expect(isAtInteriorDoor(sky, p.x, p.z)).toBe(true);
  });

  it('방 안에서는 자유롭게 걷는다', () => {
    const p = walk(sky.spawn, -1, 0, 10, sky.id);
    expect(p.x).toBeCloseTo(sky.spawn.x - 4.2 * 10 * INPUT_DT, 4);
    expect(p.z).toBeCloseTo(sky.spawn.z, 6);
  });

  it('네 방향 벽을 통과하지 못하고 방 밖으로 나갈 수 없다 (모서리 포함)', () => {
    const b = sky.bounds;
    const dirs = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
      [0.7, 0.7],
      [-0.7, -0.7],
      [0.7, -0.7],
      [-0.7, 0.7],
    ];
    for (const [dx, dz] of dirs) {
      const p = walk(sky.spawn, dx, dz, 300, sky.id);
      expect(p.x).toBeGreaterThanOrEqual(b.minX + PLAYER_RADIUS - 1e-6);
      expect(p.x).toBeLessThanOrEqual(b.maxX - PLAYER_RADIUS + 1e-6);
      expect(p.z).toBeGreaterThanOrEqual(b.minZ + PLAYER_RADIUS - 1e-6);
      expect(p.z).toBeLessThanOrEqual(b.maxZ - PLAYER_RADIUS + 1e-6);
    }
  });

  it('방 밖 좌표에서 시작해도 방 안으로 들어온다', () => {
    const r = movementOptionsFor(sky.id);
    const p = resolveCollisions({ x: sky.origin.x + 50, z: sky.origin.z - 50 }, PLAYER_RADIUS, r.colliders, r.bounds);
    expect(p.x).toBeCloseTo(sky.bounds.maxX - PLAYER_RADIUS, 6);
    expect(p.z).toBeCloseTo(sky.bounds.minZ + PLAYER_RADIUS, 6);
  });

  it('클라 예측 이동과 서버 이동(같은 규칙)이 실내에서 똑같다 — 벽에 부딪혀도', () => {
    const predictor = new MovementPredictor(sky.spawn);
    predictor.setOptions(movementOptionsFor(sky.id));
    let server = { x: sky.spawn.x, z: sky.spawn.z };
    const inputs = [...Array(80).fill([1, 0.3]), ...Array(60).fill([-0.2, -1]), ...Array(90).fill([-1, 1])];
    let lastSeq = 0;
    for (const [dx, dz] of inputs) {
      lastSeq = predictor.applyInput(dx, dz).seq;
      server = stepMovement(server, { x: dx, z: dz }, INPUT_DT, movementOptionsFor(sky.id));
    }
    expect(predictor.position.x).toBeCloseTo(server.x, 9);
    expect(predictor.position.z).toBeCloseTo(server.z, 9);
    expect(predictor.reconcile(server, lastSeq)).toBeCloseTo(0, 9);
  });
});

describe('들어온 자리', () => {
  it('먼저 들어온 사람과 겹치지 않는 자리, 모두 방 안·나가기 범위 밖', () => {
    const sky = getHouseInterior('house-sky')!;
    const taken: { x: number; z: number }[] = [];
    for (let i = 0; i < 5; i++) {
      const p = interiorSpawnFor(sky, taken);
      for (const o of taken) expect(Math.hypot(o.x - p.x, o.z - p.z)).toBeGreaterThanOrEqual(0.95);
      expect(p.x).toBeGreaterThan(sky.bounds.minX + PLAYER_RADIUS);
      expect(p.x).toBeLessThan(sky.bounds.maxX - PLAYER_RADIUS);
      expect(isAtInteriorDoor(sky, p.x, p.z, HOUSE_DOOR_RANGE + 0.3)).toBe(false);
      taken.push(p);
    }
    // 자리가 모두 차면 기본 자리
    expect(interiorSpawnFor(sky, taken)).toEqual(sky.spawn);
  });
});

describe('마을 이동은 그대로', () => {
  it('마을 규칙은 옵션 없이 = 기존과 같은 값 (실내 벽이 섞이지 않음)', () => {
    expect(movementOptionsFor('')).toEqual({});
    expect(WORLD_COLLIDERS.some((c) => c.tag === 'wall')).toBe(false);
    expect(VILLAGE_BOUNDS).toEqual({ type: 'circle', x: 0, z: 0, r: WORLD.WALKABLE_RADIUS });
  });

  it('맵 가장자리 밀어내기는 기존 공식과 같다', () => {
    for (const [x, z] of [
      [44, 0],
      [-35, 30],
      [12, -45],
    ]) {
      const r = Math.hypot(x, z);
      const max = WORLD.WALKABLE_RADIUS - PLAYER_RADIUS;
      const p = resolveCollisions({ x, z }, PLAYER_RADIUS, []);
      expect(p.x).toBeCloseTo(x * (max / r), 9);
      expect(p.z).toBeCloseTo(z * (max / r), 9);
    }
  });

  it('범위를 직접 넘겨도(마을) 결과가 기본값과 같다', () => {
    let a = { x: 1.5, z: -2 };
    let b = { x: 1.5, z: -2 };
    for (let i = 0; i < 400; i++) {
      const dir = { x: Math.cos(i * 0.07), z: Math.sin(i * 0.11) };
      a = stepMovement(a, dir, INPUT_DT);
      b = stepMovement(b, dir, INPUT_DT, { bounds: VILLAGE_BOUNDS });
      expect(b).toEqual(a);
    }
  });
});

describe('집에서 나올 자리', () => {
  it('들어가기 전 자리가 안전하면 그 자리·방향 그대로', () => {
    const b = getBuilding('house-peach');
    const step = doorstep(b);
    expect(houseExitPose(b, { x: step.x, z: step.z, rotY: 1.23 })).toEqual({ x: step.x, z: step.z, rotY: 1.23 });
  });

  it('보관한 자리가 없거나, 건물과 겹치거나, 마을 밖이면 문 앞 길 끝', () => {
    const b = getBuilding('house-sky');
    const step = doorstep(b);
    const expected = { x: step.x, z: step.z, rotY: b.rotY };
    expect(houseExitPose(b, null)).toEqual(expected);
    expect(houseExitPose(b, { x: b.x, z: b.z, rotY: 0 })).toEqual(expected);
    expect(houseExitPose(b, { x: 100, z: 0, rotY: 0 })).toEqual(expected);
  });

  it('isVillagePosition: 마을 안만 참', () => {
    expect(isVillagePosition(0, 0)).toBe(true);
    expect(isVillagePosition(20, -15)).toBe(true);
    expect(isVillagePosition(100, 0)).toBe(false);
    expect(isVillagePosition(Number.NaN, 0)).toBe(false);
    expect(BUILDINGS.length).toBeGreaterThan(0);
  });
});
