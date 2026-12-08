import { describe, expect, it } from 'vitest';
import { INPUT_DT, INPUT_HZ, MOVE_SPEED, WORLD, PLAYER_RADIUS } from '@little-forest/shared';
import { MovementSystem, type MovableBody } from './movementSystem';

const TICK = 1 / 30;
// 광장 서쪽의 탁 트인 자리 (+x, +z 로 1초 걸어도 부딪히는 것이 없음)
const body = (): MovableBody => ({ x: -6, z: 3, rotY: 0, moving: false, lastInputSeq: 0 });

describe('MovementSystem (서버 이동 검증)', () => {
  it('입력 1초 분량 → MOVE_SPEED 만큼 이동, 방향으로 회전', () => {
    const m = new MovementSystem();
    const b = body();
    m.add('a');
    let seq = 0;
    for (let t = 0; t < 30; t++) {
      m.enqueue('a', b, { seq: ++seq, dx: 1, dz: 0 });
      m.step('a', b, TICK);
    }
    expect(b.x + 6).toBeCloseTo(MOVE_SPEED * 1, 3);
    expect(b.rotY).toBeCloseTo(Math.PI / 2);
    expect(b.moving).toBe(true);
    expect(b.lastInputSeq).toBe(30);
  });

  it('입력을 한꺼번에 많이 보내도(속도 핵) 흐른 시간만큼만 이동한다', () => {
    const m = new MovementSystem();
    const b = body();
    m.add('a');
    // 0.1초 동안 입력 300개를 보냄 (정상이라면 3개)
    for (let i = 1; i <= 300; i++) m.enqueue('a', b, { seq: i, dx: 1, dz: 0 });
    for (let t = 0; t < 3; t++) m.step('a', b, TICK);
    expect(b.x + 6).toBeLessThanOrEqual(MOVE_SPEED * 0.1 + 1e-6);
    // 대기열이 넘친 입력은 버려진다
    expect(m.pendingCount('a')).toBeLessThanOrEqual(30);
  });

  it('잠깐 멈췄다가 몰려온 입력은 최대 0.25초 분량까지만 한 번에 처리', () => {
    const m = new MovementSystem();
    const b = body();
    m.add('a');
    for (let t = 0; t < 90; t++) m.step('a', b, TICK); // 3초 동안 입력 없음
    for (let i = 1; i <= 20; i++) m.enqueue('a', b, { seq: i, dx: 1, dz: 0 });
    m.step('a', b, TICK);
    expect(b.x + 6).toBeLessThanOrEqual(MOVE_SPEED * (0.25 + TICK) + 1e-6);
  });

  it('길이가 1보다 큰 방향은 1로 줄인다', () => {
    const m = new MovementSystem();
    const b = body();
    m.add('a');
    m.enqueue('a', b, { seq: 1, dx: 1, dz: 1 });
    m.step('a', b, INPUT_DT);
    expect(Math.hypot(b.x + 6, b.z - 3)).toBeCloseTo(MOVE_SPEED * INPUT_DT, 6);
  });

  it('이미 처리한 번호의 입력(중복·재전송)은 버린다', () => {
    const m = new MovementSystem();
    const b = body();
    m.add('a');
    expect(m.enqueue('a', b, { seq: 5, dx: 1, dz: 0 })).toBe('queued');
    expect(m.enqueue('a', b, { seq: 5, dx: 1, dz: 0 })).toBe('stale');
    expect(m.enqueue('a', b, { seq: 3, dx: 1, dz: 0 })).toBe('stale');
    m.step('a', b, INPUT_DT);
    expect(b.lastInputSeq).toBe(5);
    expect(m.enqueue('a', b, { seq: 4, dx: 1, dz: 0 })).toBe('stale');
  });

  it('맵 밖으로 나갈 수 없다', () => {
    const m = new MovementSystem();
    const b = body();
    m.add('a');
    let seq = 0;
    for (let t = 0; t < INPUT_HZ * 20; t++) {
      m.enqueue('a', b, { seq: ++seq, dx: 0, dz: 1 });
      m.step('a', b, INPUT_DT);
    }
    expect(Math.hypot(b.x, b.z)).toBeLessThanOrEqual(WORLD.WALKABLE_RADIUS - PLAYER_RADIUS + 1e-6);
  });

  it('입력이 끊기면 moving=false', () => {
    const m = new MovementSystem();
    const b = body();
    m.add('a');
    m.enqueue('a', b, { seq: 1, dx: 1, dz: 0 });
    m.step('a', b, INPUT_DT);
    expect(b.moving).toBe(true);
    m.step('a', b, INPUT_DT);
    expect(b.moving).toBe(false);
  });
});
