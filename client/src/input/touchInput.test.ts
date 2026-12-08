import { describe, expect, it } from 'vitest';
import {
  JOYSTICK_DEADZONE,
  JOYSTICK_RADIUS,
  JoystickState,
  PressOnce,
  combineMoves,
  joystickKnobOffset,
  joystickVector,
} from './touchInput';
import { keyboardInput } from './keyboardInput';

const R = JOYSTICK_RADIUS;
const len = (m: { x: number; forward: number }) => Math.hypot(m.x, m.forward);

describe('조이스틱 입력 계산', () => {
  it('가운데면 입력 0', () => {
    expect(joystickVector(0, 0)).toEqual({ x: 0, forward: 0 });
  });

  it('위로 밀면 전진(forward+), 아래로 밀면 후진 — 키보드 W/S 와 같은 방향', () => {
    const up = joystickVector(0, -R);
    expect(up.forward).toBeCloseTo(1);
    expect(up.x).toBeCloseTo(0);
    const down = joystickVector(0, R);
    expect(down.forward).toBeCloseTo(-1);
  });

  it('오른쪽은 x+, 왼쪽은 x− — 키보드 D/A 와 같은 방향', () => {
    expect(joystickVector(R, 0).x).toBeCloseTo(1);
    expect(joystickVector(-R, 0).x).toBeCloseTo(-1);
    expect(joystickVector(R, 0).forward).toBeCloseTo(0);
  });

  it('대각선도 길이 1 을 넘지 않는다 (밖으로 크게 밀어도)', () => {
    for (const k of [1, 2, 10]) {
      const m = joystickVector(R * k, -R * k);
      expect(len(m)).toBeLessThanOrEqual(1 + 1e-9);
      expect(m.x).toBeGreaterThan(0);
      expect(m.forward).toBeGreaterThan(0);
    }
    expect(len(joystickVector(R, -R))).toBeCloseTo(1);
  });

  it('원 밖으로 나가도 최대값은 1, 손잡이도 원 안에 머문다', () => {
    expect(len(joystickVector(0, -R * 5))).toBeCloseTo(1);
    const knob = joystickKnobOffset(R * 3, R * 4);
    expect(Math.hypot(knob.x, knob.y)).toBeCloseTo(R);
    expect(joystickKnobOffset(5, -7)).toEqual({ x: 5, y: -7 });
  });

  it('데드존(최대 반경의 약 12%) 안은 0, 바깥은 0 부터 부드럽게 커진다', () => {
    expect(JOYSTICK_DEADZONE).toBeCloseTo(0.12);
    expect(len(joystickVector(0, -R * JOYSTICK_DEADZONE * 0.9))).toBe(0);
    const justOut = len(joystickVector(0, -R * (JOYSTICK_DEADZONE + 0.02)));
    expect(justOut).toBeGreaterThan(0);
    expect(justOut).toBeLessThan(0.05);
    // 조금 밀면 천천히, 많이 밀면 최대 — 반경에 따라 커지기만 한다
    let prev = 0;
    for (let f = 0.15; f <= 1; f += 0.05) {
      const v = len(joystickVector(0, -R * f));
      expect(v).toBeGreaterThanOrEqual(prev);
      prev = v;
    }
    expect(len(joystickVector(0, -R * 0.5))).toBeGreaterThan(0.35);
    expect(len(joystickVector(0, -R * 0.5))).toBeLessThan(0.65);
  });
});

