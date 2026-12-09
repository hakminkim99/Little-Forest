/**
 * 내 캐릭터 예측 이동 + 서버 보정 (클라이언트용, 순수 로직이라 테스트 가능).
 *
 * 1) 입력을 만들 때마다 바로 내 화면에서 움직이고(예측), 입력을 기록해 둔다.
 * 2) 서버가 "입력 N번까지 처리했고 위치는 (x,z)" 라고 알려 주면,
 *    그 위치에서 아직 처리 안 된 입력(N+1번 이후)을 같은 규칙으로 다시 적용한다.
 * 서버와 클라가 같은 stepMovement 를 쓰므로, 속도·충돌을 속이지 않는 한 결과가 같다.
 */
import type { Vec2 } from '../math';
import { stepMovement, type MovementOptions } from '../movement/stepMovement';
import { INPUT_DT, INPUT_QUEUE_MAX } from './protocol';

export interface PendingInput {
  seq: number;
  dx: number;
  dz: number;
}

export class MovementPredictor {
  private pending: PendingInput[] = [];
  private nextSeq = 1;
  position: Vec2;

  constructor(
    start: Vec2,
    private options: MovementOptions = {},
  ) {
    this.position = { x: start.x, z: start.z };
  }

  /** 입력 하나를 즉시 적용하고, 서버로 보낼 입력을 돌려준다 */
  applyInput(dx: number, dz: number): PendingInput {
    const input = { seq: this.nextSeq++, dx, dz };
    this.position = stepMovement(this.position, { x: dx, z: dz }, INPUT_DT, this.options);
    this.pending.push(input);
    // 서버 응답이 오래 없으면 오래된 기록은 버린다 (서버도 그만큼만 쌓아 둠)
    if (this.pending.length > INPUT_QUEUE_MAX * 4) this.pending.splice(0, this.pending.length - INPUT_QUEUE_MAX * 4);
    return input;
  }

  /**
   * 서버 확정값으로 보정. 반환값은 보정 전후 위치 차이(디버그·스무딩용).
   */
  reconcile(server: Vec2, lastProcessedSeq: number): number {
    const before = this.position;
    this.pending = this.pending.filter((p) => p.seq > lastProcessedSeq);
    let p: Vec2 = { x: server.x, z: server.z };
    for (const input of this.pending) {
      p = stepMovement(p, { x: input.dx, z: input.dz }, INPUT_DT, this.options);
    }
    this.position = p;
    return Math.hypot(p.x - before.x, p.z - before.z);
  }

  /** 서버에 새로 들어갔을 때 등: 위치를 통째로 바꾸고 기록을 지운다 */
  reset(position: Vec2, lastProcessedSeq = 0): void {
    this.position = { x: position.x, z: position.z };
    this.pending = [];
    this.nextSeq = Math.max(this.nextSeq, lastProcessedSeq + 1);
  }

  /** 이동 규칙(충돌체·이동 범위) 바꾸기 — 마을 ↔ 집 안처럼 공간이 바뀔 때 */
  setOptions(options: MovementOptions): void {
    this.options = options;
  }

  get pendingCount(): number {
    return this.pending.length;
  }
}
