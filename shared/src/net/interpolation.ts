/**
 * 다른 플레이어를 부드럽게 보여 주기 위한 보간.
 * 서버 상태는 약 50ms 간격으로 띄엄띄엄 오므로, 받은 시각과 함께 저장해 두고
 * "지금보다 조금 과거(INTERPOLATION_DELAY_MS)"의 위치를 두 스냅샷 사이에서 계산해 그린다.
 */

export interface Snapshot {
  /** 받은 시각 (ms, performance.now 기준) */
  t: number;
  x: number;
  z: number;
  rotY: number;
  moving: boolean;
}

/** 보간용 지연. 상태 전송 간격(50ms)의 2배 정도면 패킷 하나가 늦어도 끊기지 않는다 */
export const INTERPOLATION_DELAY_MS = 110;
const MAX_SNAPSHOTS = 30;
/** 이보다 많이 떨어진 두 스냅샷 사이는 보간하지 않고 바로 옮긴다 (재접속·입장 지점 이동) */
const TELEPORT_DISTANCE = 4;

export function lerpAngle(from: number, to: number, t: number): number {
  const diff = Math.atan2(Math.sin(to - from), Math.cos(to - from));
  return from + diff * t;
}

export class SnapshotBuffer {
  private snapshots: Snapshot[] = [];

  push(s: Snapshot): void {
    const last = this.snapshots[this.snapshots.length - 1];
    // 같은 시각에 두 번 들어오면 무시 (멈춰 있어도 계속 쌓아야 시간축이 이어진다)
    if (last && last.t >= s.t) return;
    this.snapshots.push(s);
    if (this.snapshots.length > MAX_SNAPSHOTS) this.snapshots.shift();
  }

  get latest(): Snapshot | undefined {
    return this.snapshots[this.snapshots.length - 1];
  }

  /** renderTime 시점의 위치 */
  sample(renderTime: number): Snapshot | undefined {
    const list = this.snapshots;
    if (list.length === 0) return undefined;
    if (renderTime <= list[0].t) return list[0];
    for (let i = list.length - 1; i > 0; i--) {
      const a = list[i - 1];
      const b = list[i];
      if (renderTime >= a.t && renderTime <= b.t) {
        if (Math.hypot(b.x - a.x, b.z - a.z) > TELEPORT_DISTANCE) return b;
        const k = b.t === a.t ? 1 : (renderTime - a.t) / (b.t - a.t);
        return {
          t: renderTime,
          x: a.x + (b.x - a.x) * k,
          z: a.z + (b.z - a.z) * k,
          rotY: lerpAngle(a.rotY, b.rotY, k),
          moving: k < 0.5 ? a.moving : b.moving,
        };
      }
    }
    // 가장 최근 스냅샷보다 뒤 → 더 앞으로 추측하지 않고 마지막 위치에 머문다
    return list[list.length - 1];
  }
}

/** 보간 지연의 상한 (이보다 늦게 그리면 다른 사람이 너무 늦게 움직여 보인다) */
export const MAX_INTERPOLATION_DELAY_MS = 350;

/**
 * 서버 상태가 도착하는 간격의 흔들림(지터)을 재서 보간 지연을 자동으로 맞춘다.
 * 네트워크가 고르면 기본값(110ms) 그대로, 들쭉날쭉하면 조금 더 과거를 그려서
 * 다음 스냅샷이 오기 전에 바닥나 멈칫하는 일을 줄인다.
 */
export class JitterTracker {
  private last: number | null = null;
  private meanInterval: number;
  private deviation = 0;
  private current = INTERPOLATION_DELAY_MS;

  constructor(private expectedIntervalMs = 50) {
    this.meanInterval = expectedIntervalMs;
  }

  /** 상태가 도착한 시각(ms) */
  push(now: number): void {
    if (this.last !== null) {
      const interval = now - this.last;
      // 탭이 가려져 오래 멈췄던 경우 등 너무 큰 간격은 통계에서 뺀다
      if (interval < 2000) {
        this.meanInterval += (interval - this.meanInterval) * 0.1;
        this.deviation += (Math.abs(interval - this.meanInterval) - this.deviation) * 0.1;
      }
    }
    this.last = now;
  }

  /** 지금 쓰면 좋은 목표 지연 */
  get target(): number {
    const want = INTERPOLATION_DELAY_MS + Math.max(0, this.meanInterval - this.expectedIntervalMs) + this.deviation * 3;
    return Math.min(MAX_INTERPOLATION_DELAY_MS, Math.max(INTERPOLATION_DELAY_MS, want));
  }

  /** 매 프레임 불러서 목표 쪽으로 천천히 옮긴 지연 (갑자기 바뀌면 캐릭터가 튀어 보임) */
  delay(dtSeconds: number): number {
    this.current += (this.target - this.current) * Math.min(1, dtSeconds * 0.8);
    return this.current;
  }
}
