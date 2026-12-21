/** 업데이트 9 작업 2: 주민·장식물에 부딪히기 (서버·클라 공용 규칙) */
import { describe, expect, it } from 'vitest';
import { PLAYER_RADIUS } from '../constants';
import { localToWorld } from '../math';
import { checkDecorationSpot } from '../data/progress';
import { resolveCollisions, stepMovement } from '../movement/stepMovement';
import { BRIDGE, BUILDINGS, PLAZA, doorstep } from './layout';
import { isCircleBlocked, WORLD_COLLIDERS } from './colliders';
import { mineDoorstep } from './mine';
import { ADVENTURE_GATE } from './adventure';
import {
  DECORATION_COLLIDER_RADIUS,
  DECORATION_DOOR_REASON,
  DECORATION_OCCUPIED_REASON,
  DECORATION_PATH_REASON,
  VILLAGER_COLLIDER_RADIUS,
  VillageColliders,
  decorationColliders,
  decorationPathBlockReason,
  solidDecorations,
  villagerColliders,
  withDynamicColliders,
} from './dynamicColliders';

/** 길·건물에서 떨어진 빈 풀밭 (플레이어가 서고 장식물을 놓을 수 있는 자리) */
const MEADOW = { x: 3, z: 9 };

describe('충돌체 모양', () => {
  it('주민은 반지름 0.4 원, 태그 villager', () => {
    expect(villagerColliders([{ x: 1, z: 2 }])).toEqual([{ type: 'circle', x: 1, z: 2, r: VILLAGER_COLLIDER_RADIUS, tag: 'villager' }]);
    expect(VILLAGER_COLLIDER_RADIUS).toBe(0.4);
  });
  it('장식물은 종류별 반지름 원, 태그 decor', () => {
    const list = decorationColliders([
      { itemId: 'flower_pot', x: 0, z: 0 },
      { itemId: 'mushroom_lamp', x: 1, z: 0 },
      { itemId: 'pinwheel', x: 2, z: 0 },
      { itemId: 'wood_crate', x: 3, z: 0 },
      // 업데이트 21-B: 이벤트 한정 장식
      { itemId: 'fishing_flag', x: 4, z: 0 },
      { itemId: 'flower_arch', x: 5, z: 0 },
      // 업데이트 25-B: 구리·철 장식
      { itemId: 'copper_lantern', x: 6, z: 0 },
      { itemId: 'iron_weathervane', x: 7, z: 0 },
    ]);
    expect(list.map((c) => (c.type === 'circle' ? c.r : 0))).toEqual([0.35, 0.3, 0.25, 0.45, 0.2, 0.4, 0.25, 0.25]);
    expect(list.every((c) => c.tag === 'decor')).toBe(true);
    expect(Object.keys(DECORATION_COLLIDER_RADIUS).sort()).toEqual(['copper_lantern', 'fishing_flag', 'flower_arch', 'flower_pot', 'iron_weathervane', 'mushroom_lamp', 'pinwheel', 'wood_crate']);
  });
  it('withDynamicColliders 는 마을 기본 충돌체에 더한다', () => {
    const extra = villagerColliders([{ x: 0, z: 0 }]);
    const opts = withDynamicColliders({}, extra);
    expect(opts.colliders?.length).toBe(WORLD_COLLIDERS.length + 1);
    expect(withDynamicColliders({}, [])).toEqual({});
  });
});

describe('주민에게 부딪히기', () => {
  const villager = { x: MEADOW.x, z: MEADOW.z + 2 };
  const opts = withDynamicColliders({}, villagerColliders([villager]));

  it('주민에게 똑바로 걸어가면 앞에서 멈춘다 (통과하지 않음)', () => {
    let p = { x: MEADOW.x, z: MEADOW.z };
    for (let i = 0; i < 90; i++) p = stepMovement(p, { x: 0, z: 1 }, 1 / 30, opts);
    expect(p.z).toBeLessThan(villager.z);
    expect(Math.hypot(p.x - villager.x, p.z - villager.z)).toBeCloseTo(PLAYER_RADIUS + VILLAGER_COLLIDER_RADIUS, 2);
  });

  it('비스듬히 부딪히면 옆으로 미끄러져 지나간다', () => {
    let p = { x: MEADOW.x - 0.3, z: MEADOW.z };
    for (let i = 0; i < 60; i++) p = stepMovement(p, { x: 0, z: 1 }, 1 / 30, opts);
    expect(p.z).toBeGreaterThan(villager.z); // 주민을 돌아 앞으로 나감
    expect(p.x).toBeLessThan(MEADOW.x - 0.3); // 옆(왼쪽)으로 밀려남
  });

  it('겹친 채로 시작해도 밖으로 밀려난다 (갇히지 않음)', () => {
    const p = resolveCollisions({ x: villager.x + 0.1, z: villager.z }, PLAYER_RADIUS, opts.colliders);
    expect(Math.hypot(p.x - villager.x, p.z - villager.z)).toBeGreaterThanOrEqual(PLAYER_RADIUS + VILLAGER_COLLIDER_RADIUS - 1e-6);
    // 그다음 걸으면 자유롭게 움직인다
    const q = stepMovement(p, { x: 1, z: 0 }, 1 / 30, opts);
    expect(q.x).toBeGreaterThan(p.x);
  });
});

