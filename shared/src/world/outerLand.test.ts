/**
 * 업데이트 12: 섬 넓히기 — 넓어진 바깥 땅이 기존 마을을 바꾸지 않고, 어디든 걸어서 갈 수 있는지.
 */
import { describe, expect, it } from 'vitest';
import { PLAYER_RADIUS, WORLD } from '../constants';
import { densifyPolyline, distance, distanceToPolyline, localToWorld } from '../math';
import { COAST_TRAIL, DECOR, OUTER_DECOR, OUTER_PATHS, PATHS, PLACES, PLAZA, RIVER, STEPPING_STONES } from './layout';
import { WORLD_PROPS, generateWorldProps } from './props';
import { WORLD_COLLIDERS, isCircleBlocked } from './colliders';
import { SPAWN_POINTS } from './spawn';
import { groundHeightAt } from './height';
import { stepMovement, VILLAGE_BOUNDS } from '../movement/stepMovement';
import { INPUT_DT } from '../net/protocol';
import { GARDEN_PLOTS, GARDEN_REACH, GATHER_SPOTS, gatherSpotSpace, nearestGardenPlot } from '../data/activities';
import { fishingWaterAt } from '../data/fish';
import { BUG_CATCH_REACH, BUG_SPOTS } from '../data/bugs';
import { VILLAGERS } from '../data/villagers';
import { isVillagePosition } from './interior';

describe('섬 크기 (업데이트 12)', () => {
  it('잔디 42 · 해변 46 · 걸을 수 있는 반지름 40.5, 이동 경계도 같은 값', () => {
    expect(WORLD.GRASS_RADIUS).toBe(42);
    expect(WORLD.BEACH_RADIUS).toBe(46);
    expect(WORLD.WALKABLE_RADIUS).toBe(40.5);
    expect(VILLAGE_BOUNDS).toEqual({ type: 'circle', x: 0, z: 0, r: 40.5 });
    expect(isVillagePosition(39, 0)).toBe(true);
    expect(isVillagePosition(42, 0)).toBe(false);
  });

  it('안쪽 땅(예전 섬)의 나무·바위·덤불 136개는 id·자리·크기·모양이 예전과 똑같다', () => {
    const old = WORLD_PROPS.props.slice(0, 136);
    expect(old.at(-1)!.id).toBe('stump-135');
    const checksum = old.reduce((a, p) => a + p.x * 1.3 + p.z * 0.7 + p.scale + p.rotY * 0.1 + p.variant, 0);
    expect(checksum.toFixed(3)).toBe('-186.902');
    for (const p of old) expect(Math.hypot(p.x, p.z)).toBeLessThan(WORLD.CORE_RADIUS);
  });

  it('새 나무·바위는 모두 바깥 땅에 있고, id 는 겹치지 않는다', () => {
    const outer = WORLD_PROPS.props.slice(136);
    expect(outer.length).toBeGreaterThan(80);
    for (const p of outer) expect(Math.hypot(p.x, p.z), p.id).toBeGreaterThan(WORLD.CORE_RADIUS - 0.3);
    expect(new Set(WORLD_PROPS.props.map((p) => p.id)).size).toBe(WORLD_PROPS.props.length);
    expect(new Set(WORLD_PROPS.flowers.map((f) => f.id)).size).toBe(WORLD_PROPS.flowers.length);
    expect(generateWorldProps()).toEqual(WORLD_PROPS);
  });

  it('바깥 땅 소품·꽃은 둘레길·징검다리 위에 놓이지 않는다', () => {
    for (const f of WORLD_PROPS.flowers) {
      if (f.inField) continue;
      for (const path of PATHS) expect(distanceToPolyline(f, path.points, path.closed), `${f.id} ${path.id}`).toBeGreaterThan(path.width / 2);
    }
    for (const p of WORLD_PROPS.props) expect(distance(p, STEPPING_STONES), p.id).toBeGreaterThan(STEPPING_STONES.length / 2);
  });

  it('입장 자리·주민 산책 자리는 그대로 막히지 않는다', () => {
    for (const s of SPAWN_POINTS) expect(isCircleBlocked(s.x, s.z)).toBe(false);
    // 업데이트 25-C: 마을 주민만 (포근이는 상점 안 — shopInterior.test.ts)
    for (const v of VILLAGERS.filter((v) => !v.space)) expect(isCircleBlocked(v.home.x, v.home.z, 0.4), v.id).toBe(false);
  });
});

