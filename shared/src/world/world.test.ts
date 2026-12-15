import { describe, expect, it } from 'vitest';
import { PLAYER_RADIUS, WORLD } from '../constants';
import { densifyPolyline, distance, distanceToPolyline, localToWorld, worldToLocal } from '../math';
import { BRIDGE, BUILDINGS, PATHS, PLACES, PLAZA, findPlaceAt } from './layout';
import { generateWorldProps, WORLD_PROPS } from './props';
import { WORLD_COLLIDERS, buildWorldColliders, isCircleBlocked } from './colliders';
import { SPAWN_POINTS } from './spawn';
import { BRIDGE_END_TOP, BRIDGE_PLANKS, approachHeight, bridgeSurfaceAt, groundHeightAt } from './height';
import { stepMovement } from '../movement/stepMovement';
import { INPUT_DT } from '../net/protocol';

describe('world props generation', () => {
  it('is deterministic for the same seed', () => {
    expect(generateWorldProps(123)).toEqual(generateWorldProps(123));
  });

  it('places a reasonable amount of nature', () => {
    const trees = WORLD_PROPS.props.filter((p) => p.kind === 'roundTree' || p.kind === 'pineTree');
    expect(trees.length).toBeGreaterThanOrEqual(60);
    expect(WORLD_PROPS.props.filter((p) => p.kind === 'rock').length).toBeGreaterThanOrEqual(8);
    expect(WORLD_PROPS.flowers.filter((f) => f.inField).length).toBeGreaterThanOrEqual(80);
  });

  it('keeps every prop on the island and off paths and buildings', () => {
    for (const p of WORLD_PROPS.props) {
      expect(Math.hypot(p.x, p.z)).toBeLessThan(WORLD.GRASS_RADIUS);
      for (const path of PATHS) {
        expect(distanceToPolyline(p, path.points, path.closed)).toBeGreaterThan(path.width / 2);
      }
      for (const b of BUILDINGS) {
        expect(distance(p, b)).toBeGreaterThan(Math.max(b.width, b.depth) / 2);
      }
    }
  });
});

describe('world colliders', () => {
  it('leaves every spawn point free', () => {
    for (const s of SPAWN_POINTS) expect(isCircleBlocked(s.x, s.z)).toBe(false);
  });

  it('keeps every path walkable (except the fountain in the plaza centre)', () => {
    for (const path of PATHS) {
      for (const p of densifyPolyline(path.points, 0.4, path.closed)) {
        if (distance(p, PLAZA) < PLAZA.radius) continue;
        expect(isCircleBlocked(p.x, p.z, PLAYER_RADIUS), `${path.id} blocked at ${p.x.toFixed(1)},${p.z.toFixed(1)}`).toBe(false);
      }
    }
  });

  it('blocks buildings, water and the map edge', () => {
    for (const b of BUILDINGS) expect(isCircleBlocked(b.x, b.z)).toBe(true);
    expect(isCircleBlocked(-13, 11)).toBe(true); // 연못 한가운데
    expect(isCircleBlocked(10, 16.4)).toBe(true); // 강
    expect(isCircleBlocked(41, 0)).toBe(true); // 섬 밖 (업데이트 12: 반지름 40.5 까지 걸을 수 있다)
    expect(isCircleBlocked(29.5, 0)).toBe(false); // 예전 섬 밖이던 곳은 이제 걸을 수 있는 땅
    expect(WORLD_COLLIDERS.length).toBeGreaterThan(100);
  });
});

describe('places', () => {
  it('finds the place at its own centre', () => {
    for (const place of PLACES) expect(findPlaceAt(place.x, place.z)?.id).toBe(place.id);
  });
});

