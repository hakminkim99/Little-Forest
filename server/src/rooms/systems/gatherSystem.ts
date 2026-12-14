/**
 * 채집 장소의 등장·사라짐·다시 나타남 (Stage 5-1) — 마을(VillageRoom) 하나에 하나.
 *
 * 규칙
 *  - 장소 목록·위치·종류는 공용 정의(GATHER_SPOTS)뿐이다. 클라가 보낸 좌표로 장소를 만들 수 없다.
 *  - 마을 전체가 같은 상태를 쓴다: 누가 따면 모두에게서 사라지고, 서버가 정한 시각에 모두에게 다시 나타난다.
 *  - 다시 나타나는 시각은 서버 시계 + 서버 난수로만 정한다 (종류별: 나무 베기 10~30분, 나머지 15~90초 — rollRespawnMsFor).
 *    클라이언트에는 보내지 않는다.
 *  - 상태는 서버 메모리에만 둔다. 방이 새로 열리면(서버 재시작 포함) 모든 장소가 다시 나와 있다.
 *  - 타이머를 장소마다 만들지 않는다: 서버 틱마다 step(now) 으로 시각이 지난 장소를 되돌린다.
 *
 * 사용 순서 (한 번의 채집)
 *  1. claim(spotId)   — 동기. 나와 있으면 바로 "사라짐"으로 바꾸고 true. 같은 장소에 동시에 와도 하나만 true.
 *  2. (보상 저장 등 비동기 작업)
 *  3. 성공: confirm(spotId) → 다시 나타날 시각을 정한다 / 실패: release(spotId) → 바로 다시 나와 있게 한다
 */
import type { MapSchema } from '@colyseus/schema';
import { getGatherSpot, rollRespawnMsFor, type GatherSpot, type Random } from '@little-forest/shared';

export interface GatherClock {
  now(): number;
  random: Random;
  /** 다시 나타나기까지 (기본 = 공용 rollRespawnMsFor: 장소 종류별 시간) */
  respawnMs?: (random: Random, spot: GatherSpot) => number;
}

export type GatherAvailability = 'available' | 'depleted' | 'unknown';

export class GatherSystem {
  /** spotId → 다시 나타날 서버 시각 (확정된 채집만) */
  private respawnAt = new Map<string, number>();
  /** 채집 처리 중 (claim 했지만 아직 confirm/release 전) */
  private claimed = new Set<string>();

  constructor(
    /** 방 상태의 gatherDepleted (모두에게 동기화된다) */
    private depleted: MapSchema<boolean>,
    private clock: GatherClock,
  ) {}

  availability(spotId: string): GatherAvailability {
    if (!getGatherSpot(spotId)) return 'unknown';
    return this.respawnAt.has(spotId) || this.claimed.has(spotId) ? 'depleted' : 'available';
  }

  /**
   * 나와 있는 장소를 이 요청이 가져간다 (동기라서 같은 장소의 동시 요청은 하나만 성공).
   * show=false 면 서버 안에서만 맡아 두고 모두의 화면에서는 아직 그대로 둔다 (베는 중인 나무가 미리 쓰러지지 않게).
   * 그때는 끝난 뒤 showDepleted 로 화면에서 사라지게 한다.
   */
  claim(spotId: string, show = true): boolean {
    if (this.availability(spotId) !== 'available') return false;
    this.claimed.add(spotId);
    if (show) this.depleted.set(spotId, true);
    return true;
  }

  /** claim(spotId, false) 로 맡아 둔 장소를 모두의 화면에서 사라지게 한다 */
  showDepleted(spotId: string): void {
    if (this.claimed.has(spotId)) this.depleted.set(spotId, true);
  }

  /** 채집 확정: 다시 나타날 시각을 서버가 정한다. 돌려주는 값은 걸리는 시간(ms, 서버 안에서만 쓴다) */
  confirm(spotId: string): number {
    if (!this.claimed.delete(spotId)) return 0;
    const spot = getGatherSpot(spotId)!;
    const ms = this.clock.respawnMs ? this.clock.respawnMs(this.clock.random, spot) : rollRespawnMsFor(spot.kind, this.clock.random);
    this.respawnAt.set(spotId, this.clock.now() + ms);
    return ms;
  }

  /** 채집 실패(저장 실패 등): 가져간 것을 되돌린다 */
  release(spotId: string): void {
    if (!this.claimed.delete(spotId)) return;
    this.depleted.delete(spotId);
  }

  /** 서버 틱마다: 시각이 지난 장소를 다시 나타나게 한다. 다시 나타난 장소 id 목록을 돌려준다 */
  step(now: number = this.clock.now()): string[] {
    if (this.respawnAt.size === 0) return [];
    const back: string[] = [];
    for (const [spotId, at] of this.respawnAt) {
      if (at > now) continue;
      this.respawnAt.delete(spotId);
      this.depleted.delete(spotId);
      back.push(spotId);
    }
    return back;
  }

  /** 방을 닫을 때: 메모리 상태를 모두 비운다 (타이머는 원래 없다) */
  dispose(): void {
    this.respawnAt.clear();
    this.claimed.clear();
    this.depleted.clear();
  }

  /** 테스트·로그용: 지금 사라져 있는 장소 수 */
  get depletedCount(): number {
    return this.respawnAt.size + this.claimed.size;
  }

  /** 테스트용: 그 장소가 다시 나타날 서버 시각 (없으면 undefined) */
  respawnTimeOf(spotId: string): number | undefined {
    return this.respawnAt.get(spotId);
  }
}
