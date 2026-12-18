/**
 * 업데이트 20-C: 두리가 술래일 때의 움직임 (서버 메모리에서만 — 혼자 놀기 때 사람 대신 술래를 한다).
 * 숨는 자리를 무작위 순서로 하나씩 천천히 걸어가 앞에서 잠깐 둘러본 뒤 "찾아보기"를 한다.
 * 숨은 사람이 어디 있는지는 모른다 — 자리를 확인하는 것도 사람 술래와 똑같이 hideSeekSystem 의 찾기 한 곳을 지난다 (시야 판정 없음).
 * 길이 막히면 일정 시간 뒤 확인 지점으로 건너뛴다 (영원히 안 멈춤).
 */
import {
  HIDE_DURI_LOOK_MS,
  HIDE_DURI_SPEED,
  HIDE_DURI_STUCK_MS,
  HIDE_FIELD_DEF,
  HIDE_SPOTS,
  hideSpotSearchPoint,
  hideSpotWorld,
  resolveCollisions,
  type HideSpot,
} from '@little-forest/shared';

const ARRIVE = 0.35;

export class DuriSeeker {
  x = 0;
  z = 0;
  rotY = 0;
  moving = false;
  private order: HideSpot[] = [];
  private idx = 0;
  private mode: 'walk' | 'look' = 'walk';
  private lookLeftMs = 0;
  private stuckMs = 0;

  constructor(private random: () => number) {}

  /** 술래를 시작하는 자리에 세우고 순서를 새로 섞는다 */
  reset(at: { x: number; z: number; rotY: number }): void {
    this.x = at.x;
    this.z = at.z;
    this.rotY = at.rotY;
    this.moving = false;
    this.mode = 'walk';
    this.lookLeftMs = 0;
    this.stuckMs = 0;
    this.reshuffle();
  }

  private reshuffle(): void {
    const a = [...HIDE_SPOTS];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.min(i, Math.floor(this.random() * (i + 1)));
      [a[i], a[j]] = [a[j], a[i]];
    }
    this.order = a;
    this.idx = 0;
  }

  /** 한 틱 (dt: 초). 둘러보기를 마친 자리가 있으면 돌려준다 (그 자리를 "찾아보기" 하라는 뜻) */
  step(dt: number): HideSpot | null {
    const spot = this.order[this.idx];
    if (this.mode === 'look') {
      this.moving = false;
      this.lookLeftMs -= dt * 1000;
      if (this.lookLeftMs > 0) return null;
      this.idx += 1;
      if (this.idx >= this.order.length) this.reshuffle();
      this.mode = 'walk';
      this.stuckMs = 0;
      return spot;
    }
    const target = hideSpotSearchPoint(spot);
    const dx = target.x - this.x;
    const dz = target.z - this.z;
    const d = Math.hypot(dx, dz);
    if (d < ARRIVE) {
      const c = hideSpotWorld(spot);
      this.rotY = Math.atan2(c.x - this.x, c.z - this.z);
      this.mode = 'look';
      this.lookLeftMs = HIDE_DURI_LOOK_MS;
      this.moving = false;
      return null;
    }
    const want = Math.min(d, HIDE_DURI_SPEED * dt);
    const next = resolveCollisions({ x: this.x + (dx / d) * want, z: this.z + (dz / d) * want }, undefined, HIDE_FIELD_DEF.colliders, HIDE_FIELD_DEF.bounds);
    const got = Math.hypot(next.x - this.x, next.z - this.z);
    this.rotY = Math.atan2(dx, dz);
    this.x = next.x;
    this.z = next.z;
    this.moving = got > 1e-4;
    this.stuckMs = got < want * 0.3 ? this.stuckMs + dt * 1000 : 0;
    if (this.stuckMs >= HIDE_DURI_STUCK_MS) {
      this.x = target.x;
      this.z = target.z;
      this.stuckMs = 0;
      this.moving = false;
    }
    return null;
  }
}
