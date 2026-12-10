import { JUMP_BLOCKING_ACTIONS, isJumpCooldownOver } from '@little-forest/shared';

/** 점프를 검사할 플레이어 상태 (PlayerState 의 일부) */
export interface JumpingBody {
  connected: boolean;
  action: string;
  jumpSeq: number;
  /** 가구에 앉거나 누워 있으면 점프할 수 없다 (업데이트 4단계) */
  furnitureAction?: string;
}

/**
 * ok       — 승인, jumpSeq 가 1 늘었다
 * unknown  — 방에 없는 플레이어
 * offline  — 연결이 끊겨 재접속을 기다리는 중
 * busy     — 낚시 등 점프할 수 없는 활동 중, 또는 가구에 앉거나 누워 있음
 * cooldown — 아직 착지하지 않음 (서버 시계 기준)
 */
export type JumpResult = 'ok' | 'unknown' | 'offline' | 'busy' | 'cooldown';

/**
 * 점프 요청을 서버에서 검사한다 (업데이트 3단계).
 * - 시간은 서버 시계(now)만 쓴다. 클라는 "뛰고 싶다"는 신호만 보내고 높이·시간은 보내지 않는다.
 * - 승인하면 jumpSeq 를 1 늘린다 → 상태 동기화로 모든 클라가 "새 점프"를 알아챈다.
 * - 점프는 보이는 높이만 바꾸므로 위치·충돌 처리는 건드리지 않는다.
 */
export class JumpSystem {
  private lastJumpAt = new Map<string, number>();

  tryJump(sessionId: string, player: JumpingBody | undefined | null, now: number): JumpResult {
    if (!player) return 'unknown';
    if (!player.connected) return 'offline';
    if (JUMP_BLOCKING_ACTIONS.includes(player.action) || player.furnitureAction) return 'busy';
    if (!isJumpCooldownOver(this.lastJumpAt.get(sessionId), now)) return 'cooldown';
    this.lastJumpAt.set(sessionId, now);
    player.jumpSeq = (player.jumpSeq + 1) >>> 0; // uint32 범위에서 돈다
    return 'ok';
  }

  /** 아직 공중에 있는지 (서버 시계 기준, 마지막 점프의 착지 전) — 집 입장 같은 공간 전환을 막을 때 */
  isAirborne(sessionId: string, now: number): boolean {
    const last = this.lastJumpAt.get(sessionId);
    return last !== undefined && !isJumpCooldownOver(last, now);
  }

  remove(sessionId: string): void {
    this.lastJumpAt.delete(sessionId);
  }
}
