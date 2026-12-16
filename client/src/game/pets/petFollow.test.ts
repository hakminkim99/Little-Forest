import { describe, expect, it } from 'vitest';
import { PET_FOLLOW_DISTANCE, PET_RADIUS, PET_TELEPORT_DISTANCE, isCircleBlocked, type Collider } from '@little-forest/shared';
import { PET_ARRIVE, newPetSim, petTarget, stepPet, type PetOwner } from './petFollow';

const owner = (over: Partial<PetOwner> = {}): PetOwner => ({ x: 0, z: 0, rotY: 0, speed: 0, seated: false, fishing: false, ...over });
const run = (sim: ReturnType<typeof newPetSim>, o: PetOwner, seconds: number, move = {}, random = () => 0.5) => {
  for (let t = 0; t < seconds; t += 1 / 60) stepPet(sim, o, 1 / 60, move, random);
  return sim;
};
// 테스트는 빈 마을(충돌체 없음)에서
const open = { colliders: [] as Collider[] };

describe('반려동물 따라다니기 (업데이트 6-1B)', () => {
  it('처음에는 주인 뒤쪽 자리에 바로 놓인다', () => {
    const sim = stepPet(newPetSim(), owner({ x: 3, z: 4 }), 1 / 60, open);
    const t = petTarget(owner({ x: 3, z: 4 }));
    expect(sim).toMatchObject({ placed: true, speed: 0 });
    expect(Math.hypot(sim.x - t.x, sim.z - t.z)).toBeLessThan(1e-6);
    // rotY 0 = +z 를 바라봄 → 뒤쪽은 z 가 작은 쪽
    expect(t.z).toBeCloseTo(4 - PET_FOLLOW_DISTANCE);
  });

  it('가까우면 멈추고, 주인이 걸어가면 따라가 다시 뒤쪽에 선다', () => {
    const sim = stepPet(newPetSim(), owner(), 1 / 60, open);
    run(sim, owner(), 1, open);
    expect(sim.speed).toBe(0);
    const o = owner({ z: 3, speed: 4.2 });
    run(sim, o, 0.2, open);
    expect(sim.speed).toBeGreaterThan(0);
    run(sim, { ...o, speed: 0 }, 3, open);
    const t = petTarget(o);
    expect(Math.hypot(sim.x - t.x, sim.z - t.z)).toBeLessThan(PET_ARRIVE + 0.01);
    expect(sim.speed).toBe(0);
  });

  it('멀수록 빨리 다가간다 (최대 PET_SPEED 를 넘지 않음)', () => {
    const near = stepPet(newPetSim(), owner(), 1 / 60, open);
    const far = stepPet(newPetSim(), owner(), 1 / 60, open);
    run(near, owner({ z: 1 }), 0.5, open);
    run(far, owner({ z: 4 }), 0.5, open);
    expect(far.speed).toBeGreaterThan(near.speed);
    expect(far.speed).toBeLessThanOrEqual(4.8 + 1e-6);
  });

  it('주인에게서 아주 멀어지면(순간이동·집 출입) 곁으로 바로 옮긴다', () => {
    const sim = stepPet(newPetSim(), owner(), 1 / 60, open);
    const o = owner({ x: PET_TELEPORT_DISTANCE + 5, z: 0 });
    stepPet(sim, o, 1 / 60, open);
    const t = petTarget(o);
    expect(Math.hypot(sim.x - t.x, sim.z - t.z)).toBeLessThan(1e-6);
  });

  it('주인이 앉거나 누우면 발치에 앉고, 낚시 중이면 옆에서 주인이 보는 쪽을 본다', () => {
    const seated = owner({ seated: true });
    const sim = stepPet(newPetSim(), seated, 1 / 60, open);
    run(sim, seated, 2, open);
    expect(sim.pose).toBe('sit');
    const t = petTarget(seated);
    expect(Math.hypot(t.x, t.z)).toBeLessThan(1);
    expect(t.z).toBeGreaterThan(0); // 발치 = 앞쪽

    const fishing = owner({ fishing: true, rotY: Math.PI / 2 });
    const f = stepPet(newPetSim(), fishing, 1 / 60, open);
    run(f, fishing, 3, open);
    expect(Math.abs(Math.atan2(Math.sin(f.rotY - Math.PI / 2), Math.cos(f.rotY - Math.PI / 2)))).toBeLessThan(0.1);
    expect(f.pose).not.toBe('sit');
  });

  it('멈춰 있으면 가끔 다른 자세 (두리번·꼬리 흔들기·앉기)', () => {
    const sim = stepPet(newPetSim(), owner(), 1 / 60, open);
    const poses = new Set<string>();
    let r = 0;
    const seq = [0.1, 0.5, 0.7, 0.9];
    for (let i = 0; i < 4; i++) {
      run(sim, owner(), 8, open, () => seq[r++ % seq.length]);
      poses.add(sim.pose);
    }
    expect(poses.size).toBeGreaterThan(1);
  });

  it('충돌체 안으로 들어가지 않는다 (살짝 밀려난다)', () => {
    const wall: Collider = { type: 'box', x: 0, z: -0.6, hw: 2, hd: 0.2, rotY: 0, tag: 'wall' };
    const move = { colliders: [wall] };
    const sim = stepPet(newPetSim(), owner({ z: 2 }), 1 / 60, move);
    run(sim, owner({ z: 2 }), 0.2, move);
    run(sim, owner({ z: -3, speed: 4 }), 3, move);
    expect(isCircleBlocked(sim.x, sim.z, PET_RADIUS - 0.01, [wall])).toBe(false);
  });
});