describe('장식물에 부딪히기', () => {
  const crate = { itemId: 'wood_crate', x: MEADOW.x, z: MEADOW.z + 2 };
  const opts = withDynamicColliders({}, decorationColliders([crate]));

  it('장식물 앞에서 멈추고, 비스듬히 가면 옆으로 미끄러진다', () => {
    let p = { x: MEADOW.x, z: MEADOW.z };
    for (let i = 0; i < 90; i++) p = stepMovement(p, { x: 0, z: 1 }, 1 / 30, opts);
    expect(Math.hypot(p.x - crate.x, p.z - crate.z)).toBeCloseTo(PLAYER_RADIUS + 0.45, 2);
    let q = { x: MEADOW.x + 0.3, z: MEADOW.z };
    for (let i = 0; i < 60; i++) q = stepMovement(q, { x: 0, z: 1 }, 1 / 30, opts);
    expect(q.z).toBeGreaterThan(crate.z);
  });

  it('치우면(목록에서 빠지면) 다시 지나갈 수 있다', () => {
    let p = { x: MEADOW.x, z: MEADOW.z };
    for (let i = 0; i < 60; i++) p = stepMovement(p, { x: 0, z: 1 }, 1 / 30, {});
    expect(p.z).toBeGreaterThan(crate.z);
  });
});

describe('VillageColliders (매 틱 새로 만들지 않기)', () => {
  it('장식물이 그대로면 같은 규칙 객체, 주민은 자리만 고친다', () => {
    const vc = new VillageColliders();
    vc.setDecorations([{ itemId: 'flower_pot', x: 3, z: 9 }]);
    vc.setVillagers([{ x: 0, z: 5 }]);
    const a = vc.options();
    expect(vc.setDecorations([{ itemId: 'flower_pot', x: 3, z: 9 }])).toBe(false);
    vc.setVillagers([{ x: 1, z: 6 }]);
    expect(vc.options()).toBe(a);
    const villager = a.colliders!.find((c) => c.tag === 'villager');
    expect(villager).toMatchObject({ x: 1, z: 6 });
    expect(a.colliders!.length).toBe(WORLD_COLLIDERS.length + 2);
  });
  it('장식물이 바뀌면 다시 만든다', () => {
    const vc = new VillageColliders();
    const a = vc.options();
    expect(vc.setDecorations([{ itemId: 'pinwheel', x: 3, z: 9 }])).toBe(true);
    expect(vc.options()).not.toBe(a);
    expect(vc.decorationColliders.length).toBe(1);
  });
});

describe('장식물 놓을 자리 (지나다니는 곳 거절)', () => {
  it('빈 풀밭은 허용', () => {
    expect(decorationPathBlockReason(MEADOW.x, MEADOW.z)).toBeNull();
    expect(checkDecorationSpot(MEADOW.x, MEADOW.z, { x: MEADOW.x - 1.3, z: MEADOW.z }, [], { itemId: 'wood_crate' }).ok).toBe(true);
  });
  it('집·상점 문 앞은 거절', () => {
    for (const b of BUILDINGS) {
      const d = doorstep(b, 0.6);
      expect(decorationPathBlockReason(d.x, d.z)).toBe(DECORATION_DOOR_REASON);
    }
  });
  it('광산·모험의 숲 입구 앞은 거절', () => {
    const m = mineDoorstep(0.8);
    expect(decorationPathBlockReason(m.x, m.z)).toBe(DECORATION_DOOR_REASON);
    const g = localToWorld(ADVENTURE_GATE.x, ADVENTURE_GATE.z, ADVENTURE_GATE.rotY, 0, 0.8);
    expect(decorationPathBlockReason(g.x, g.z)).toBe(DECORATION_DOOR_REASON);
  });
  it('다리 위·다리 끝은 거절', () => {
    for (const s of [0, 1.5, -1.5, BRIDGE.length / 2 + 0.5]) {
      const p = localToWorld(BRIDGE.x, BRIDGE.z, BRIDGE.rotY, 0, s);
      expect(decorationPathBlockReason(p.x, p.z)).toBe(DECORATION_PATH_REASON);
    }
  });
  it('길 한가운데·분수 둘레는 거절', () => {
    expect(decorationPathBlockReason(0, -10)).toBe(DECORATION_PATH_REASON); // 숲으로 가는 길
    expect(decorationPathBlockReason(PLAZA.x + PLAZA.fountainRadius + 0.6, PLAZA.z)).toBe(DECORATION_PATH_REASON);
    expect(checkDecorationSpot(0, -10, { x: 0, z: -9 }, []).ok).toBe(false);
  });
  it('사람·주민이 서 있는 자리는 거절', () => {
    const from = { x: MEADOW.x - 1.3, z: MEADOW.z };
    const r = checkDecorationSpot(MEADOW.x, MEADOW.z, from, [], { itemId: 'flower_pot', occupants: [{ x: MEADOW.x + 0.5, z: MEADOW.z }] });
    expect(r).toEqual({ ok: false, reason: DECORATION_OCCUPIED_REASON });
    const v = checkDecorationSpot(MEADOW.x, MEADOW.z, from, [], { occupants: [{ x: MEADOW.x, z: MEADOW.z + 0.6, radius: VILLAGER_COLLIDER_RADIUS }] });
    expect(v.ok).toBe(false);
    // 충분히 떨어져 있으면 괜찮다 (놓는 나 자신 포함)
    expect(checkDecorationSpot(MEADOW.x, MEADOW.z, from, [], { occupants: [from] }).ok).toBe(true);
  });
  it('놓을 수 있는 자리는 다른 충돌체와 겹치지 않는다', () => {
    expect(isCircleBlocked(MEADOW.x, MEADOW.z, 0.45)).toBe(false);
  });
  it('예전에 길 위에 놓인 장식물은 충돌에서 빠진다 (통과 가능)', () => {
    const onPath = { itemId: 'flower_pot', x: 0, z: -10 };
    const ok = { itemId: 'flower_pot', x: MEADOW.x, z: MEADOW.z };
    expect(solidDecorations([onPath, ok])).toEqual([ok]);
  });
});
