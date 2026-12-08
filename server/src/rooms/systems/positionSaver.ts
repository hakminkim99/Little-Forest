/**
 * 마지막 위치를 DB 에 "가끔" 저장한다.
 * - 걷는 동안 매 순간 저장하지 않는다: POSITION_SAVE_INTERVAL_MS(60초)마다, 일정 거리 이상 움직인 사람만 한 번에 모아서
 * - 마을을 떠날 때는 바로 저장 (+ 마지막 접속 시간)
 * - 저장이 실패하면 값을 버리지 않고 다음 차례에 다시 시도하고, 그 사람에게 실패/복구를 알린다
 * - 각 값에는 서버 시각을 붙여 보내고, DB 는 더 최근 값만 받아들인다 (늦게 도착한 저장이 새 위치를 덮지 않음)
 */
import { POSITION_SAVE_MIN_DISTANCE } from '@little-forest/shared';
import type { PositionRow } from '../../db/playerRepo';

export interface PositionSource {
  userId: string;
  x: number;
  z: number;
  rotY: number;
}

export type SavePositions = (rows: PositionRow[]) => Promise<{ ok: boolean }>;

export class PositionSaver {
  /** 사용자별 마지막으로 DB 에 저장된 위치 */
  private saved = new Map<string, { x: number; z: number }>();
  /** 떠난 사람 중 아직 저장하지 못한 것 */
  private leaving = new Map<string, PositionRow>();
  /** 지금 저장이 실패 중인 사용자 (복구되면 알려 주려고) */
  private failing = new Set<string>();
  private inFlight: Promise<void> = Promise.resolve();

  constructor(
    private save: SavePositions,
    private notify: (userId: string, ok: boolean) => void,
    private now: () => number = Date.now,
  ) {}

  /** 입장 시 DB 에서 불러온 위치 = 이미 저장된 위치 */
  markSaved(userId: string, x: number, z: number): void {
    this.saved.set(userId, { x, z });
    this.leaving.delete(userId);
  }

  /** 떠남: 바로 저장 요청 (실패하면 다음 flush 때 다시) */
  leave(p: PositionSource): Promise<void> {
    this.leaving.set(p.userId, { userId: p.userId, x: p.x, z: p.z, rotY: p.rotY, at: this.now(), left: true });
    return this.flush([]);
  }

  /** 주기 저장: 움직인 사람 + 아직 못 한 퇴장 저장 */
  flush(active: readonly PositionSource[]): Promise<void> {
    // 저장이 겹치지 않게 한 줄로 세운다 (앞 저장이 끝난 뒤 다음 저장)
    this.inFlight = this.inFlight.then(() => this.flushNow(active));
    return this.inFlight;
  }

  /** 테스트·상태 확인용 */
  get pendingLeaves(): number {
    return this.leaving.size;
  }

  forget(userId: string): void {
    this.saved.delete(userId);
    this.failing.delete(userId);
  }

  private async flushNow(active: readonly PositionSource[]): Promise<void> {
    const at = this.now();
    const rows: PositionRow[] = [...this.leaving.values()];
    for (const p of active) {
      if (this.leaving.has(p.userId)) continue;
      const last = this.saved.get(p.userId);
      if (last && Math.hypot(p.x - last.x, p.z - last.z) < POSITION_SAVE_MIN_DISTANCE) continue;
      rows.push({ userId: p.userId, x: p.x, z: p.z, rotY: p.rotY, at });
    }
    if (rows.length === 0) return;
    let ok = false;
    try {
      ok = (await this.save(rows)).ok;
    } catch (e) {
      console.error('[position] 위치 저장 실패:', e instanceof Error ? e.message : e);
    }
    for (const r of rows) {
      if (ok) {
        this.saved.set(r.userId, { x: r.x, z: r.z });
        if (r.left && this.leaving.get(r.userId) === r) this.leaving.delete(r.userId);
        if (this.failing.delete(r.userId)) this.notify(r.userId, true);
      } else if (!this.failing.has(r.userId)) {
        this.failing.add(r.userId);
        this.notify(r.userId, false);
      }
    }
  }
}
