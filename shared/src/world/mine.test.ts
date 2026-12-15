import { describe, expect, it } from 'vitest';
import { PLAYER_RADIUS } from '../constants';
import { INPUT_DT } from '../net/protocol';
import { stepMovement } from '../movement/stepMovement';
import { GATHER_SPOTS } from '../data/activities';
import { VILLAGERS } from '../data/villagers';
import { BUILDINGS, DECOR, GARDEN, HOME_GATE, PATHS, doorstep } from './layout';
import { distanceToPolyline } from '../math';
import { isCircleBlocked, circleOverlapsCollider } from './colliders';
import { HOUSE_INTERIORS, isVillagePosition, movementOptionsFor } from './interior';
import {
  GATHER_INFO,
  MINE_ACTION_MS,
  ORE_ROCK_REACH,
  ORE_ROCK_TABLE,
  gatherActionFor,
  gatherReward,
  getGatherSpot,
  oreReward,
  rollRespawnMsFor,
} from '../data/activities';
import { getCollectible } from '../data/items';
import {
  MINE,
  MINE_ORE_ROCKS,
  MINE_PILLARS,
  ORE_ROCK_KINDS,
  ORE_ROCK_RADIUS,
  MINE_ENTRANCE,
  MINE_ENTRANCE_COLLIDER,
  MINE_SPACE,
  isAtMineEntrance,
  isAtMineExit,
  isInsideMine,
  mineDoorstep,
  villageOnlyReason,
  MINE_ENTER_MESSAGE,
} from './mine';

const rules = movementOptionsFor(MINE_SPACE);
const blockedInMine = (x: number, z: number) => rules.colliders!.some((c) => circleOverlapsCollider(x, z, PLAYER_RADIUS, c));

