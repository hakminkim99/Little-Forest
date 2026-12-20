import { describe, expect, it } from 'vitest';
import { PLAYER_RADIUS } from '../constants';
import { INPUT_DT } from '../net/protocol';
import { stepMovement } from '../movement/stepMovement';
import { circleOverlapsCollider } from './colliders';
import { HOUSE_INTERIORS, isVillagePosition, movementOptionsFor } from './interior';
import { MINE, villageOnlyReason } from './mine';
import { HOME_ORIGIN } from './personalHome';
import { HIDE_ORIGIN } from './hideSeek';
import {
  ADVENTURE,
  ADVENTURE_ALL_MONSTER_HOMES,
  ADVENTURE_BOSS_ARENA_RADIUS,
  ADVENTURE_BOSS_HOME,
  ADVENTURE_ORIGIN,
  ADVENTURE_PORTAL,
  ADVENTURE_PORTAL_CLEAR_RADIUS,
  ADVENTURE_PROPS,
  ADVENTURE_PROPS_BEFORE_PORTAL,
  ADVENTURE_SPACE,
  adventurePortalPoint,
  adventurePortalReturnPose,
  adventureZoneAt,
  isAtAdventureExit,
  isAtAdventurePortal,
  isInsideAdventure,
} from './adventure';
import {
  CAVE,
  CAVE_BOSS_HOME,
  CAVE_BOSS_ROOM_RADIUS,
  CAVE_ENTER_MESSAGE,
  CAVE_MONSTER_HOMES,
  CAVE_ORIGIN,
  CAVE_PROPS,
  CAVE_PROP_GAP,
  CAVE_SPACE,
  CAVE_WARNING,
  caveSpawnFor,
  caveZoneAt,
  cavePortalAdvice,
  isAtCaveExit,
  isBattleSpace,
  isCaveSpace,
  isInsideCave,
} from './crystalCave';

const rules = movementOptionsFor(CAVE_SPACE);
const blocked = (x: number, z: number) => rules.colliders!.some((c) => circleOverlapsCollider(x, z, PLAYER_RADIUS, c));
const advRules = movementOptionsFor(ADVENTURE_SPACE);
const advBlocked = (x: number, z: number) => advRules.colliders!.some((c) => circleOverlapsCollider(x, z, PLAYER_RADIUS, c));

/** 시작 자리에서 걸어서 갈 수 있는 격자 칸 (0.5 간격 BFS) */
function walkableFrom(start: { x: number; z: number }, isBlocked: (x: number, z: number) => boolean, inside: (x: number, z: number) => boolean) {
  const step = 0.5;
  const key = (x: number, z: number) => `${Math.round(x / step)},${Math.round(z / step)}`;
  const seen = new Set([key(start.x, start.z)]);
  const queue = [start];
  const out = [start];
  while (queue.length) {
    const c = queue.shift()!;
    for (const [dx, dz] of [[step, 0], [-step, 0], [0, step], [0, -step]]) {
      const n = { x: c.x + dx!, z: c.z + dz! };
      const k = key(n.x, n.z);
      if (seen.has(k) || !inside(n.x, n.z) || isBlocked(n.x, n.z)) continue;
      seen.add(k);
      queue.push(n);
      out.push(n);
    }
  }
  return out;
}

const b = CAVE.bounds;
const insideCave = (x: number, z: number) => x > b.minX + PLAYER_RADIUS && x < b.maxX - PLAYER_RADIUS && z > b.minZ + PLAYER_RADIUS && z < b.maxZ - PLAYER_RADIUS;
const ab = ADVENTURE.bounds;
const insideForest = (x: number, z: number) => x > ab.minX + PLAYER_RADIUS && x < ab.maxX - PLAYER_RADIUS && z > ab.minZ + PLAYER_RADIUS && z < ab.maxZ - PLAYER_RADIUS;

