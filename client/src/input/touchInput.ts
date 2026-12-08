import type { InputSource, MoveInput } from './InputSource';

/**
 * 모바일 가상 조이스틱 입력 (업데이트 4단계).
 * 키보드와 같은 { x, forward } 규칙을 쓴다: 오른쪽 x+, 화면 안쪽(앞) forward+.
 * 화면 좌표는 아래로 갈수록 y 가 커지므로, 손잡이를 위로 밀면(dy < 0) forward 가 + 가 된다.
 *
 * DOM 과 떨어진 계산·상태만 여기 두고(테스트 가능), 화면 조각은 ui/TouchControls.tsx 가 그린다.
 */

/** 손잡이 중심이 움직일 수 있는 최대 거리 (px) */
export const JOYSTICK_RADIUS = 46;
/** 이 비율(최대 반경 대비) 안쪽의 작은 움직임은 무시 */
export const JOYSTICK_DEADZONE = 0.12;

const ZERO: MoveInput = { x: 0, forward: 0 };

/**
 * 손가락이 중심에서 (dx, dy) 만큼 떨어져 있을 때의 입력.
 * - 원 밖으로 나가도 최대 1 (원형 제한) → 대각선도 길이 1 을 넘지 않음
 * - 데드존 안은 0, 데드존 바깥은 0 부터 부드럽게 1 까지 커짐
 */
export function joystickVector(dx: number, dy: number, radius = JOYSTICK_RADIUS, deadzone = JOYSTICK_DEADZONE): MoveInput {
  const len = Math.hypot(dx, dy);
  if (!(len > 0) || !(radius > 0)) return ZERO;
  const m = Math.min(len / radius, 1);
  if (m <= deadzone) return ZERO;
  const strength = (m - deadzone) / (1 - deadzone);
  const x = (dx / len) * strength;
  const forward = (-dy / len) * strength;
  // -0 을 0 으로 (테스트·비교가 깔끔하도록)
  return { x: x || 0, forward: forward || 0 };
}

/** 손잡이를 그릴 위치 (원 안으로 제한, px) */
export function joystickKnobOffset(dx: number, dy: number, radius = JOYSTICK_RADIUS): { x: number; y: number } {
  const len = Math.hypot(dx, dy);
  if (!(len > radius)) return { x: dx || 0, y: dy || 0 };
  return { x: (dx / len) * radius, y: (dy / len) * radius };
}

/**
 * 조이스틱 하나의 상태. 처음 누른 손가락(pointerId)만 따라가고, 다른 손가락은 무시한다.
 * 손을 떼거나(up)·취소(cancel)·캡처를 잃으면(lostpointercapture) 즉시 0.
 */
export class JoystickState implements InputSource {
  private pointerId: number | null = null;
  private center = { x: 0, y: 0 };
  private offset = { x: 0, y: 0 };
  private listeners = new Set<() => void>();

  constructor(
    private radius = JOYSTICK_RADIUS,
    private deadzone = JOYSTICK_DEADZONE,
  ) {}

  /** 지금 조이스틱을 잡고 있는 손가락 (없으면 null) */
  get activePointer(): number | null {
    return this.pointerId;
  }

  /** 손잡이 그림 위치 (px) */
  get knob(): { x: number; y: number } {
    return joystickKnobOffset(this.offset.x, this.offset.y, this.radius);
  }

  /** 조이스틱을 눌렀다. 이미 다른 손가락이 잡고 있으면 false (무시) */
  press(pointerId: number, x: number, y: number, centerX: number, centerY: number): boolean {
    if (this.pointerId !== null) return false;
    this.pointerId = pointerId;
    this.center = { x: centerX, y: centerY };
    this.offset = { x: x - centerX, y: y - centerY };
    return true;
  }

  /** 움직임. 잡고 있는 손가락이 아니면 false (무시) */
  move(pointerId: number, x: number, y: number): boolean {
    if (pointerId !== this.pointerId) return false;
    this.offset = { x: x - this.center.x, y: y - this.center.y };
    return true;
  }

  /** 손을 뗌·취소·캡처 잃음. 잡고 있는 손가락이 아니면 false (다른 손가락이 떨어져도 계속 조작) */
  release(pointerId: number): boolean {
    if (pointerId !== this.pointerId) return false;
    this.reset();
    return true;
  }

  /** 무조건 멈춤 (창이 가려짐·조이스틱이 사라짐 등) */
  reset(): void {
    const was = this.pointerId !== null;
    this.pointerId = null;
    this.offset = { x: 0, y: 0 };
    if (was) this.listeners.forEach((fn) => fn());
  }

  /** 밖에서 reset 되었을 때 알림 (손잡이 그림을 가운데로 돌려놓기 위함). 해제 함수를 돌려준다 */
  onReset(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  getMove(): MoveInput {
    if (this.pointerId === null) return ZERO;
    return joystickVector(this.offset.x, this.offset.y, this.radius, this.deadzone);
  }
}

/** 게임 전체가 함께 쓰는 조이스틱 하나 */
export const touchInput = new JoystickState();

/**
 * 키보드와 조이스틱을 합친다. 둘을 더한 뒤 길이가 1 을 넘을 때만 줄인다
 * (각자 이미 1 이하로 맞춰져 있으므로 다시 정규화하지 않는다 → 조이스틱을 살짝 밀면 천천히 걷는 느낌 유지).
 * 같은 방향을 동시에 눌러도 MOVE_SPEED 를 넘지 않고, 반대 방향이면 서로 상쇄된다.
 */
export function combineMoves(a: MoveInput, b: MoveInput): MoveInput {
  const x = a.x + b.x;
  const forward = a.forward + b.forward;
  const len = Math.hypot(x, forward);
  // 1e-9: 키보드 대각선(√½, √½)처럼 반올림으로 1 을 아주 살짝 넘는 값은 그대로 둔다
  return len > 1 + 1e-9 ? { x: x / len, forward: forward / len } : { x, forward };
}

/**
 * 점프 버튼 누름 상태. 처음 누른 손가락이 떼어질 때까지는 다시 누르지 않은 것으로 본다
 * → 꾹 누르고 있거나 다른 손가락이 버튼을 더 눌러도 한 번만 점프.
 */
export class PressOnce {
  private pointerId: number | null = null;

  get pressed(): boolean {
    return this.pointerId !== null;
  }

  /** 새로 눌렸으면 true (이때만 점프를 요청한다) */
  down(pointerId: number): boolean {
    if (this.pointerId !== null) return false;
    this.pointerId = pointerId;
    return true;
  }

  up(pointerId: number): void {
    if (pointerId === this.pointerId) this.pointerId = null;
  }

  reset(): void {
    this.pointerId = null;
  }
}