describe('조이스틱 손가락 처리', () => {
  const C = { x: 100, y: 500 };

  it('누르고 끌면 입력, 손을 떼면 즉시 0', () => {
    const j = new JoystickState();
    expect(j.press(1, C.x, C.y, C.x, C.y)).toBe(true);
    expect(len(j.getMove())).toBe(0);
    j.move(1, C.x, C.y - R);
    expect(j.getMove().forward).toBeCloseTo(1);
    expect(j.release(1)).toBe(true);
    expect(j.getMove()).toEqual({ x: 0, forward: 0 });
    expect(j.knob).toEqual({ x: 0, y: 0 });
  });

  it('pointercancel·lostpointercapture 도 같은 release 로 0 이 된다', () => {
    const j = new JoystickState();
    j.press(7, C.x + R, C.y, C.x, C.y);
    expect(j.getMove().x).toBeCloseTo(1);
    j.release(7); // 취소·캡처 잃음 모두 이 경로
    expect(len(j.getMove())).toBe(0);
    expect(j.activePointer).toBeNull();
  });

  it('다른 손가락의 움직임·떼기는 조이스틱을 바꾸지 않는다', () => {
    const j = new JoystickState();
    j.press(1, C.x, C.y, C.x, C.y);
    j.move(1, C.x, C.y - R);
    // 두 번째 손가락(카메라를 돌리는 손가락 등)
    expect(j.press(2, C.x + R, C.y, C.x, C.y)).toBe(false);
    expect(j.move(2, C.x - R, C.y)).toBe(false);
    expect(j.release(2)).toBe(false);
    expect(j.getMove().forward).toBeCloseTo(1);
    expect(j.getMove().x).toBeCloseTo(0);
    expect(j.activePointer).toBe(1);
  });

  it('손가락이 조이스틱 밖으로 나가도 최대 입력을 넘지 않고, 방향을 빠르게 바꿔도 끊기지 않는다', () => {
    const j = new JoystickState();
    j.press(1, C.x, C.y, C.x, C.y);
    for (const [dx, dy] of [[300, 0], [0, -300], [-300, 300], [5, 5], [-R, 0]]) {
      j.move(1, C.x + dx, C.y + dy);
      expect(len(j.getMove())).toBeLessThanOrEqual(1 + 1e-9);
    }
    expect(j.getMove().x).toBeCloseTo(-1);
  });

  it('reset 은 잡고 있던 손가락과 상관없이 멈춘다 (창이 가려지거나 조작 버튼이 숨겨질 때)', () => {
    const j = new JoystickState();
    j.press(3, C.x, C.y - R, C.x, C.y);
    j.reset();
    expect(len(j.getMove())).toBe(0);
    expect(j.press(4, C.x, C.y, C.x, C.y)).toBe(true);
  });

  it('밖에서 멈추면(reset) 손잡이 그림에 알린다 (잡고 있지 않을 때는 알리지 않음)', () => {
    const j = new JoystickState();
    let calls = 0;
    const off = j.onReset(() => calls++);
    j.reset();
    expect(calls).toBe(0);
    j.press(1, C.x, C.y - R, C.x, C.y);
    j.reset();
    expect(calls).toBe(1);
    off();
    j.press(1, C.x, C.y, C.x, C.y);
    j.reset();
    expect(calls).toBe(1);
  });
});

describe('키보드 + 조이스틱 합치기', () => {
  it('PC 키보드 입력은 그대로 (조이스틱 0)', () => {
    expect(combineMoves({ x: 0, forward: 1 }, { x: 0, forward: 0 })).toEqual({ x: 0, forward: 1 });
    const diag = { x: Math.SQRT1_2, forward: Math.SQRT1_2 };
    expect(combineMoves(diag, { x: 0, forward: 0 })).toEqual(diag);
  });

  it('조이스틱만 쓰면 그 값 그대로 (살짝 밀면 천천히 — 다시 정규화하지 않음)', () => {
    const half = joystickVector(0, -R * 0.5);
    expect(combineMoves({ x: 0, forward: 0 }, half)).toEqual(half);
  });

  it('둘을 동시에 써도 길이 1(MOVE_SPEED)을 넘지 않고, 반대 방향이면 상쇄된다', () => {
    expect(len(combineMoves({ x: 0, forward: 1 }, { x: 0, forward: 1 }))).toBeCloseTo(1);
    expect(len(combineMoves({ x: 1, forward: 0 }, { x: 0, forward: 1 }))).toBeCloseTo(1);
    expect(combineMoves({ x: 0, forward: 1 }, { x: 0, forward: -1 })).toEqual({ x: 0, forward: 0 });
  });

  it('키를 누르지 않은 키보드는 0 을 준다 (조이스틱만으로 움직일 수 있음)', () => {
    expect(keyboardInput.getMove()).toEqual({ x: 0, forward: 0 });
  });
});

describe('점프 버튼 누름', () => {
  it('한 번 누르면 한 번, 꾹 누르고 있거나 다른 손가락이 더 눌러도 다시 누른 것이 아니다', () => {
    const p = new PressOnce();
    expect(p.down(1)).toBe(true);
    expect(p.down(1)).toBe(false);
    expect(p.down(2)).toBe(false);
    p.up(2); // 다른 손가락이 떨어져도 계속 눌린 상태
    expect(p.pressed).toBe(true);
    p.up(1);
    expect(p.pressed).toBe(false);
    expect(p.down(1)).toBe(true);
  });
});