// ───────────── 업데이트 19-B: 공놀이 ─────────────
import { FETCH_MAX_S } from '@little-forest/shared';
import { FETCH_ABANDON_DISTANCE, startFetch } from './petFollow';

describe('공놀이 (업데이트 19-B)', () => {
  const settled = () => {
    const sim = stepPet(newPetSim(), owner(), 1 / 60, open);
    run(sim, owner(), 1, open);
    return sim;
  };

  it('던지면 달려가 물고 → 가져와 → 내려놓고 → 끝나면 다시 따라다닌다', () => {
    const sim = settled();
    startFetch(sim, owner(), 'puppy', 123, open);
    expect(sim.fetch?.phase).toBe('run');
    const seen = new Set<string>();
    for (let t = 0; t < FETCH_MAX_S && sim.fetch; t += 1 / 60) {
      stepPet(sim, owner(), 1 / 60, open);
      if (sim.fetch) seen.add(sim.fetch.phase);
    }
    expect(sim.fetch).toBeNull();
    expect([...seen]).toEqual(expect.arrayContaining(['run', 'grab', 'return', 'drop']));
  });

  it('같은 seed 면 공이 같은 곳에 떨어진다 (모든 화면이 같은 모습)', () => {
    const a = settled();
    const b = settled();
    startFetch(a, owner({ rotY: 0.4 }), 'hamster', 777, open);
    startFetch(b, owner({ rotY: 0.4 }), 'hamster', 777, open);
    expect(a.fetch?.points).toEqual(b.fetch?.points);
    for (let i = 0; i < 60; i++) {
      stepPet(a, owner({ rotY: 0.4 }), 1 / 60, open);
      stepPet(b, owner({ rotY: 0.4 }), 1 / 60, open);
    }
    expect(a.fetch?.ball).toEqual(b.fetch?.ball);
  });

  it('공은 벽 안에 박히지 않는다 (충돌체 밖으로 밀어낸다)', () => {
    const wall: Collider = { type: 'circle', x: 0, z: 5, r: 2, tag: 'rock' };
    const sim = settled();
    startFetch(sim, owner(), 'puppy', 5, { colliders: [wall] });
    const f = sim.fetch!;
    for (const p of [f.points.landing, f.points.final]) expect(isCircleBlocked(p.x, p.z, 0.12, [wall])).toBe(false);
  });

  it('주인이 멀리 가면 공을 놓고 따라온다', () => {
    const sim = settled();
    startFetch(sim, owner(), 'puppy', 9, open);
    stepPet(sim, owner({ x: FETCH_ABANDON_DISTANCE + 2 }), 1 / 60, open);
    expect(sim.fetch).toBeNull();
  });

  it('순간이동하면 공놀이는 접고 주인 곁으로 바로 옮겨진다', () => {
    const sim = settled();
    startFetch(sim, owner(), 'puppy', 9, open);
    stepPet(sim, owner({ x: 20, z: 20 }), 1 / 60, open);
    expect(sim.fetch).toBeNull();
    expect(Math.hypot(sim.x - 20, sim.z - 20)).toBeLessThan(2);
  });

  it('고양이는 딴짓하는 seed 에서 dawdle 단계를 거친다', () => {
    let seed = 0;
    // 딴짓하는 seed 하나를 찾는다
    for (; seed < 200; seed++) {
      const s = settled();
      startFetch(s, owner(), 'kitten', seed, open);
      if (s.fetch!.plan.dawdle > 0) break;
    }
    const sim = settled();
    startFetch(sim, owner(), 'kitten', seed, open);
    const seen = new Set<string>();
    for (let t = 0; t < FETCH_MAX_S + 3 && sim.fetch; t += 1 / 60) {
      stepPet(sim, owner(), 1 / 60, open);
      if (sim.fetch) seen.add(sim.fetch.phase);
    }
    expect(seen.has('dawdle')).toBe(true);
    expect(sim.fetch).toBeNull();
  });
});
