/**
 * 서버 권위 이동.
 * - 클라가 보낸 것은 "방향"뿐. 위치는 서버가 shared 의 stepMovement 로 계산한다 (속도·충돌·맵 경계 강제).
 * - 입력 1개 = INPUT_DT 초 이동. 실제로 흐른 시간(시간 예산)만큼만 입력을 처리하므로
 *   입력을 빨리 많이 보내도 더 빨리 움직일 수 없다.
 */
import {
  INPUT_DT,
  INPUT_QUEUE_MAX,
  INPUT_TIME_BUDGET_MAX,
  sanitizeDirection,
  stepMovement,
  type InputMessage,
  type MovementOptions,
  type Vec2,
} from '@little-forest/shared';

export interface MovableBody {
  x: number;
  z: number;
  rotY: number;
  moving: boolean;
  lastInputSeq: number;
}

interface InputQueue {
  inputs: InputMessage[];
  budget: number;
  /** 거부한 입력 수 (로그용) */
  rejected: number;
}

export type InputResult = 'queued' | 'stale' | 'overflow';

export class MovementSystem {
  private queues = new Map<string, InputQueue>();

  add(id: string): void {
    this.queues.set(id, { inputs: [], budget: 0, rejected: 0 });
  }

  remove(id: string): void {
    this.queues.delete(id);
  }

  /** 재접속처럼 같은 캐릭터가 새 연결로 이어질 때: 대기 입력은 비운다 */
  resetQueue(id: string): void {
    const q = this.queues.get(id);
    if (q) {
      q.inputs = [];
      q.budget = 0;
    }
  }

  /**
   * 입력 받기 (형식 검사는 메시지 단계에서 이미 끝남).
   * 번호가 이미 처리한 것보다 작거나 같으면 버린다 (중복·재전송).
   */
  enqueue(id: string, body: MovableBody, input: InputMessage): InputResult {
    const q = this.queues.get(id);
    if (!q) return 'stale';
    const lastQueued = q.inputs.length ? q.inputs[q.inputs.length - 1].seq : body.lastInputSeq;
    if (input.seq <= lastQueued) {
      q.rejected++;
      return 'stale';
    }
    if (q.inputs.length >= INPUT_QUEUE_MAX) {
      q.rejected++;
      return 'overflow';
    }
    q.inputs.push(input);
    return 'queued';
  }

  /** 서버 틱마다: 흐른 시간만큼 예산을 채우고, 예산 안에서 입력을 처리한다 */
  /** options: 공간별 이동 규칙 (마을 = 기본값, 집 안 = 실내 벽·범위 — shared/world/interior.ts 의 movementOptionsFor) */
  step(id: string, body: MovableBody, elapsed: number, options: MovementOptions = {}): void {
    const q = this.queues.get(id);
    if (!q) return;
    q.budget = Math.min(INPUT_TIME_BUDGET_MAX, q.budget + elapsed);

    let movedThisTick = false;
    // 부동소수 오차로 예산이 INPUT_DT 바로 밑에서 멈추지 않도록 아주 작은 여유를 둔다
    while (q.inputs.length > 0 && q.budget >= INPUT_DT - 1e-6) {
      const input = q.inputs.shift()!;
      q.budget -= INPUT_DT;
      const dir = sanitizeDirection(input.dx, input.dz);
      const next: Vec2 = stepMovement({ x: body.x, z: body.z }, dir, INPUT_DT, options);
      body.x = next.x;
      body.z = next.z;
      if (dir.x !== 0 || dir.z !== 0) {
        body.rotY = Math.atan2(dir.x, dir.z);
        movedThisTick = true;
      }
      body.lastInputSeq = input.seq;
    }
    // 입력이 끊기면(키를 뗌) 멈춤. 처리할 입력이 남아 있으면 걷는 중으로 본다.
    body.moving = movedThisTick || q.inputs.some((i) => i.dx !== 0 || i.dz !== 0);
  }

  pendingCount(id: string): number {
    return this.queues.get(id)?.inputs.length ?? 0;
  }
}
