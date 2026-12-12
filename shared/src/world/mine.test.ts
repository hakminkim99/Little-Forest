import { describe, expect, it } from 'vitest';
import { PLAYER_RADIUS } from '../constants';
import { INPUT_DT } from '../net/protocol';
import { stepMovement } from '../movement/stepMovement';
import { GATHER_SPOTS } from '../data/activities';
import { VILLAGERS } from '../data/villagers';
import { BUILDINGS, HOME_GATE, PATHS, doorstep } from './layout';
import { distanceToPolyline } from '../math';
import { isCircleBlocked, circleOverlapsCollider } from './colliders';
import { HOUSE_INTERIORS, isVillagePosition, movementOptionsFor } from './interior';
import {
  MINE,
  MINE_ENTRANCE,
  MINE_ENTRANCE_COLLIDER,
  MINE_SPACE,
  isAtMineEntrance,
  isAtMineExit,
  isInsideMine,
  mineDoorstep,
  villageOnlyReason,
} from './mine';

const rules = movementOptionsFor(MINE_SPACE);
const blockedInMine = (x: number, z: number) => rules.colliders!.some((c) => circleOverlapsCollider(x, z, PLAYER_RADIUS, c));

describe('광산 공간 (업데이트 3-A)', () => {
  it('광산 이동 규칙은 동굴의 벽·기둥·범위를 쓰고, 다른 공간과 좌표가 겹치지 않는다', () => {
    expect(rules.colliders).toBe(MINE.colliders);
    expect(rules.bounds).toBe(MINE.bounds);
    for (const h of HOUSE_INTERIORS) expect(isInsideMine(h.origin.x, h.origin.z)).toBe(false);
    expect(isInsideMine(0, 0)).toBe(false);
    expect(isVillagePosition(MINE.spawn.x, MINE.spawn.z)).toBe(false);
  });

  it('들어온 자리와 출구 앞은 막혀 있지 않고, 들어온 자리에서 바로 출구 버튼이 닿는 거리는 아니다', () => {
    expect(blockedInMine(MINE.spawn.x, MINE.spawn.z)).toBe(false);
    expect(blockedInMine(MINE.exit.x, MINE.exit.z - 0.6)).toBe(false);
    expect(isAtMineExit(MINE.exit.x, MINE.exit.z - 0.6)).toBe(true);
    expect(isAtMineExit(MINE.spawn.x, MINE.spawn.z)).toBe(false);
    // 들어온 자리 옆 자리(두 번째 사람)도 막히지 않는다
    for (const dx of [1.1, -1.1, 2.2, -2.2]) expect(blockedInMine(MINE.spawn.x + dx, MINE.spawn.z)).toBe(false);
  });

  it('입구에서 동굴 가장 안쪽까지 걸어갈 수 있다 (길이 막혀 있지 않다)', () => {
    // 격자 위에서 막히지 않은 칸끼리 이어 보기 (BFS)
    const step = 0.5;
    const b = MINE.bounds;
    const key = (x: number, z: number) => `${x.toFixed(2)},${z.toFixed(2)}`;
    const start = { x: MINE.spawn.x, z: MINE.spawn.z };
    const seen = new Set([key(start.x, start.z)]);
    const queue = [start];
    let deepest = start.z;
    while (queue.length) {
      const c = queue.shift()!;
      deepest = Math.min(deepest, c.z);
      for (const [dx, dz] of [[step, 0], [-step, 0], [0, step], [0, -step]]) {
        const n = { x: c.x + dx, z: c.z + dz };
        if (n.x < b.minX + PLAYER_RADIUS || n.x > b.maxX - PLAYER_RADIUS || n.z < b.minZ + PLAYER_RADIUS || n.z > b.maxZ - PLAYER_RADIUS) continue;
        const k = key(n.x, n.z);
        if (seen.has(k) || blockedInMine(n.x, n.z)) continue;
        seen.add(k);
        queue.push(n);
      }
    }
    expect(deepest).toBeLessThan(b.minZ + 2);
  });

  it('벽 밖으로는 나갈 수 없다 (같은 방향으로 오래 걸어도 동굴 안)', () => {
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7]]) {
      let pos = { x: MINE.spawn.x, z: MINE.spawn.z };
      for (let i = 0; i < 600; i++) pos = stepMovement(pos, { x: dx, z: dz }, INPUT_DT, rules);
      expect(isInsideMine(pos.x, pos.z)).toBe(true);
    }
  });
});

describe('마을의 광산 입구 (업데이트 3-A)', () => {
  const step = mineDoorstep();

  it('마을 안 걸을 수 있는 곳에 있고, 입구 앞은 막혀 있지 않으며 입구 버튼 범위 안이다', () => {
    expect(isVillagePosition(MINE_ENTRANCE.x, MINE_ENTRANCE.z)).toBe(true);
    expect(isCircleBlocked(step.x, step.z)).toBe(false);
    expect(isAtMineEntrance(mineDoorstep(0.5).x, mineDoorstep(0.5).z)).toBe(true);
    // 언덕 뒤에서는 입구로 치지 않는다
    const back = { x: MINE_ENTRANCE.x - Math.sin(MINE_ENTRANCE.rotY) * 1.8, z: MINE_ENTRANCE.z - Math.cos(MINE_ENTRANCE.rotY) * 1.8 };
    expect(isAtMineEntrance(back.x, back.z)).toBe(false);
  });

  it('길·건물 입구·내 집 입구·채집 장소·주민 집을 막지 않는다', () => {
    const c = MINE_ENTRANCE_COLLIDER;
    for (const p of PATHS) for (let t = 0; t < p.points.length; t++) expect(circleOverlapsCollider(p.points[t].x, p.points[t].z, p.width / 2, c)).toBe(false);
    expect(Math.min(...PATHS.map((p) => distanceToPolyline(step, p.points, p.closed) - p.width / 2))).toBeGreaterThan(1);
    for (const b of [...BUILDINGS, HOME_GATE]) {
      const d = doorstep(b);
      expect(circleOverlapsCollider(d.x, d.z, PLAYER_RADIUS + 0.5, c)).toBe(false);
    }
    for (const s of GATHER_SPOTS.filter((s) => !s.space)) expect(circleOverlapsCollider(s.x, s.z, 0.6, c)).toBe(false);
    for (const v of VILLAGERS) expect(Math.hypot(v.home.x - step.x, v.home.z - step.z)).toBeGreaterThan(4);
  });

  it('마을 전용 안내 문구는 광산과 집을 구분한다', () => {
    expect(villageOnlyReason(MINE_SPACE)).toBe('광산 안에서는 할 수 없어요. 마을에 나가서 해 주세요.');
    expect(villageOnlyReason('house-sky', '거래할 수')).toBe('집 안에서는 거래할 수 없어요. 마을에 나가서 해 주세요.');
  });
});
