/** 업데이트 9: 주민은 사람을 밀지 않는다 (막히면 멈춤 → 3초 뒤 다른 목적지), 장식물은 피해서 걷는다 */
import { describe, expect, it } from 'vitest';
import { MapSchema } from '@colyseus/schema';
import { VILLAGER_PLAYER_GAP, decorationColliders, isCircleBlocked, villagerSpace } from '@little-forest/shared';
import { VillagerState } from '../schema/VillageState';
import { BLOCKED_GIVE_UP_MS, VillagerSystem } from './villagerSystem';

interface BrainLike {
  mode: string;
  until: number;
  target: { x: number; z: number } | null;
}

const DT = 1 / 30;
const MEADOW = { x: 3, z: 9 };

function setup() {
  const map = new MapSchema<VillagerState>();
  let r = 0;
  const sys = new VillagerSystem(map, () => ((r = (r * 9301 + 49297) % 233280), r / 233280));
  sys.init(0);
  const brains = (sys as unknown as { brains: Map<string, BrainLike> }).brains;
  // 모두 세워 두고 모모만 쓴다
  for (const b of brains.values()) {
    b.mode = 'idle';
    b.until = Number.POSITIVE_INFINITY;
  }
  const momo = map.get('momo')!;
  momo.x = MEADOW.x;
  momo.z = MEADOW.z - 1.5;
  const brain = brains.get('momo')!;
  brain.mode = 'walk';
  brain.target = { x: MEADOW.x, z: MEADOW.z + 2 };
  return { sys, momo, brain };
}

describe('주민이 사람 앞에서 멈추기', () => {
  it('걷는 길에 사람이 있으면 그 앞에서 멈추고 사람 자리로 들어가지 않는다', () => {
    const { sys, momo } = setup();
    const person = { x: MEADOW.x, z: MEADOW.z };
    let now = 0;
    for (let i = 0; i < 30; i++) sys.step(DT, (now += 1000 / 30), [person]);
    expect(Math.hypot(momo.x - person.x, momo.z - person.z)).toBeGreaterThanOrEqual(VILLAGER_PLAYER_GAP - 0.05);
    expect(momo.z).toBeLessThan(person.z);
    expect(momo.moving).toBe(false);
  });

  it('3초 넘게 막히면 다른 목적지를 고른다', () => {
    const { sys, brain } = setup();
    const person = { x: MEADOW.x, z: MEADOW.z };
    let now = 0;
    // 사람 앞까지 걸어가 막힘
    for (let i = 0; i < 30; i++) sys.step(DT, (now += 1000 / 30), [person]);
    expect(brain.mode).toBe('walk');
    const blockedTarget = brain.target;
    for (let t = 0; t < BLOCKED_GIVE_UP_MS + 200; t += 1000 / 30) sys.step(DT, (now += 1000 / 30), [person]);
    // 포기하고 쉬었다가 새 목적지로 (같은 목적지에 계속 매달리지 않음)
    for (let i = 0; i < 20; i++) sys.step(DT, (now += 1000 / 30), [person]);
    expect(brain.target).not.toBe(blockedTarget);
  });

  it('사람에게서 멀어지는 걸음은 막지 않는다 (붙은 채로 갇히지 않음)', () => {
    const { sys, momo, brain } = setup();
    const person = { x: MEADOW.x, z: MEADOW.z - 2.0 }; // 모모(z = 7.5) 바로 뒤에 붙어 있음
    brain.target = { x: MEADOW.x, z: MEADOW.z + 2 };
    const startZ = momo.z;
    let now = 0;
    for (let i = 0; i < 15; i++) sys.step(DT, (now += 1000 / 30), [person]);
    expect(momo.z).toBeGreaterThan(startZ + 0.2);
  });

  it('사람이 없으면 그대로 목적지까지 간다', () => {
    const { sys, momo } = setup();
    let now = 0;
    for (let i = 0; i < 30 * 6; i++) sys.step(DT, (now += 1000 / 30), []);
    expect(momo.z).toBeGreaterThan(MEADOW.z);
  });
});

describe('주민이 장식물을 피해서 걷기', () => {
  it('장식물이 길을 막으면 그 앞에서 멈추고 통과하지 않는다', () => {
    const { sys, momo } = setup();
    const crate = { itemId: 'wood_crate', x: MEADOW.x, z: MEADOW.z };
    sys.setObstacles(decorationColliders([crate]));
    let now = 0;
    for (let i = 0; i < 30 * 6; i++) {
      sys.step(DT, (now += 1000 / 30), []);
      expect(Math.hypot(momo.x - crate.x, momo.z - crate.z)).toBeGreaterThanOrEqual(0.4 + 0.45 - 0.01);
    }
  });

  it('새 목적지는 장식물과 겹치지 않는 곳만', () => {
    const map = new MapSchema<VillagerState>();
    const sys = new VillagerSystem(map, Math.random);
    sys.init(0);
    const crates = [{ itemId: 'wood_crate', x: 3, z: 9 }];
    sys.setObstacles(decorationColliders(crates));
    const obstacles = decorationColliders(crates);
    let now = 0;
    for (let i = 0; i < 30 * 60; i++) {
      sys.step(DT, (now += 1000 / 30), []);
      // 업데이트 25-C: 마을 주민만 (포근이는 상점 안)
      map.forEach((v, id) => {
        if (!villagerSpace(id)) expect(isCircleBlocked(v.x, v.z, 0.39, obstacles)).toBe(false);
      });
    }
  });
});