describe('업데이트 23-C: 수정 동굴 공간', () => {
  it('공간 id·이동 규칙, 다른 공간(마을·광산·숲·숨바꼭질·집)과 좌표가 겹치지 않는다', () => {
    expect(isCaveSpace('cave')).toBe(true);
    expect(isCaveSpace('adventure')).toBe(false);
    expect(rules.colliders).toBe(CAVE.colliders);
    expect(rules.bounds).toBe(CAVE.bounds);
    expect(isInsideCave(0, 0)).toBe(false);
    expect(isInsideCave(MINE.origin.x, MINE.origin.z)).toBe(false);
    expect(isInsideCave(ADVENTURE_ORIGIN.x, ADVENTURE_ORIGIN.z)).toBe(false);
    expect(isInsideCave(HIDE_ORIGIN.x, HIDE_ORIGIN.z)).toBe(false);
    expect(isInsideCave(HOME_ORIGIN.x, HOME_ORIGIN.z)).toBe(false);
    for (const h of HOUSE_INTERIORS) expect(isInsideCave(h.origin.x, h.origin.z)).toBe(false);
    // 동굴 사각형과 숲 사각형이 겹치지 않는다
    expect(b.maxX < ab.minX || b.minX > ab.maxX || b.maxZ < ab.minZ || b.minZ > ab.maxZ).toBe(true);
    expect(isVillagePosition(CAVE.spawn.x, CAVE.spawn.z)).toBe(false);
    expect(isInsideAdventure(CAVE.spawn.x, CAVE.spawn.z)).toBe(false);
  });

  it('싸울 수 있는 공간은 모험의 숲과 수정 동굴뿐', () => {
    expect(isBattleSpace(ADVENTURE_SPACE)).toBe(true);
    expect(isBattleSpace(CAVE_SPACE)).toBe(true);
    for (const s of ['', 'mine', 'hide', 'home', 'house-sky']) expect(isBattleSpace(s)).toBe(false);
  });

  it('구역: 입구 → 수정 숲 → 깊은 곳, 보스 방은 깊은 곳 끝', () => {
    expect(caveZoneAt(CAVE.spawn.x, CAVE.spawn.z)).toBe('entrance');
    expect(caveZoneAt(CAVE_ORIGIN.x, CAVE_ORIGIN.z)).toBe('crystal');
    expect(caveZoneAt(CAVE_ORIGIN.x + CAVE_BOSS_HOME.x, CAVE_ORIGIN.z + CAVE_BOSS_HOME.z)).toBe('depths');
    expect(CAVE_MONSTER_HOMES).toHaveLength(14);
  });

  it('수정·바위 사이는 늘 지나갈 만큼 벌어져 있고, 몬스터 자리·보스 방과 겹치지 않는다', () => {
    expect(CAVE_PROPS.length).toBeGreaterThan(30);
    for (const p of CAVE_PROPS) {
      for (const o of CAVE_PROPS) if (o !== p) expect(Math.hypot(o.x - p.x, o.z - p.z)).toBeGreaterThanOrEqual(o.r + p.r + CAVE_PROP_GAP - 1e-6);
      for (const h of CAVE_MONSTER_HOMES) expect(Math.hypot(h.x - p.x, h.z - p.z)).toBeGreaterThan(p.r + 1);
      expect(Math.hypot(CAVE_BOSS_HOME.x - p.x, CAVE_BOSS_HOME.z - p.z)).toBeGreaterThanOrEqual(CAVE_BOSS_ROOM_RADIUS + p.r - 1e-6);
    }
    const ids = new Set(CAVE_PROPS.map((p) => p.id));
    expect(ids.size).toBe(CAVE_PROPS.length);
  });

  it('들어온 자리(옆자리 포함)와 출구 앞은 막혀 있지 않고, 들어온 자리에서 바로 출구가 닿지 않는다', () => {
    for (const dx of [0, 1.1, -1.1, 2.2, -2.2]) expect(blocked(CAVE.spawn.x + dx, CAVE.spawn.z)).toBe(false);
    expect(blocked(CAVE.exit.x, CAVE.exit.z)).toBe(false);
    expect(isAtCaveExit(CAVE.exit.x, CAVE.exit.z - 0.6)).toBe(true);
    expect(isAtCaveExit(CAVE.spawn.x, CAVE.spawn.z)).toBe(false);
    const second = caveSpawnFor([{ x: CAVE.spawn.x, z: CAVE.spawn.z }]);
    expect(second.x).not.toBe(CAVE.spawn.x);
    expect(caveSpawnFor([]).rotY).toBe(Math.PI);
  });

  it('들어온 자리에서 동굴 끝·모든 몬스터 자리·보스 방까지 걸어서 갈 수 있다', () => {
    const cells = walkableFrom({ x: CAVE.spawn.x, z: CAVE.spawn.z }, blocked, insideCave);
    expect(Math.min(...cells.map((c) => c.z))).toBeLessThan(b.minZ + 2);
    for (const h of [...CAVE_MONSTER_HOMES, CAVE_BOSS_HOME]) {
      const x = CAVE_ORIGIN.x + h.x;
      const z = CAVE_ORIGIN.z + h.z;
      expect(cells.some((c) => Math.hypot(c.x - x, c.z - z) < 0.8), `${h.x},${h.z}`).toBe(true);
    }
  });

  it('바위벽 밖으로는 나갈 수 없다', () => {
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7]]) {
      let pos = { x: CAVE.spawn.x, z: CAVE.spawn.z };
      for (let i = 0; i < 900; i++) pos = stepMovement(pos, { x: dx!, z: dz! }, INPUT_DT, rules);
      expect(isInsideCave(pos.x, pos.z)).toBe(true);
    }
  });

  it('안내 문구: 입장·확인창·마을 전용 활동 거절', () => {
    expect(CAVE_ENTER_MESSAGE).toBe('🔮 수정 동굴에 들어왔어요. 숲보다 훨씬 강해요!');
    expect(CAVE_WARNING).toContain('숲보다 훨씬 강해요');
    expect(CAVE_WARNING).toContain('철 칼·철 갑옷');
    expect(villageOnlyReason(CAVE_SPACE)).toBe('수정 동굴 안에서는 할 수 없어요. 마을에 나가서 해 주세요.');
    expect(cavePortalAdvice(3, 3)).toBeNull();
    expect(cavePortalAdvice(5, 4)).toBeNull();
    expect(cavePortalAdvice(2, 3)).toContain('철 장비');
    expect(cavePortalAdvice(3, 0)).not.toBeNull();
  });
});