describe('ground height (wooden bridge)', () => {
  const HALF = BRIDGE.length / 2;
  const T = BRIDGE.deck.plankThickness;

  /** Three.js 와 같은 회전: rotation-x(a) 후 rotation-y(b) — 테스트용 독립 구현 (height.ts 의 식을 쓰지 않음) */
  const rotX = (a: number, p: { x: number; y: number; z: number }) => ({
    x: p.x,
    y: p.y * Math.cos(a) - p.z * Math.sin(a),
    z: p.y * Math.sin(a) + p.z * Math.cos(a),
  });
  const rotY = (b: number, p: { x: number; y: number; z: number }) => ({
    x: p.x * Math.cos(b) + p.z * Math.sin(b),
    y: p.y,
    z: -p.x * Math.sin(b) + p.z * Math.cos(b),
  });
  /** 발판 i 의 윗면 위 한 점(발판 기준 lx, u)을 Bridge.tsx 그대로 월드로 옮긴다 */
  function plankTopWorld(i: number, lx: number, u: number) {
    const p = BRIDGE_PLANKS[i];
    const inBridge = rotX(p.tilt, { x: lx, y: T / 2, z: u });
    const w = rotY(BRIDGE.rotY, { x: inBridge.x, y: inBridge.y + p.y, z: inBridge.z + p.s });
    return { x: BRIDGE.x + w.x, y: w.y, z: BRIDGE.z + w.z };
  }
  const at = (lx: number, s: number) => localToWorld(BRIDGE.x, BRIDGE.z, BRIDGE.rotY, lx, s);

  it('keeps the bridge model the same as before (11 planks on the 0.12 + 0.4 arch)', () => {
    expect(BRIDGE_PLANKS).toHaveLength(11);
    for (const [i, p] of BRIDGE_PLANKS.entries()) {
      const s = -HALF + (BRIDGE.length / 11) * (i + 0.5);
      expect(p.s).toBeCloseTo(s, 9);
      expect(p.y).toBeCloseTo(0.12 + 0.4 * (1 - (s / HALF) ** 2), 9);
      expect(p.tilt).toBeCloseTo(-Math.atan((-2 * 0.4 * s) / (HALF * HALF)), 9);
      expect(p.depth).toBeCloseTo((BRIDGE.length / 11) * 0.92, 9);
    }
  });

  it('is 0 on flat ground (spawn, plaza, paths, far from the bridge)', () => {
    for (const s of SPAWN_POINTS) expect(groundHeightAt(s.x, s.z)).toBe(0);
    expect(groundHeightAt(PLAZA.x + 3, PLAZA.z)).toBe(0);
    expect(groundHeightAt(0, -15)).toBe(0);
    expect(groundHeightAt(-13, 11)).toBe(0);
  });

  it('matches the real plank top face everywhere on the deck, including rotation and both edges', () => {
    let checked = 0;
    for (let i = 0; i < BRIDGE_PLANKS.length; i++) {
      const half = BRIDGE_PLANKS[i].depth / 2;
      for (const lx of [-0.99, -0.5, 0, 0.5, 0.99]) {
        for (const u of [-half * 0.95, -half / 2, 0, half / 2, half * 0.95]) {
          const p = plankTopWorld(i, lx, u);
          expect(groundHeightAt(p.x, p.z)).toBeCloseTo(p.y, 6);
          checked++;
        }
      }
    }
    expect(checked).toBe(11 * 25);
  });

  it('centre = top of the middle plank (0.52 centre + 0.05 half thickness)', () => {
    const top = plankTopWorld(5, 0, 0);
    expect(top.y).toBeCloseTo(0.57, 9);
    expect(groundHeightAt(BRIDGE.x, BRIDGE.z)).toBeCloseTo(0.57, 9);
  });

  it('both ends: deck edge = end plank top, then the ramp goes straight down to 0', () => {
    for (const side of [-1, 1]) {
      const endPlank = side < 0 ? 0 : BRIDGE_PLANKS.length - 1;
      const edge = plankTopWorld(endPlank, 0, side * BRIDGE_PLANKS[endPlank].depth * 0.5);
      expect(groundHeightAt(edge.x, edge.z)).toBeCloseTo(edge.y, 6);
      const deckEnd = at(0, side * HALF);
      expect(groundHeightAt(deckEnd.x, deckEnd.z)).toBeCloseTo(BRIDGE_END_TOP, 9);
      const mid = at(0, side * (HALF + BRIDGE.rampLength / 2));
      expect(groundHeightAt(mid.x, mid.z)).toBeCloseTo(BRIDGE_END_TOP / 2, 9);
      const foot = at(0, side * (HALF + BRIDGE.rampLength));
      expect(groundHeightAt(foot.x, foot.z)).toBeCloseTo(0, 9);
    }
    // 끝 발판 윗면은 약 0.18 (경사로 없이 내려서면 18cm 턱)
    expect(BRIDGE_END_TOP).toBeGreaterThan(0.17);
    expect(BRIDGE_END_TOP).toBeLessThan(0.19);
  });

  it('is 0 just outside the width and just outside the length (+ ramps)', () => {
    for (const s of [-2, 0, 2]) {
      const inside = at(BRIDGE.width / 2 - 0.01, s);
      const outside = at(BRIDGE.width / 2 + 0.01, s);
      expect(groundHeightAt(inside.x, inside.z)).toBeGreaterThan(0.17);
      expect(groundHeightAt(outside.x, outside.z)).toBe(0);
      const outsideL = at(-(BRIDGE.width / 2 + 0.01), s);
      expect(groundHeightAt(outsideL.x, outsideL.z)).toBe(0);
    }
    for (const side of [-1, 1]) {
      const beyond = at(0, side * (HALF + BRIDGE.rampLength + 0.01));
      expect(groundHeightAt(beyond.x, beyond.z)).toBe(0);
    }
  });

  it('uses the rotated bridge (an unrotated box would give different answers near the corners)', () => {
    // 다리 축에서 0.95 옆·2.4 앞 = 실제 발판 위. 회전 없이(rotY=0) 보면 다리 너비(±1) 밖이라 0 이 나왔을 곳
    const p = at(0.95, 2.4);
    expect(Math.abs(p.x - BRIDGE.x)).toBeGreaterThan(BRIDGE.width / 2);
    expect(groundHeightAt(p.x, p.z)).toBeCloseTo(bridgeSurfaceAt(2.4), 9);
    expect(groundHeightAt(p.x, p.z)).toBeGreaterThan(0.17);
    // 반대로 회전 없이는 안쪽이지만 실제로는 너비 밖인 곳 → 0
    const q = at(-1.05, 2.4);
    expect(Math.abs(q.x - BRIDGE.x)).toBeLessThan(BRIDGE.width / 2);
    expect(groundHeightAt(q.x, q.z)).toBe(0);
  });

  for (const [name, sign] of [['south → north', 1], ['north → south', -1]] as const) {
    it(`walking across ${name}: real movement rules, height rises to the centre and back to 0 without jumps`, () => {
      const dir = { x: sign * Math.sin(BRIDGE.rotY), z: sign * Math.cos(BRIDGE.rotY) };
      let pos = at(0, -sign * 5);
      let prevH = groundHeightAt(pos.x, pos.z);
      let maxH = 0;
      let maxStep = 0;
      expect(prevH).toBe(0);
      for (let i = 0; i < 90; i++) {
        pos = stepMovement(pos, dir, INPUT_DT);
        const h = groundHeightAt(pos.x, pos.z);
        maxStep = Math.max(maxStep, Math.abs(h - prevH));
        maxH = Math.max(maxH, h);
        prevH = h;
      }
      const end = worldToLocal(BRIDGE.x, BRIDGE.z, BRIDGE.rotY, pos.x, pos.z);
      expect(sign * end.z).toBeGreaterThan(HALF + BRIDGE.rampLength); // 건넜다
      expect(Math.abs(end.x)).toBeLessThan(1e-6); // 옆으로 밀리지 않음
      expect(maxH).toBeCloseTo(0.57, 2);
      expect(prevH).toBe(0);
      // 1/30초에 4.2/30 = 0.14 걸을 때 높이 변화는 0.05 이하 (경사 최대 약 0.3) → 순간이동 없음
      expect(maxStep).toBeLessThan(0.05);
    });
  }

  it('standing still on the bridge keeps position and height', () => {
    const p = at(0.2, 1.1);
    const still = stepMovement(p, { x: 0, z: 0 }, INPUT_DT);
    expect(still.x).toBeCloseTo(p.x, 9);
    expect(still.z).toBeCloseTo(p.z, 9);
    expect(groundHeightAt(still.x, still.z)).toBeCloseTo(groundHeightAt(p.x, p.z), 12);
  });

  it('bridge rails still keep the player on the deck (side collision unchanged)', () => {
    const side = { x: Math.cos(BRIDGE.rotY), z: -Math.sin(BRIDGE.rotY) }; // 다리 로컬 +x 방향
    let pos = at(0, 0.5);
    for (let i = 0; i < 30; i++) pos = stepMovement(pos, side, INPUT_DT);
    const local = worldToLocal(BRIDGE.x, BRIDGE.z, BRIDGE.rotY, pos.x, pos.z);
    // 난간 안쪽 면(width/2 - 0.05) - 몸 반지름 까지만
    expect(local.x).toBeCloseTo(BRIDGE.width / 2 - 0.05 - PLAYER_RADIUS, 3);
    expect(groundHeightAt(pos.x, pos.z)).toBeGreaterThan(0.17);
  });

  it('other colliders are untouched by the height rule', () => {
    expect(buildWorldColliders()).toEqual(WORLD_COLLIDERS);
    const rails = WORLD_COLLIDERS.filter((c) => c.tag === 'bridgeRail');
    expect(rails).toHaveLength(2);
    for (const r of rails) expect(r.type === 'box' && r.hd).toBe(HALF);
  });

  it('approachHeight follows slopes exactly and only smooths sudden steps', () => {
    // 경사로·발판 위 걷기: 1/60초에 0.05 이하 변화 → 그대로 따라감
    expect(approachHeight(0.1, 0.12, 1 / 60)).toBe(0.12);
    // 경사로 옆면처럼 0.15 갑자기 → 1/60초엔 0.05 만, 몇 프레임 뒤 도착
    let y = 0;
    let frames = 0;
    while (y !== 0.15 && frames < 20) {
      y = approachHeight(y, 0.15, 1 / 60);
      frames++;
    }
    expect(frames).toBe(3);
    expect(approachHeight(0.5, 0, 1 / 60)).toBeCloseTo(0.45, 9);
  });
});
