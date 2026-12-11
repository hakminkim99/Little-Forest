/**
 * 가구 사용: 침대에 눕기 · 소파와 의자에 앉기 · 마을 광장 벤치에 앉기 · 일어나기 (업데이트 4단계, 서버 권위).
 * - 클라는 "이 가구의 몇 번 자리"만 보낸다. 위치·방향·높이는 공용 가구 데이터(furnitureUse.ts)로 서버가 정한다.
 * - 자리 예약은 이 시스템만 한다: 자리 하나 = 플레이어 한 명. 먼저 승인된 사람이 쓰고, 나머지는 거절된다
 *   (Colyseus 는 방의 메시지를 하나씩 처리하므로 "동시에" 온 요청도 차례로 검사된다).
 * - 일어나거나, 완전히 나가거나(release), 다른 창이 캐릭터를 넘겨받으면 자리를 비운다.
 *   잠깐 끊긴 동안(재접속 대기)에는 캐릭터가 그대로 남아 있으므로 자리도 그대로 둔다 → 다시 붙어도 겹치지 않는다.
 */
import {
  FURNITURE_TOGGLE_COOLDOWN_MS,
  FURNITURE_USE,
  FURNITURE_USE_RANGE,
  FURNITURE_USE_SERVER_SLACK,
  VILLAGE_SPACE,
  distanceToBench,
  distanceToFurniture,
  findFurnitureSpot,
  getHouseInterior,
  getOutdoorBench,
  type FurnitureSpot,
  type Pose,
} from '@little-forest/shared';

/** 가구 사용에 필요한 플레이어 상태 (PlayerState 의 일부) */
export interface SeatBody {
  connected: boolean;
  space: string;
  action: string;
  x: number;
  z: number;
  rotY: number;
  moving: boolean;
  furnitureAction: string;
  furnitureId: string;
  furnitureSpot: number;
}

export type FurnitureResult = { ok: true; spot: FurnitureSpot } | { ok: false; reason: string };

const RANGE = FURNITURE_USE_RANGE + FURNITURE_USE_SERVER_SLACK;

const spotKey = (houseId: string, furnitureId: string, index: number) => `${houseId}|${furnitureId}|${index}`;

/** 앉거나 누워 있는지 */
export function isSeated(body: Pick<SeatBody, 'furnitureAction'> | null | undefined): boolean {
  return Boolean(body?.furnitureAction);
}

export class FurnitureSystem {
  /** 자리 → 쓰고 있는 sessionId */
  private owners = new Map<string, string>();
  /** sessionId → 쓰고 있는 자리 */
  private seats = new Map<string, string>();
  /** sessionId → 마지막으로 앉거나 일어난 서버 시각 */
  private lastToggleAt = new Map<string, number>();

  constructor(private cooldownMs = FURNITURE_TOGGLE_COOLDOWN_MS) {}

  /**
   * 앉기·눕기. 성공하면 자리를 예약하고 body 를 그 자리의 기준점·방향으로 옮긴다.
   * airborne: 점프 중(서버 시계 기준 착지 전)인지
   */
  use(sessionId: string, body: SeatBody | null | undefined, furnitureId: string, index: number, now: number, airborne: boolean): FurnitureResult {
    if (!body) return { ok: false, reason: '플레이어를 찾을 수 없어요.' };
    if (!body.connected) return { ok: false, reason: '연결이 잠깐 끊겼어요. 다시 연결된 뒤에 해 주세요.' };
    const outdoors = body.space === VILLAGE_SPACE;
    const interior = outdoors ? undefined : getHouseInterior(body.space);
    if (!outdoors && !interior) return { ok: false, reason: '여기에서는 앉거나 누울 수 없어요.' };
    if (isSeated(body)) return { ok: false, reason: '이미 앉아 있어요. 먼저 일어나 주세요.' };
    if (this.coolingDown(sessionId, now)) return { ok: false, reason: '잠시 후에 다시 해 주세요.' };
    if (body.action) return { ok: false, reason: '하던 일을 먼저 마쳐 주세요.' };
    if (airborne) return { ok: false, reason: '땅에 내려온 뒤에 할 수 있어요.' };

    // 서버가 가진 위치로 거리를 잰다
    let dist: number;
    if (interior) {
      // 지금 있는 집의 가구만 (다른 집 가구 id 는 여기서 찾아지지 않는다)
      const piece = interior.furniture.find((f) => f.id === furnitureId);
      if (!piece) return { ok: false, reason: '이 집에 없는 가구예요.' };
      if (!FURNITURE_USE[piece.kind]) return { ok: false, reason: '여기에는 앉거나 누울 수 없어요.' };
      dist = distanceToFurniture(interior, piece, body.x, body.z);
    } else {
      // 마을: 앉을 수 있는 야외 벤치만 (광장 벤치)
      const bench = getOutdoorBench(furnitureId);
      if (!bench) return { ok: false, reason: '여기에는 앉을 수 없어요.' };
      dist = distanceToBench(bench, body.x, body.z);
    }
    const spot = findFurnitureSpot(body.space, furnitureId, index);
    if (!spot) return { ok: false, reason: '없는 자리예요.' };
    if (dist > RANGE) return { ok: false, reason: '조금 더 가까이 가 주세요.' };
    const key = spotKey(body.space, furnitureId, index);
    const owner = this.owners.get(key);
    if (owner !== undefined && owner !== sessionId) return { ok: false, reason: '이미 사용 중이에요.' };

    this.owners.set(key, sessionId);
    this.seats.set(sessionId, key);
    this.lastToggleAt.set(sessionId, now);
    body.x = spot.x;
    body.z = spot.z;
    body.rotY = spot.rotY;
    body.moving = false;
    body.furnitureAction = spot.use;
    body.furnitureId = spot.furnitureId;
    body.furnitureSpot = spot.index;
    return { ok: true, spot };
  }