/** 들어온 자리에서 걸어서 갈 수 있는 격자 칸들 (0.25 간격 BFS) */
function walkable(): { x: number; z: number }[] {
  const step = 0.25;
  const b = MINE.bounds;
  const key = (x: number, z: number) => `${x.toFixed(2)},${z.toFixed(2)}`;
  const start = { x: MINE.spawn.x, z: MINE.spawn.z };
  const seen = new Set([key(start.x, start.z)]);
  const queue = [start];
  const out = [start];
  while (queue.length) {
    const c = queue.shift()!;
    for (const [dx, dz] of [[step, 0], [-step, 0], [0, step], [0, -step]]) {
      const n = { x: c.x + dx, z: c.z + dz };
      if (n.x < b.minX + PLAYER_RADIUS || n.x > b.maxX - PLAYER_RADIUS || n.z < b.minZ + PLAYER_RADIUS || n.z > b.maxZ - PLAYER_RADIUS) continue;
      const k = key(n.x, n.z);
      if (seen.has(k) || blockedInMine(n.x, n.z)) continue;
      seen.add(k);
      queue.push(n);
      out.push(n);
    }
  }
  return out;
}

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

  it('입구에서 동굴 가장 안쪽까지 걸어갈 수 있다 (광석 바위가 있어도 길이 막혀 있지 않다)', () => {
    const reach = walkable();
    expect(Math.min(...reach.map((c) => c.z))).toBeLessThan(MINE.bounds.minZ + 2);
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
    // 업데이트 14: 광산 길(to-mine)이 굴 앞에서 끝난다 (집 길처럼). 다른 길과는 1m 넘게 떨어져 있다
    const road = PATHS.find((p) => p.id === 'to-mine')!;
    expect(Math.hypot(road.points.at(-1)!.x - step.x, road.points.at(-1)!.z - step.z)).toBeLessThan(0.01);
    expect(Math.min(...PATHS.filter((p) => p !== road).map((p) => distanceToPolyline(step, p.points, p.closed) - p.width / 2))).toBeGreaterThan(1);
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

describe('광석 바위 (업데이트 3-B)', () => {
  const spots = MINE_ORE_ROCKS.map((_, i) => getGatherSpot(`ore-${i}`)!);
  const count = (k: string) => MINE_ORE_ROCKS.filter((r) => r.kind === k).length;

  it('광산 안에 27곳, 모두 공간이 mine 이고 이름표·광석 아이템이 있다', () => {
    expect(spots).toHaveLength(27);
    for (const s of spots) {
      expect(s.space).toBe(MINE_SPACE);
      expect(isInsideMine(s.x, s.z)).toBe(true);
      expect(GATHER_INFO[s.kind].label).toContain('⛏️');
    }
    for (const k of ORE_ROCK_KINDS) expect(getCollectible(ORE_ROCK_TABLE[k].itemId)?.category).toBe('ore');
    expect(count('stoneRock')).toBe(7);
    expect(count('copperRock')).toBe(5);
    expect(count('coalRock')).toBe(3);
    expect(count('ironRock')).toBe(7);
    expect(count('goldRock')).toBe(3);
    expect(count('diamondRock')).toBe(2);
  });

  it('금·다이아는 가장 깊은 곳(z < -5)에만, 돌·구리·석탄은 입구 쪽 절반에만 있다', () => {
    for (const r of MINE_ORE_ROCKS) {
      if (r.kind === 'goldRock' || r.kind === 'diamondRock') expect(r.z).toBeLessThan(-5);
      if (r.kind === 'stoneRock' || r.kind === 'copperRock' || r.kind === 'coalRock') expect(r.z).toBeGreaterThan(0);
    }
  });

  it('기둥·벽·서로·들어온 자리·출구와 겹치지 않고, 모든 바위에 걸어서 손이 닿는다', () => {
    const { width: w, depth: d } = { width: MINE.bounds.maxX - MINE.bounds.minX, depth: MINE.bounds.maxZ - MINE.bounds.minZ };
    for (const r of MINE_ORE_ROCKS) {
      expect(Math.abs(r.x) + ORE_ROCK_RADIUS).toBeLessThan(w / 2);
      expect(Math.abs(r.z) + ORE_ROCK_RADIUS).toBeLessThan(d / 2);
      for (const p of MINE_PILLARS) expect(Math.hypot(p.x - r.x, p.z - r.z)).toBeGreaterThan(p.r + ORE_ROCK_RADIUS + 0.3);
      for (const o of MINE_ORE_ROCKS) if (o !== r) expect(Math.hypot(o.x - r.x, o.z - r.z)).toBeGreaterThan(ORE_ROCK_RADIUS * 2 + 0.6);
    }
    // 들어온 자리(옆자리 포함)와 출구 앞은 비어 있다
    for (const dx of [0, 1.1, -1.1, 2.2, -2.2]) expect(blockedInMine(MINE.spawn.x + dx, MINE.spawn.z)).toBe(false);
    expect(blockedInMine(MINE.exit.x, MINE.exit.z - 0.6)).toBe(false);
    const cells = walkable();
    for (const s of spots) expect(cells.some((c) => Math.hypot(c.x - s.x, c.z - s.z) <= ORE_ROCK_REACH - 0.1), s.id).toBe(true);
  });

  it('보상: 바위별 광석 개수 범위 + 30% 확률로 돌멩이 1개', () => {
    for (const k of ORE_ROCK_KINDS) {
      const t = ORE_ROCK_TABLE[k];
      const low = oreReward(k, () => 0); // 최소 개수 + 돌멩이 보너스(0 < 0.3)
      const high = oreReward(k, () => 0.999); // 최대 개수, 보너스 없음
      const main = (r: typeof low) => r.items.find((i) => i.itemId === t.itemId)!.quantity;
      if (t.itemId === 'stone') {
        expect(main(low)).toBe(t.min + 1);
        expect(main(high)).toBe(t.max);
      } else {
        expect(main(low)).toBe(t.min);
        expect(low.items).toContainEqual({ itemId: 'stone', quantity: 1 });
        expect(main(high)).toBe(t.max);
        expect(high.items).toHaveLength(1);
      }
      expect(low.currency).toBe(0);
    }
    expect(ORE_ROCK_TABLE.goldRock).toMatchObject({ min: 1, max: 1 });
    expect(ORE_ROCK_TABLE.diamondRock).toMatchObject({ min: 1, max: 1 });
    // gatherReward 도 같은 표를 쓴다
    const diamond = spots.find((s) => s.kind === 'diamondRock')!;
    expect(gatherReward(diamond, () => 0.999).items).toEqual([{ itemId: 'diamond', quantity: 1 }]);
  });

  it('다시 나타나는 시간: 일반 2~5분, 금 5~10분, 다이아 10~20분. 캐는 동작은 곡괭이질 2.4초', () => {
    const range = (k: (typeof ORE_ROCK_KINDS)[number]) => [rollRespawnMsFor(k, () => 0), rollRespawnMsFor(k, () => 1)];
    for (const k of ['stoneRock', 'coalRock', 'copperRock', 'ironRock'] as const) expect(range(k)).toEqual([2 * 60_000, 5 * 60_000]);
    expect(range('goldRock')).toEqual([5 * 60_000, 10 * 60_000]);
    expect(range('diamondRock')).toEqual([10 * 60_000, 20 * 60_000]);
    expect(gatherActionFor('ironRock')).toEqual({ action: 'mine', ms: MINE_ACTION_MS });
    expect(MINE_ACTION_MS).toBe(2400);
  });
});

describe('광산 안내 (업데이트 3-C)', () => {
  it('입구 옆 표지판: 마을 안, 입구 앞·길·텃밭·채집 장소를 막지 않고, 서 있을 자리에서 읽을 수 있다', () => {
    const sign = DECOR.find((d) => d.id === 'sign-mine')!;
    expect(sign).toMatchObject({ kind: 'signpost' });
    expect(sign.label).toContain('광산');
    expect(isVillagePosition(sign.x, sign.z)).toBe(true);
    // 입구 앞 서는 자리와 굴 앞은 막히지 않는다
    expect(isCircleBlocked(mineDoorstep().x, mineDoorstep().z)).toBe(false);
    expect(isCircleBlocked(mineDoorstep(0.5).x, mineDoorstep(0.5).z)).toBe(false);
    expect(Math.hypot(sign.x - mineDoorstep().x, sign.z - mineDoorstep().z)).toBeGreaterThan(1.5);
    expect(Math.hypot(sign.x - GARDEN.x, sign.z - GARDEN.z)).toBeGreaterThan(4);
    expect(circleOverlapsCollider(sign.x, sign.z, 0.2, MINE_ENTRANCE_COLLIDER)).toBe(false);
    for (const p of PATHS) expect(distanceToPolyline(sign, p.points, p.closed) - p.width / 2).toBeGreaterThan(0.5);
    for (const s of GATHER_SPOTS.filter((g) => !g.space)) expect(Math.hypot(s.x - sign.x, s.z - sign.z)).toBeGreaterThan(1);
    // 표지판 옆(앞쪽 1m)에 설 수 있다
    expect(isCircleBlocked(sign.x + Math.sin(sign.rotY), sign.z + Math.cos(sign.rotY))).toBe(false);
  });

  it('입장 안내 문구는 지시서 그대로', () => {
    expect(MINE_ENTER_MESSAGE).toBe('⛏️ 광산에 들어왔어요. 반짝이는 바위를 캐 보세요!');
  });
});
