import { describe, expect, it } from 'vitest';
import { MOVE_SPEED } from '../constants';
import { stepMovement } from '../movement/stepMovement';
import { SPAWN_POINTS } from '../world/spawn';
import { MovementPredictor } from './prediction';
import { SnapshotBuffer } from './interpolation';
import { INPUT_DT, isEmote } from './protocol';

describe('MovementPredictor', () => {
  it('입력 하나는 INPUT_DT 초만큼 이동한다', () => {
    const p = new MovementPredictor({ x: 0, z: 3.1 });
    const input = p.applyInput(1, 0);
    expect(input.seq).toBe(1);
    expect(p.position.x).toBeCloseTo(MOVE_SPEED * INPUT_DT, 6);
  });

  it('서버가 모든 입력을 같은 규칙으로 처리했다면 보정 후에도 위치가 같다', () => {
    const start = SPAWN_POINTS[0];
    const client = new MovementPredictor(start);
    // 서버 시뮬레이션: 같은 입력을 같은 함수로
    let server = { ...start };
    const inputs = Array.from({ length: 40 }, (_, i) => client.applyInput(Math.cos(i / 7), Math.sin(i / 7)));
    // 서버가 25번까지만 처리한 시점의 응답
    for (const input of inputs.slice(0, 25)) server = stepMovement(server, { x: input.dx, z: input.dz }, INPUT_DT);
    const predicted = { ...client.position };
    const correction = client.reconcile(server, 25);
    expect(correction).toBeLessThan(1e-9);
    expect(client.position.x).toBeCloseTo(predicted.x, 9);
    expect(client.pendingCount).toBe(15);
  });

  it('서버가 다른 위치를 확정하면 그 위치 기준으로 남은 입력을 다시 적용한다', () => {
    const client = new MovementPredictor({ x: 0, z: 3.1 });
    for (let i = 0; i < 10; i++) client.applyInput(1, 0);
    // 서버는 5번까지 처리했지만 위치가 z 로 1 만큼 다름 (예: 다른 규칙으로 막힘)
    client.reconcile({ x: 5 * MOVE_SPEED * INPUT_DT, z: 4.1 }, 5);
    expect(client.position.z).toBeCloseTo(4.1, 6);
    expect(client.position.x).toBeCloseTo(10 * MOVE_SPEED * INPUT_DT, 6);
  });
});

describe('SnapshotBuffer', () => {
  it('두 스냅샷 사이를 시간 비율로 보간한다', () => {
    const b = new SnapshotBuffer();
    b.push({ t: 0, x: 0, z: 0, rotY: 0, moving: true });
    b.push({ t: 100, x: 1, z: 2, rotY: 1, moving: true });
    const s = b.sample(25)!;
    expect(s.x).toBeCloseTo(0.25);
    expect(s.z).toBeCloseTo(0.5);
    expect(s.rotY).toBeCloseTo(0.25);
  });

  it('범위 밖이면 처음/마지막 위치, 멀리 떨어진 두 점은 순간이동', () => {
    const b = new SnapshotBuffer();
    b.push({ t: 0, x: 0, z: 0, rotY: 0, moving: false });
    b.push({ t: 50, x: 10, z: 0, rotY: 0, moving: false });
    expect(b.sample(-10)!.x).toBe(0);
    expect(b.sample(500)!.x).toBe(10);
    expect(b.sample(10)!.x).toBe(10);
  });

  it('각도는 짧은 쪽으로 돈다', () => {
    const b = new SnapshotBuffer();
    b.push({ t: 0, x: 0, z: 0, rotY: 3, moving: true });
    b.push({ t: 100, x: 0, z: 0, rotY: -3, moving: true });
    const r = b.sample(50)!.rotY;
    expect(Math.abs(Math.abs(r) - Math.PI)).toBeLessThan(0.01);
  });
});

it('감정 표현 허용 목록', () => {
  expect(isEmote('wave')).toBe(true);
  expect(isEmote('<script>')).toBe(false);
  expect(isEmote(3)).toBe(false);
});