  /** 일어나기: 자리를 비우고, 서버가 정해 둔 "가구 바깥의 설 자리"로 옮긴다 */
  leave(sessionId: string, body: SeatBody | null | undefined, now: number): { ok: true; pose: Pose } | { ok: false; reason: string } {
    if (!body) return { ok: false, reason: '플레이어를 찾을 수 없어요.' };
    if (!isSeated(body)) return { ok: false, reason: '앉아 있지 않아요.' };
    if (!body.connected) return { ok: false, reason: '연결이 잠깐 끊겼어요. 다시 연결된 뒤에 해 주세요.' };
    if (this.coolingDown(sessionId, now)) return { ok: false, reason: '잠시 후에 다시 해 주세요.' };
    const pose = this.standPose(body);
    this.free(sessionId);
    this.lastToggleAt.set(sessionId, now);
    body.x = pose.x;
    body.z = pose.z;
    body.rotY = pose.rotY;
    body.moving = false;
    clearSeat(body);
    return { ok: true, pose };
  }

  /** 앉아 있는 캐릭터가 일어나면 설 자리 (앉아 있지 않으면 지금 자리) */
  standPose(body: Pick<SeatBody, 'space' | 'furnitureAction' | 'furnitureId' | 'furnitureSpot' | 'x' | 'z' | 'rotY'>): Pose {
    const spot = isSeated(body) ? findFurnitureSpot(body.space, body.furnitureId, body.furnitureSpot) : null;
    return spot ? spot.stand : { x: body.x, z: body.z, rotY: body.rotY };
  }

  /**
   * 완전히 나감 / 다른 창이 넘겨받음: 자리만 비운다 (body 가 있으면 가구 상태도 지움).
   * 위치는 바꾸지 않는다 — 캐릭터가 곧 사라지거나, 넘겨받는 쪽이 standPose 로 새 위치를 정한다.
   */
  release(sessionId: string, body?: SeatBody | null): void {
    this.free(sessionId);
    this.lastToggleAt.delete(sessionId);
    if (body) clearSeat(body);
  }

  /** 이 자리를 쓰는 sessionId (비어 있으면 undefined) */
  ownerOf(houseId: string, furnitureId: string, index: number): string | undefined {
    return this.owners.get(spotKey(houseId, furnitureId, index));
  }

  /** 이 집의 이 가구에 예약된 자리가 하나라도 있는지 (꾸미기: 쓰는 중인 가구는 옮기거나 넣지 못한다 — 4-3단계) */
  isFurnitureInUse(houseId: string, furnitureId: string): boolean {
    const prefix = `${houseId}|${furnitureId}|`;
    for (const key of this.owners.keys()) if (key.startsWith(prefix)) return true;
    return false;
  }

  /** 예약된 자리 수 (테스트·로그용) */
  get reservedCount(): number {
    return this.owners.size;
  }

  private free(sessionId: string): void {
    const key = this.seats.get(sessionId);
    if (key !== undefined && this.owners.get(key) === sessionId) this.owners.delete(key);
    this.seats.delete(sessionId);
  }

  private coolingDown(sessionId: string, now: number): boolean {
    const last = this.lastToggleAt.get(sessionId);
    return last !== undefined && now - last < this.cooldownMs;
  }
}

function clearSeat(body: SeatBody): void {
  body.furnitureAction = '';
  body.furnitureId = '';
  body.furnitureSpot = 0;
}