describe('업데이트 23-C: 모험의 숲 포탈', () => {
  const portal = adventurePortalPoint();

  it('깊은 숲 끝, 보스 공터·몬스터 자리·출구와 떨어져 있다', () => {
    expect(adventureZoneAt(portal.x, portal.z)).toBe('deep');
    expect(Math.hypot(ADVENTURE_PORTAL.x - ADVENTURE_BOSS_HOME.x, ADVENTURE_PORTAL.z - ADVENTURE_BOSS_HOME.z)).toBeGreaterThan(ADVENTURE_BOSS_ARENA_RADIUS + ADVENTURE_PORTAL_CLEAR_RADIUS);
    for (const h of ADVENTURE_ALL_MONSTER_HOMES) expect(Math.hypot(h.x - ADVENTURE_PORTAL.x, h.z - ADVENTURE_PORTAL.z)).toBeGreaterThan(3);
    expect(isAtAdventureExit(portal.x, portal.z)).toBe(false);
    expect(isInsideAdventure(portal.x, portal.z)).toBe(true);
  });

  it('포탈 둘레 나무·바위는 빼기만 했다 (남은 물체 id·자리는 그대로)', () => {
    const before = new Map(ADVENTURE_PROPS_BEFORE_PORTAL.map((p) => [p.id, p]));
    expect(ADVENTURE_PROPS.length).toBeLessThan(ADVENTURE_PROPS_BEFORE_PORTAL.length);
    for (const p of ADVENTURE_PROPS) expect(before.get(p.id)).toEqual(p);
    for (const p of ADVENTURE_PROPS) expect(Math.hypot(p.x - ADVENTURE_PORTAL.x, p.z - ADVENTURE_PORTAL.z)).toBeGreaterThanOrEqual(ADVENTURE_PORTAL_CLEAR_RADIUS + p.r);
  });

  it('숲 입구에서 포탈까지 걸어갈 수 있고, 돌아온 자리는 막혀 있지 않고 포탈 범위 밖이다', () => {
    const cells = walkableFrom({ x: ADVENTURE.spawn.x, z: ADVENTURE.spawn.z }, advBlocked, insideForest);
    expect(cells.some((c) => isAtAdventurePortal(c.x, c.z))).toBe(true);
    const back = adventurePortalReturnPose();
    expect(advBlocked(back.x, back.z)).toBe(false);
    expect(isAtAdventurePortal(back.x, back.z)).toBe(false);
    expect(isAtAdventurePortal(back.x, back.z, 2.5)).toBe(true);
  });
});
