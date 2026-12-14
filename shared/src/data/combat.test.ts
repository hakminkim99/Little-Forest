import { describe, expect, it } from 'vitest';
import {
  BASIC_ATTACK,
  PLAYER_BASE,
  WHIRL,
  attackTargets,
  combatStatsFor,
  damageRoll,
  fountainRevivePoint,
  incomingDamage,
  regenTick,
  reviveValue,
  type CombatTarget,
} from './combat';
import { FOUNTAIN, WISH } from './wish';
import { isCircleBlocked } from '../world/colliders';
import { PLAYER_RADIUS } from '../constants';

const m = (id: string, x: number, z: number, hp = 10, radius = 0.4): CombatTarget => ({ id, x, z, hp, radius });
// rotY 0 = +z 쪽을 본다
const pose = { x: 0, z: 0, rotY: 0 };

describe('전투 수치 (업데이트 8-3B)', () => {
  it('기본 능력치는 HP 100 · MP 40 · 맨손 공격력 2', () => {
    expect(combatStatsFor()).toEqual({ attack: 2, maxHp: 100, maxMp: 40, defense: 0 });
    expect(PLAYER_BASE.maxHp).toBe(100);
    expect(WHIRL.mpCost).toBe(10);
    expect(BASIC_ATTACK.cooldownMs).toBe(600);
  });

  it('기본 공격은 앞쪽 부채꼴 안 가장 가까운 하나만 맞는다', () => {
    const list = [m('far', 0, 2.2), m('near', 0.3, 1.5), m('behind', 0, -1.5), m('side', 1.6, 0.1)];
    expect(attackTargets(pose, list, 'attack')).toEqual(['near']);
    // 뒤와 옆(약 86°)은 부채꼴(±50°) 밖
    expect(attackTargets(pose, [m('behind', 0, -1.5), m('side', 1.6, 0.1)], 'attack')).toEqual([]);
    // 몸 가장자리까지 1.9 를 넘으면 안 맞음
    expect(attackTargets(pose, [m('far', 0, 2.4)], 'attack')).toEqual([]);
    // 바라보는 방향을 돌리면 뒤에 있던 몬스터가 맞는다
    expect(attackTargets({ ...pose, rotY: Math.PI }, [m('behind', 0, -1.5)], 'attack')).toEqual(['behind']);
  });

  it('몸이 겹칠 만큼 붙어 있으면 방향과 상관없이 맞는다', () => {
    expect(attackTargets(pose, [m('hug', 0, -0.6)], 'attack')).toEqual(['hug']);
  });

  it('회오리 베기는 둘레 2.6 안의 몬스터 모두 (가까운 순)', () => {
    const list = [m('a', 0, 2.5), m('b', -1, 0), m('c', 0, -2.9), m('d', 3.5, 0)];
    expect(attackTargets(pose, list, 'whirl')).toEqual(['b', 'a', 'c']);
  });

  it('사라진(HP 0) 몬스터는 맞지 않는다', () => {
    expect(attackTargets(pose, [m('dead', 0, 1, 0), m('live', 0, 1.6)], 'attack')).toEqual(['live']);
    expect(attackTargets(pose, [m('dead', 0, 1, 0)], 'whirl')).toEqual([]);
  });

  it('데미지는 공격력 × (0.9~1.1), 최소 1 · 받는 데미지는 공격력 − 방어력 (최소 1)', () => {
    expect(damageRoll(10, () => 0)).toBe(9);
    expect(damageRoll(10, () => 0.999)).toBe(11);
    expect(damageRoll(2, () => 0.5)).toBe(2);
    expect(damageRoll(2, () => 0.5, WHIRL.multiplier)).toBe(4);
    expect(damageRoll(0.1, () => 0)).toBe(1);
    expect(incomingDamage(8, 0)).toBe(8);
    expect(incomingDamage(8, 6)).toBe(2);
    expect(incomingDamage(3, 9)).toBe(1);
  });

  it('회복은 최대치의 3% (최소 1), 최대치를 넘지 않는다 · 깨어나면 50%', () => {
    expect(regenTick(50, 100)).toBe(53);
    expect(regenTick(99, 100)).toBe(100);
    expect(regenTick(100, 100)).toBe(100);
    expect(regenTick(0, 20)).toBe(1);
    expect(reviveValue(100)).toBe(50);
    expect(reviveValue(40)).toBe(20);
  });

  it('깨어나는 자리는 분수 옆이고 막혀 있지 않으며, 다른 사람과 겹치지 않는다', () => {
    const a = fountainRevivePoint();
    const d = Math.hypot(a.x - FOUNTAIN.x, a.z - FOUNTAIN.z);
    expect(d).toBeGreaterThan(WISH.maxDist);
    expect(d).toBeLessThan(WISH.maxDist + 1.5);
    expect(isCircleBlocked(a.x, a.z, PLAYER_RADIUS)).toBe(false);
    const b = fountainRevivePoint([a]);
    expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(PLAYER_RADIUS * 2);
    expect(isCircleBlocked(b.x, b.z, PLAYER_RADIUS)).toBe(false);
  });
});