describe('섬 둘레길과 징검다리', () => {
  it('둘레길은 섬을 한 바퀴 도는 닫힌 길이고, 두 갈래 길이 안쪽 마을과 잇는다', () => {
    const loop = OUTER_PATHS.find((p) => p.id === 'coast-loop')!;
    expect(loop.closed).toBe(true);
    for (const p of loop.points) expect(Math.hypot(p.x, p.z)).toBeCloseTo(COAST_TRAIL.radius, 2);
    for (const id of ['to-pine-hill', 'to-orchard']) {
      const spur = OUTER_PATHS.find((p) => p.id === id)!;
      const end = spur.points.at(-1)!;
      expect(Math.hypot(end.x, end.z), id).toBeCloseTo(COAST_TRAIL.radius, 1);
      const start = spur.points[0];
      expect(Math.hypot(start.x, start.z), id).toBeLessThan(WORLD.CORE_RADIUS);
    }
  });

  it('징검다리는 강 위, 둘레길 위에 있다', () => {
    expect(distanceToPolyline(STEPPING_STONES, RIVER.points)).toBeLessThan(0.05);
    expect(Math.hypot(STEPPING_STONES.x, STEPPING_STONES.z)).toBeCloseTo(COAST_TRAIL.radius, 1);
    expect(groundHeightAt(STEPPING_STONES.x, STEPPING_STONES.z)).toBe(0);
  });

  it('징검다리로는 강을 건널 수 있고, 바로 옆 강물은 여전히 막힌다', () => {
    const s = STEPPING_STONES;
    let pos = localToWorld(s.x, s.z, s.rotY, 0, -s.length / 2 - 1);
    const goal = localToWorld(s.x, s.z, s.rotY, 0, s.length / 2 + 1);
    expect(isCircleBlocked(pos.x, pos.z)).toBe(false);
    expect(isCircleBlocked(goal.x, goal.z)).toBe(false);
    const dir = { x: goal.x - pos.x, z: goal.z - pos.z };
    const len = Math.hypot(dir.x, dir.z);
    for (let i = 0; i < 120 && distance(pos, goal) > 0.2; i++) pos = stepMovement(pos, { x: dir.x / len, z: dir.z / len }, INPUT_DT);
    expect(distance(pos, goal)).toBeLessThan(0.3);
    // 징검다리 옆(강 따라 3m)은 물이다
    for (const side of [-1, 1]) {
      const water = localToWorld(s.x, s.z, s.rotY, side * 3, 0);
      expect(isCircleBlocked(water.x, water.z)).toBe(true);
    }
  });
});

describe('어디든 걸어서 갈 수 있다 (막힌 구석 없음)', () => {
  // 0.5m 격자로 광장에서부터 걸어갈 수 있는 칸을 모두 칠한다
  const STEP = 0.5;
  const N = Math.ceil(WORLD.WALKABLE_RADIUS / STEP) + 1;
  const key = (i: number, j: number) => (i + N) * (2 * N + 1) + (j + N);
  const free = new Map<number, boolean>();
  const isFree = (i: number, j: number) => {
    const k = key(i, j);
    let v = free.get(k);
    if (v === undefined) {
      v = !isCircleBlocked(i * STEP, j * STEP, PLAYER_RADIUS, WORLD_COLLIDERS);
      free.set(k, v);
    }
    return v;
  };
  const reached = new Set<number>();
  const start = SPAWN_POINTS[0];
  const queue: [number, number][] = [[Math.round(start.x / STEP), Math.round(start.z / STEP)]];
  reached.add(key(queue[0][0], queue[0][1]));
  while (queue.length) {
    const [i, j] = queue.pop()!;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const ni = i + di;
      const nj = j + dj;
      if (Math.abs(ni) > N || Math.abs(nj) > N) continue;
      const k = key(ni, nj);
      if (reached.has(k) || !isFree(ni, nj)) continue;
      reached.add(k);
      queue.push([ni, nj]);
    }
  }
  const reachableNear = (x: number, z: number, within: number) => {
    const r = Math.ceil(within / STEP);
    const ci = Math.round(x / STEP);
    const cj = Math.round(z / STEP);
    for (let i = ci - r; i <= ci + r; i++) {
      for (let j = cj - r; j <= cj + r; j++) {
        if (Math.hypot(i * STEP - x, j * STEP - z) <= within && reached.has(key(i, j))) return true;
      }
    }
    return false;
  };

  it('모든 길(둘레길 포함)의 어느 지점이든 광장에서 걸어갈 수 있다', () => {
    for (const path of PATHS) {
      for (const p of densifyPolyline(path.points, 1, path.closed)) {
        if (distance(p, PLAZA) < PLAZA.fountainRadius + PLAYER_RADIUS) continue; // 분수 한가운데
        expect(reachableNear(p.x, p.z, 0.6), `${path.id} ${p.x.toFixed(1)},${p.z.toFixed(1)}`).toBe(true);
      }
    }
  });

  it('새 장소·소품·채집 자리에 모두 다가갈 수 있다', () => {
    for (const place of PLACES) expect(reachableNear(place.x, place.z, place.radius), place.id).toBe(true);
    for (const d of OUTER_DECOR) expect(reachableNear(d.x, d.z, d.kind === 'lighthouse' ? 2.4 : 1.6), d.id).toBe(true);
    for (const s of GATHER_SPOTS) {
      if (gatherSpotSpace(s) !== '') continue;
      expect(reachableNear(s.x, s.z, s.reach), s.id).toBe(true);
    }
  });

  it('업데이트 22-B: 마을 텃밭 12칸 모두, 걸어서 닿는 자리에서 그 칸에 손이 닿는다 (새 밭 포함)', () => {
    for (const p of GARDEN_PLOTS) {
      const r = Math.ceil(GARDEN_REACH / STEP);
      const ci = Math.round(p.x / STEP);
      const cj = Math.round(p.z / STEP);
      let ok = false;
      for (let i = ci - r; i <= ci + r && !ok; i++) {
        for (let j = cj - r; j <= cj + r && !ok; j++) {
          if (reached.has(key(i, j)) && nearestGardenPlot(i * STEP, j * STEP)?.id === p.id) ok = true;
        }
      }
      expect(ok, p.id).toBe(true);
    }
  });

  it('업데이트 22-C: 강 둑·바닷가에 걸어서 서서 낚시할 수 있는 자리가 넉넉하다 (연못도 그대로)', () => {
    const count = { pond: 0, river: 0, sea: 0 };
    for (const k of reached) {
      const i = Math.floor(k / (2 * N + 1)) - N;
      const j = (k % (2 * N + 1)) - N;
      const w = fishingWaterAt(i * STEP, j * STEP);
      if (w) count[w]++;
    }
    expect(count.pond).toBeGreaterThan(40);
    expect(count.river).toBeGreaterThan(80);
    expect(count.sea).toBeGreaterThan(300);
  });

  it('업데이트 22-C: 곤충 자리마다 걸어서 곤충에 손이 닿는 곳이 있다', () => {
    for (const s of BUG_SPOTS) expect(reachableNear(s.x, s.z, BUG_CATCH_REACH), s.id).toBe(true);
  });

  it('표지판·등대는 장식 소품 목록(DECOR)에 들어 있다', () => {
    for (const d of OUTER_DECOR) expect(DECOR).toContain(d);
  });
});
