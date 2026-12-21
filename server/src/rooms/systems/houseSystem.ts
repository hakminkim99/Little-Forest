/**
 * 집 입장·퇴장 (서버 권위).
 * - 클라는 "이 집에 들어가고 싶다 / 나가고 싶다"만 보낸다. 위치·공간은 서버가 PlayerState 로 판단하고 바꾼다.
 * - 들어가기 전 마을 위치는 인증된 사용자 ID(userId) 기준으로 서버 메모리에 보관한다 (클라가 보낸 ID·좌표는 쓰지 않음).
 * - 실내 좌표는 DB 에 저장하지 않는다: 집 안에 있는 동안 저장할 위치는 villagePose() 가 마을 좌표로 돌려준다.
 * - 업데이트 3-A: 광산('mine')도 같은 방식으로 드나든다 (enterMine / exitMine). 광산 안 좌표도 저장하지 않는다.
 * - 업데이트 8-3A: 모험의 숲('adventure')도 같은 방식 (enterAdventure / exitAdventure). 숲 안 좌표도 저장하지 않는다.
 */
import {
  BUILDINGS,
  CHARACTER_CLEARANCE,
  HOME_GATE,
  HOUSE_DOOR_RANGE,
  HOUSE_DOOR_SERVER_SLACK,
  HOUSE_TRANSITION_COOLDOWN_MS,
  VILLAGE_SPACE,
  getHouseInterior,
  houseExitPose,
  interiorSpawnFor,
  isAtHouseDoor,
  isAtHomeGate,
  isAtInteriorDoor,
  isHomeSpace,
  isVillagePosition,
  isCircleBlocked,
  doorstep,
  findInteriorSpawn,
  isAtMineEntrance,
  isAtMineExit,
  isMineSpace,
  mineDoorstep,
  MINE,
  MINE_ENTRANCE,
  MINE_SPACE,
  MINE_DOOR_RANGE,
  ADVENTURE_DOOR_RANGE,
  ADVENTURE_GATE,
  ADVENTURE_SPACE,
  adventureDoorstep,
  adventureSpawnFor,
  isAdventureSpace,
  isAtAdventureExit,
  isAtAdventureGate,
  HIDE_PAVILION,
  HIDE_SPACE,
  hideDoorstep,
  hideSeekSpawnFor,
  isAtHideExit,
  isAtHideGate,
  HIDE_DOOR_RANGE,
  HIDE_GATE_RANGE,
  isHideSeekSpace,
  CAVE_EXIT_RANGE,
  CAVE_SPACE,
  adventurePortalReturnPose,
  caveSpawnFor,
  isAtAdventurePortal,
  isAtCaveExit,
  isCaveSpace,
  ADVENTURE_PORTAL_RANGE,
  MINE2_SPACE,
  MINE_PORTAL_RANGE,
  deepMineSpawnFor,
  isAtDeepMineExit,
  isAtMinePortal,
  isDeepMineSpace,
  minePortalReturnPose,
  type HouseInterior,
  type Pose,
  type Vec2,
} from '@little-forest/shared';

/** 입장·퇴장에 필요한 플레이어 상태 (PlayerState 의 일부) */
export interface HouseBody {
  userId: string;
  connected: boolean;
  space: string;
  action: string;
  x: number;
  z: number;
  rotY: number;
  moving: boolean;
  /** 가구에 앉거나 누워 있으면 드나들 수 없다 (업데이트 4단계) */
  furnitureAction?: string;
}

export type HouseResult = { ok: true; space: string } | { ok: false; reason: string };

const RANGE = HOUSE_DOOR_RANGE + HOUSE_DOOR_SERVER_SLACK;
const MINE_RANGE = MINE_DOOR_RANGE + HOUSE_DOOR_SERVER_SLACK;
const ADVENTURE_RANGE = ADVENTURE_DOOR_RANGE + HOUSE_DOOR_SERVER_SLACK;
/** 업데이트 23-C: 수정 동굴 포탈·출구 */
const PORTAL_RANGE = ADVENTURE_PORTAL_RANGE + HOUSE_DOOR_SERVER_SLACK;
const CAVE_RANGE = CAVE_EXIT_RANGE + HOUSE_DOOR_SERVER_SLACK;
/** 업데이트 24-B: 광산 1층 포탈·깊은 광산 출구 포탈 */
const MINE_PORTAL_SERVER_RANGE = MINE_PORTAL_RANGE + HOUSE_DOOR_SERVER_SLACK;
/** 숨바꼭질 정자 문(업데이트 20-C): 정자 중심에서 이 거리 안이면 들어갈 수 있다 (두리 가까이에서도 — nearDuri) */
const HIDE_GATE_SERVER_RANGE = HIDE_GATE_RANGE + HOUSE_DOOR_SERVER_SLACK;
const HIDE_EXIT_RANGE = HIDE_DOOR_RANGE + HOUSE_DOOR_SERVER_SLACK;
/** 광산 안에서 들어온 자리 둘레로 비켜 설 거리 (다른 사람과 겹치지 않게) */
const MINE_SPAWN_OFFSETS = [0, 1.1, -1.1, 2.2, -2.2] as const;

export class HouseSystem {
  /** userId → 들어간 집과 들어가기 전 마을 위치·방향 */
  private visits = new Map<string, { space: string; pose: Pose }>();
  /** userId → 마지막으로 공간을 바꾼 서버 시각 */
  private lastSwitchAt = new Map<string, number>();

  constructor(private cooldownMs = HOUSE_TRANSITION_COOLDOWN_MS) {}

  /**
   * 집에 들어가기. 성공하면 body 의 공간·위치·방향을 바꾸고 마을 위치를 보관한다.
   * airborne: 점프 중(서버 시계 기준 아직 착지 전)인지
   * occupied: 그 집 안에 이미 있는 사람들의 위치 (겹치지 않는 자리에 세운다)
   */
  enter(body: HouseBody | null | undefined, buildingId: string, now: number, airborne: boolean, occupied: readonly Vec2[] = []): HouseResult {
    if (!body) return { ok: false, reason: '플레이어를 찾을 수 없어요.' };
    if (!body.connected) return { ok: false, reason: '연결이 잠깐 끊겼어요. 다시 연결된 뒤에 해 주세요.' };
    if (body.space !== VILLAGE_SPACE) return { ok: false, reason: '이미 집 안에 있어요.' };
    const building = BUILDINGS.find((b) => b.id === buildingId);
    if (!building) return { ok: false, reason: '없는 집이에요.' };
    const interior = getHouseInterior(building.id);
    // 업데이트 25-C: 작은 상점(kind 'shop')도 문으로 들어간다 (실내 = 포근이네 상점)
    if ((building.kind !== 'house' && building.kind !== 'shop') || !interior) return { ok: false, reason: '이 건물에는 들어갈 수 없어요.' };
    if (this.coolingDown(body.userId, now)) return { ok: false, reason: '잠시 후에 다시 해 주세요.' };
    if (body.action) return { ok: false, reason: '하던 일을 먼저 마쳐 주세요.' };
    if (body.furnitureAction) return { ok: false, reason: '먼저 일어나 주세요.' };
    if (airborne) return { ok: false, reason: '땅에 내려온 뒤에 들어갈 수 있어요.' };
    // 서버가 가진 위치로 거리를 잰다 (클라가 보낸 좌표는 받지도 않는다)
    if (!isAtHouseDoor(building, body.x, body.z, RANGE)) return { ok: false, reason: '현관문에 조금 더 가까이 가 주세요.' };

    this.visits.set(body.userId, { space: interior.id, pose: { x: body.x, z: body.z, rotY: body.rotY } });
    this.lastSwitchAt.set(body.userId, now);
    const spawn = interiorSpawnFor(interior, occupied);
    body.space = interior.id;
    body.x = spawn.x;
    body.z = spawn.z;
    body.rotY = spawn.rotY;
    body.moving = false;
    return { ok: true, space: interior.id };
  }

  /**
   * 개인 집에 들어갈 수 있는지 (개인 집 시스템 3단계). DB 를 읽기 전과 읽은 뒤에 두 번 부른다
   * (DB 를 기다리는 동안 움직였거나 다른 일을 시작했을 수 있어서).
   */
  checkHomeEntry(body: HouseBody | null | undefined, now: number, airborne: boolean): { ok: true } | { ok: false; reason: string } {
    if (!body) return { ok: false, reason: '플레이어를 찾을 수 없어요.' };
    if (!body.connected) return { ok: false, reason: '연결이 잠깐 끊겼어요. 다시 연결된 뒤에 해 주세요.' };
    if (body.space !== VILLAGE_SPACE) return { ok: false, reason: '마을에서만 내 집에 들어갈 수 있어요.' };
    if (this.coolingDown(body.userId, now)) return { ok: false, reason: '잠시 후에 다시 해 주세요.' };
    if (body.action) return { ok: false, reason: '하던 일을 먼저 마쳐 주세요.' };
    if (body.furnitureAction) return { ok: false, reason: '먼저 일어나 주세요.' };
    if (airborne) return { ok: false, reason: '땅에 내려온 뒤에 들어갈 수 있어요.' };
    // 서버가 가진 위치로 잰다 (클라는 좌표도 집 id 도 보내지 않는다)
    if (!isAtHomeGate(body.x, body.z, RANGE)) return { ok: false, reason: '내 집 문에 조금 더 가까이 가 주세요.' };
    return { ok: true };
  }

  /**
   * 개인 집에 들어가기. interior = 서버가 DB 에서 인증된 사용자의 집을 읽어 검증까지 마친 실내.
   * 성공하면 마을 위치·방향을 보관하고 실내 첫 자리로 옮긴다.
   */
  enterHome(body: HouseBody | null | undefined, interior: HouseInterior, now: number, airborne: boolean): HouseResult {
    const check = this.checkHomeEntry(body, now, airborne);
    if (!check.ok || !body) return check.ok ? { ok: false, reason: '플레이어를 찾을 수 없어요.' } : check;
    if (!isHomeSpace(interior.id)) return { ok: false, reason: '내 집 정보를 확인하지 못했어요.' };
    this.visits.set(body.userId, { space: interior.id, pose: { x: body.x, z: body.z, rotY: body.rotY } });
    this.lastSwitchAt.set(body.userId, now);
    // 개인 집은 지금은 주인 혼자라 다른 사람 자리를 피할 필요가 없다 (초대 손님은 6단계)
    body.space = interior.id;
    body.x = interior.spawn.x;
    body.z = interior.spawn.z;
    body.rotY = interior.spawn.rotY;
    body.moving = false;
    return { ok: true, space: interior.id };
  }

  /**
   * 광산에 들어가기 (업데이트 3-A). 마을의 광산 입구 앞에서만. 마을 위치를 보관하고 동굴 안 들어온 자리로 옮긴다.
   * occupied: 광산 안에 이미 있는 사람들의 위치 (겹치지 않는 자리에 세운다)
   */
  enterMine(body: HouseBody | null | undefined, now: number, airborne: boolean, occupied: readonly Vec2[] = []): HouseResult {
    if (!body) return { ok: false, reason: '플레이어를 찾을 수 없어요.' };
    if (!body.connected) return { ok: false, reason: '연결이 잠깐 끊겼어요. 다시 연결된 뒤에 해 주세요.' };
    if (isMineSpace(body.space)) return { ok: false, reason: '이미 광산 안에 있어요.' };
    if (body.space !== VILLAGE_SPACE) return { ok: false, reason: '마을에서만 광산에 들어갈 수 있어요.' };
    if (this.coolingDown(body.userId, now)) return { ok: false, reason: '잠시 후에 다시 해 주세요.' };
    if (body.action) return { ok: false, reason: '하던 일을 먼저 마쳐 주세요.' };
    if (body.furnitureAction) return { ok: false, reason: '먼저 일어나 주세요.' };
    if (airborne) return { ok: false, reason: '땅에 내려온 뒤에 들어갈 수 있어요.' };
    // 서버가 가진 위치로 잰다 (클라는 아무것도 보내지 않는다)
    if (!isAtMineEntrance(body.x, body.z, MINE_RANGE)) return { ok: false, reason: '광산 입구에 조금 더 가까이 가 주세요.' };

    this.visits.set(body.userId, { space: MINE_SPACE, pose: { x: body.x, z: body.z, rotY: body.rotY } });
    this.lastSwitchAt.set(body.userId, now);
    const spawn = mineSpawnFor(occupied);
    body.space = MINE_SPACE;
    body.x = spawn.x;
    body.z = spawn.z;
    body.rotY = spawn.rotY;
    body.moving = false;
    return { ok: true, space: MINE_SPACE };
  }

  /** 광산에서 마을로 나가기 (업데이트 3-A). 동굴 안 출구 앞에서만. 보관한 마을 위치(안전하지 않으면 입구 앞)로 */
  exitMine(body: HouseBody | null | undefined, now: number): HouseResult {
    if (!body) return { ok: false, reason: '플레이어를 찾을 수 없어요.' };
    if (!body.connected) return { ok: false, reason: '연결이 잠깐 끊겼어요. 다시 연결된 뒤에 해 주세요.' };
    if (!isMineSpace(body.space)) return { ok: false, reason: '광산 안에 있지 않아요.' };
    if (this.coolingDown(body.userId, now)) return { ok: false, reason: '잠시 후에 다시 해 주세요.' };
    if (body.action) return { ok: false, reason: '하던 일을 먼저 마쳐 주세요.' };
    if (!isAtMineExit(body.x, body.z, MINE_RANGE)) return { ok: false, reason: '광산 출구 앞으로 가 주세요.' };

    const pose = this.villagePose(body)!;
    this.visits.delete(body.userId);
    this.lastSwitchAt.set(body.userId, now);
    body.space = VILLAGE_SPACE;
    body.x = pose.x;
    body.z = pose.z;
    body.rotY = pose.rotY;
    body.moving = false;
    return { ok: true, space: VILLAGE_SPACE };
  }

  /**
   * 모험의 숲에 들어가기 (업데이트 8-3A). 마을의 나무 아치 앞에서만. 마을 위치를 보관하고 숲 안 들어온 자리로 옮긴다.
   * occupied: 숲 안에 이미 있는 사람들의 위치 (겹치지 않는 자리에 세운다)
   */
  enterAdventure(body: HouseBody | null | undefined, now: number, airborne: boolean, occupied: readonly Vec2[] = []): HouseResult {
    if (!body) return { ok: false, reason: '플레이어를 찾을 수 없어요.' };
    if (!body.connected) return { ok: false, reason: '연결이 잠깐 끊겼어요. 다시 연결된 뒤에 해 주세요.' };
    if (isAdventureSpace(body.space)) return { ok: false, reason: '이미 모험의 숲 안에 있어요.' };
    if (body.space !== VILLAGE_SPACE) return { ok: false, reason: '마을에서만 모험의 숲에 들어갈 수 있어요.' };
    if (this.coolingDown(body.userId, now)) return { ok: false, reason: '잠시 후에 다시 해 주세요.' };
    if (body.action) return { ok: false, reason: '하던 일을 먼저 마쳐 주세요.' };
    if (body.furnitureAction) return { ok: false, reason: '먼저 일어나 주세요.' };
    if (airborne) return { ok: false, reason: '땅에 내려온 뒤에 들어갈 수 있어요.' };
    // 서버가 가진 위치로 잰다 (클라는 아무것도 보내지 않는다)
    if (!isAtAdventureGate(body.x, body.z, ADVENTURE_RANGE)) return { ok: false, reason: '모험의 숲 입구에 조금 더 가까이 가 주세요.' };

    this.visits.set(body.userId, { space: ADVENTURE_SPACE, pose: { x: body.x, z: body.z, rotY: body.rotY } });
    this.lastSwitchAt.set(body.userId, now);
    const spawn = adventureSpawnFor(occupied);
    body.space = ADVENTURE_SPACE;
    body.x = spawn.x;
    body.z = spawn.z;
    body.rotY = spawn.rotY;
    body.moving = false;
    return { ok: true, space: ADVENTURE_SPACE };
  }

  /** 모험의 숲에서 마을로 나가기 (업데이트 8-3A). 숲 안 출구 앞에서만. 보관한 마을 위치(안전하지 않으면 아치 앞)로 */
  exitAdventure(body: HouseBody | null | undefined, now: number): HouseResult {
    if (!body) return { ok: false, reason: '플레이어를 찾을 수 없어요.' };
    if (!body.connected) return { ok: false, reason: '연결이 잠깐 끊겼어요. 다시 연결된 뒤에 해 주세요.' };
    if (!isAdventureSpace(body.space)) return { ok: false, reason: '모험의 숲 안에 있지 않아요.' };
    if (this.coolingDown(body.userId, now)) return { ok: false, reason: '잠시 후에 다시 해 주세요.' };
    if (body.action) return { ok: false, reason: '하던 일을 먼저 마쳐 주세요.' };
    if (!isAtAdventureExit(body.x, body.z, ADVENTURE_RANGE)) return { ok: false, reason: '숲 출구 앞으로 가 주세요.' };

    const pose = this.villagePose(body)!;
    this.visits.delete(body.userId);
    this.lastSwitchAt.set(body.userId, now);
    body.space = VILLAGE_SPACE;
    body.x = pose.x;
    body.z = pose.z;
    body.rotY = pose.rotY;
    body.moving = false;
    return { ok: true, space: VILLAGE_SPACE };
  }

  /**
   * 업데이트 23-C: 모험의 숲 포탈로 수정 동굴에 들어가기. 숲 안 포탈 앞에서만.
   * 보관한 마을 위치(숲에 들어가기 전)는 그대로 두고 공간만 동굴로 바꿔 둔다 → 동굴에서 저장·기절해도 마을 위치로.
   */
  enterCave(body: HouseBody | null | undefined, now: number, airborne: boolean, occupied: readonly Vec2[] = []): HouseResult {
    if (!body) return { ok: false, reason: '플레이어를 찾을 수 없어요.' };
    if (!body.connected) return { ok: false, reason: '연결이 잠깐 끊겼어요. 다시 연결된 뒤에 해 주세요.' };
    if (isCaveSpace(body.space)) return { ok: false, reason: '이미 수정 동굴 안에 있어요.' };
    if (!isAdventureSpace(body.space)) return { ok: false, reason: '모험의 숲 깊은 곳 포탈에서만 들어갈 수 있어요.' };
    if (this.coolingDown(body.userId, now)) return { ok: false, reason: '잠시 후에 다시 해 주세요.' };
    if (body.action) return { ok: false, reason: '하던 일을 먼저 마쳐 주세요.' };
    if (body.furnitureAction) return { ok: false, reason: '먼저 일어나 주세요.' };
    if (airborne) return { ok: false, reason: '땅에 내려온 뒤에 들어갈 수 있어요.' };
    if (!isAtAdventurePortal(body.x, body.z, PORTAL_RANGE)) return { ok: false, reason: '포탈에 조금 더 가까이 가 주세요.' };

    const village = this.villagePose(body)!;
    this.visits.set(body.userId, { space: CAVE_SPACE, pose: village });
    this.lastSwitchAt.set(body.userId, now);
    const spawn = caveSpawnFor(occupied);
    body.space = CAVE_SPACE;
    body.x = spawn.x;
    body.z = spawn.z;
    body.rotY = spawn.rotY;
    body.moving = false;
    return { ok: true, space: CAVE_SPACE };
  }

  /** 업데이트 23-C: 수정 동굴에서 모험의 숲 포탈 앞으로 나가기. 동굴 출구 포탈 앞에서만 */
  exitCave(body: HouseBody | null | undefined, now: number): HouseResult {
    if (!body) return { ok: false, reason: '플레이어를 찾을 수 없어요.' };
    if (!body.connected) return { ok: false, reason: '연결이 잠깐 끊겼어요. 다시 연결된 뒤에 해 주세요.' };
    if (!isCaveSpace(body.space)) return { ok: false, reason: '수정 동굴 안에 있지 않아요.' };
    if (this.coolingDown(body.userId, now)) return { ok: false, reason: '잠시 후에 다시 해 주세요.' };
    if (body.action) return { ok: false, reason: '하던 일을 먼저 마쳐 주세요.' };
    if (!isAtCaveExit(body.x, body.z, CAVE_RANGE)) return { ok: false, reason: '동굴 출구 포탈 앞으로 가 주세요.' };

    const village = this.villagePose(body)!;
    this.visits.set(body.userId, { space: ADVENTURE_SPACE, pose: village });
    this.lastSwitchAt.set(body.userId, now);
    const pose = adventurePortalReturnPose();
    body.space = ADVENTURE_SPACE;
    body.x = pose.x;
    body.z = pose.z;
    body.rotY = pose.rotY;
    body.moving = false;
    return { ok: true, space: ADVENTURE_SPACE };
  }

  /**
   * 업데이트 24-B: 광산 1층 포탈로 깊은 광산에 들어가기. 1층 포탈 앞에서만.
   * 보관한 마을 위치(광산에 들어가기 전)는 그대로 두고 공간만 깊은 광산으로 바꿔 둔다 → 깊은 광산에서 저장해도 마을 위치로.
   */
  enterDeepMine(body: HouseBody | null | undefined, now: number, airborne: boolean, occupied: readonly Vec2[] = []): HouseResult {
    if (!body) return { ok: false, reason: '플레이어를 찾을 수 없어요.' };
    if (!body.connected) return { ok: false, reason: '연결이 잠깐 끊겼어요. 다시 연결된 뒤에 해 주세요.' };
    if (isDeepMineSpace(body.space)) return { ok: false, reason: '이미 깊은 광산 안에 있어요.' };
    if (!isMineSpace(body.space)) return { ok: false, reason: '광산 가장 안쪽 포탈에서만 들어갈 수 있어요.' };
    if (this.coolingDown(body.userId, now)) return { ok: false, reason: '잠시 후에 다시 해 주세요.' };
    if (body.action) return { ok: false, reason: '하던 일을 먼저 마쳐 주세요.' };
    if (body.furnitureAction) return { ok: false, reason: '먼저 일어나 주세요.' };
    if (airborne) return { ok: false, reason: '땅에 내려온 뒤에 들어갈 수 있어요.' };
    if (!isAtMinePortal(body.x, body.z, MINE_PORTAL_SERVER_RANGE)) return { ok: false, reason: '포탈에 조금 더 가까이 가 주세요.' };

    const village = this.villagePose(body)!;
    this.visits.set(body.userId, { space: MINE2_SPACE, pose: village });
    this.lastSwitchAt.set(body.userId, now);
    const spawn = deepMineSpawnFor(occupied);
    body.space = MINE2_SPACE;
    body.x = spawn.x;
    body.z = spawn.z;
    body.rotY = spawn.rotY;
    body.moving = false;
    return { ok: true, space: MINE2_SPACE };
  }

  /** 업데이트 24-B: 깊은 광산에서 광산 1층 포탈 앞으로 나가기. 깊은 광산 출구 포탈 앞에서만 */
  exitDeepMine(body: HouseBody | null | undefined, now: number): HouseResult {
    if (!body) return { ok: false, reason: '플레이어를 찾을 수 없어요.' };
    if (!body.connected) return { ok: false, reason: '연결이 잠깐 끊겼어요. 다시 연결된 뒤에 해 주세요.' };
    if (!isDeepMineSpace(body.space)) return { ok: false, reason: '깊은 광산 안에 있지 않아요.' };
    if (this.coolingDown(body.userId, now)) return { ok: false, reason: '잠시 후에 다시 해 주세요.' };
    if (body.action) return { ok: false, reason: '하던 일을 먼저 마쳐 주세요.' };
    if (!isAtDeepMineExit(body.x, body.z, MINE_PORTAL_SERVER_RANGE)) return { ok: false, reason: '출구 포탈 앞으로 가 주세요.' };

    const village = this.villagePose(body)!;
    this.visits.set(body.userId, { space: MINE_SPACE, pose: village });
    this.lastSwitchAt.set(body.userId, now);
    const pose = minePortalReturnPose();
    body.space = MINE_SPACE;
    body.x = pose.x;
    body.z = pose.z;
    body.rotY = pose.rotY;
    body.moving = false;
    return { ok: true, space: MINE_SPACE };
  }

  /**
   * 숨바꼭질 숲에 들어가기 (업데이트 20-C). 마을의 정자 문 앞 또는 두리 가까이에서만 (nearDuri: 서버가 잰 값).
   * 마을 위치를 보관하고 숲 대기 정자 안 빈자리로 옮긴다. occupied: 숲 안에 이미 있는 사람들의 위치
   */
  enterHideSeek(body: HouseBody | null | undefined, now: number, airborne: boolean, occupied: readonly Vec2[], nearDuri: boolean): HouseResult {
    if (!body) return { ok: false, reason: '플레이어를 찾을 수 없어요.' };
    if (!body.connected) return { ok: false, reason: '연결이 잠깐 끊겼어요. 다시 연결된 뒤에 해 주세요.' };
    if (isHideSeekSpace(body.space)) return { ok: false, reason: '이미 숨바꼭질 숲 안에 있어요.' };
    if (body.space !== VILLAGE_SPACE) return { ok: false, reason: '마을에서만 숨바꼭질 숲에 들어갈 수 있어요.' };
    if (this.coolingDown(body.userId, now)) return { ok: false, reason: '잠시 후에 다시 해 주세요.' };
    if (body.action) return { ok: false, reason: '하던 일을 먼저 마쳐 주세요.' };
    if (body.furnitureAction) return { ok: false, reason: '먼저 일어나 주세요.' };
    if (airborne) return { ok: false, reason: '땅에 내려온 뒤에 들어갈 수 있어요.' };
    if (!nearDuri && !isAtHideGate(body.x, body.z, HIDE_GATE_SERVER_RANGE)) return { ok: false, reason: '숨바꼭질 정자에 조금 더 가까이 가 주세요.' };

    this.visits.set(body.userId, { space: HIDE_SPACE, pose: { x: body.x, z: body.z, rotY: body.rotY } });
    this.lastSwitchAt.set(body.userId, now);
    const spawn = hideSeekSpawnFor(occupied);
    body.space = HIDE_SPACE;
    body.x = spawn.x;
    body.z = spawn.z;
    body.rotY = spawn.rotY;
    body.moving = false;
    return { ok: true, space: HIDE_SPACE };
  }

  /** 숨바꼭질 숲에서 마을로 나가기. 숲 안 출구 앞에서만 (판 중 규칙은 방이 먼저 본다). 보관한 마을 위치(안전하지 않으면 정자 앞)로 */
  exitHideSeek(body: HouseBody | null | undefined, now: number): HouseResult {
    if (!body) return { ok: false, reason: '플레이어를 찾을 수 없어요.' };
    if (!body.connected) return { ok: false, reason: '연결이 잠깐 끊겼어요. 다시 연결된 뒤에 해 주세요.' };
    if (!isHideSeekSpace(body.space)) return { ok: false, reason: '숨바꼭질 숲 안에 있지 않아요.' };
    if (this.coolingDown(body.userId, now)) return { ok: false, reason: '잠시 후에 다시 해 주세요.' };
    if (body.action) return { ok: false, reason: '하던 일을 먼저 마쳐 주세요.' };
    if (!isAtHideExit(body.x, body.z, HIDE_EXIT_RANGE)) return { ok: false, reason: '숲 출구 앞으로 가 주세요.' };
    return this.leaveHideSeek(body, now);
  }

  /** 숲에서 마을로 (출구 확인 없이): 나가기·접속 정리·방 사정으로 내보낼 때 공용 */
  leaveHideSeek(body: HouseBody, now: number): HouseResult {
    const pose = this.villagePose(body)!;
    this.visits.delete(body.userId);
    this.lastSwitchAt.set(body.userId, now);
    body.space = VILLAGE_SPACE;
    body.x = pose.x;
    body.z = pose.z;
    body.rotY = pose.rotY;
    body.moving = false;
    return { ok: true, space: VILLAGE_SPACE };
  }

  /**
   * 업데이트 8-3B: 모험의 숲에서 기절했다 깨어남 → 출구·쿨다운 확인 없이 마을의 정해진 자리(분수 옆)로 옮긴다.
   * 들어가기 전 마을 위치 보관은 지운다. 숲에 있지 않으면 아무것도 하지 않는다 (false).
   */
  reviveToVillage(body: HouseBody | null | undefined, pose: Pose, now: number): boolean {
    // 업데이트 23-C: 수정 동굴에서 쓰러져도 같은 분수 옆
    if (!body || !(isAdventureSpace(body.space) || isCaveSpace(body.space))) return false;
    this.visits.delete(body.userId);
    this.lastSwitchAt.set(body.userId, now);
    body.space = VILLAGE_SPACE;
    body.x = pose.x;
    body.z = pose.z;
    body.rotY = pose.rotY;
    body.moving = false;
    return true;
  }

  /** 집에서 나갈 수 있는지 (현관 앞, 연결 중, 활동·가구 사용 중 아님, 쿨다운). 위치는 바꾸지 않는다 */
  checkExit(body: HouseBody | null | undefined, now: number): { ok: true } | { ok: false; reason: string } {
    if (!body) return { ok: false, reason: '플레이어를 찾을 수 없어요.' };
    if (!body.connected) return { ok: false, reason: '연결이 잠깐 끊겼어요. 다시 연결된 뒤에 해 주세요.' };
    const interior = getHouseInterior(body.space);
    if (!interior) return { ok: false, reason: '집 안에 있지 않아요.' };
    if (this.coolingDown(body.userId, now)) return { ok: false, reason: '잠시 후에 다시 해 주세요.' };
    if (body.action) return { ok: false, reason: '하던 일을 먼저 마쳐 주세요.' };
    if (body.furnitureAction) return { ok: false, reason: '먼저 일어나 주세요.' };
    if (!isAtInteriorDoor(interior, body.x, body.z, RANGE)) return { ok: false, reason: '현관문 앞으로 가 주세요.' };
    return { ok: true };
  }

  /**
   * 집에서 나가기. 성공하면 보관해 둔 마을 위치(안전하지 않으면 문 앞)로 돌려놓는다.
   * occupied: 마을에 있는 다른 사람들의 위치 (개인 집 손님만 넘긴다 — 그 자리를 누가 차지했으면 입구 근처 빈자리로.
   * 공용 집·내 집은 넘기지 않으므로 이전과 똑같다)
   */
  exit(body: HouseBody | null | undefined, now: number, occupied?: readonly Vec2[]): HouseResult {
    const check = this.checkExit(body, now);
    if (!check.ok || !body) return check.ok ? { ok: false, reason: '플레이어를 찾을 수 없어요.' } : check;

    const saved = this.villagePose(body)!;
    const pose = occupied ? freeVillagePose(saved, occupied) : saved;
    this.visits.delete(body.userId);
    this.lastSwitchAt.set(body.userId, now);
    body.space = VILLAGE_SPACE;
    body.x = pose.x;
    body.z = pose.z;
    body.rotY = pose.rotY;
    body.moving = false;
    return { ok: true, space: VILLAGE_SPACE };
  }

  /**
   * 개인 집 손님 입장 검사 (4-7단계). 입구 거리는 보지 않는다 (초대를 받아 마을 어디서든 들어간다).
   * 마을에 있음·연결 중·점프·가구·활동 중 아님·드나들기 쿨다운.
   */
  checkGuestEntry(body: HouseBody | null | undefined, now: number, airborne: boolean): { ok: true } | { ok: false; reason: string } {
    if (!body) return { ok: false, reason: '플레이어를 찾을 수 없어요.' };
    if (!body.connected) return { ok: false, reason: '연결이 잠깐 끊겼어요. 다시 연결된 뒤에 해 주세요.' };
    if (body.space !== VILLAGE_SPACE) return { ok: false, reason: '마을에서만 놀러 갈 수 있어요.' };
    if (this.coolingDown(body.userId, now)) return { ok: false, reason: '잠시 후에 다시 해 주세요.' };
    if (body.action) return { ok: false, reason: '하던 일을 먼저 마쳐 주세요.' };
    if (body.furnitureAction) return { ok: false, reason: '먼저 일어나 주세요.' };
    if (airborne) return { ok: false, reason: '땅에 내려온 뒤에 들어갈 수 있어요.' };
    return { ok: true };
  }

  /** 손님이 들어설 빈자리 (집 안 사람과 겹치지 않는 입장 자리 후보). 없으면 null */
  guestSpawn(interior: HouseInterior, occupied: readonly Vec2[]): Pose | null {
    return findInteriorSpawn(interior, occupied);
  }

  /**
   * 손님으로 들어가기 (4-7단계). interior = 주인이 이미 등록해 둔 실내, spawn = guestSpawn 으로 찾은 빈자리.
   * 검사를 다시 하고, 마을 위치·방향을 보관한 뒤(나올 때·저장할 때 villagePose 가 쓴다) 실내로 옮긴다.
   */
  enterAsGuest(body: HouseBody | null | undefined, interior: HouseInterior, spawn: Pose, now: number, airborne: boolean): HouseResult {
    const check = this.checkGuestEntry(body, now, airborne);
    if (!check.ok || !body) return check.ok ? { ok: false, reason: '플레이어를 찾을 수 없어요.' } : check;
    if (!isHomeSpace(interior.id)) return { ok: false, reason: '그 집에 들어갈 수 없어요.' };
    this.visits.set(body.userId, { space: interior.id, pose: { x: body.x, z: body.z, rotY: body.rotY } });
    this.lastSwitchAt.set(body.userId, now);
    body.space = interior.id;
    body.x = spawn.x;
    body.z = spawn.z;
    body.rotY = spawn.rotY;
    body.moving = false;
    return { ok: true, space: interior.id };
  }

  /**
   * 개인 집에서 강제로 마을로 (4-7단계: 주인이 내보냄·주인이 집을 떠남). 현관 거리·쿨다운은 보지 않는다.
   * 가구 자리는 부르는 쪽(VillageRoom)이 먼저 비운다. 보관한 마을 위치로, 안전하지 않거나 누가 차지했으면 입구 근처 빈자리로.
   */
  forceReturn(body: HouseBody, now: number, occupied: readonly Vec2[]): Pose {
    const pose = freeVillagePose(this.villagePose(body) ?? houseExitPose(HOME_GATE, null), occupied);
    this.visits.delete(body.userId);
    this.lastSwitchAt.set(body.userId, now);
    body.space = VILLAGE_SPACE;
    body.x = pose.x;
    body.z = pose.z;
    body.rotY = pose.rotY;
    body.moving = false;
    return pose;
  }

  /**
   * 저장할 "마을" 위치.
   * 마을에 있으면 지금 위치, 집 안이면 들어가기 전 위치(안전하지 않으면 그 집 문 앞).
   * 모르는 공간이면 null (저장하지 않음 — 실내 좌표가 DB 에 들어가는 일을 막는다).
   */
  villagePose(body: Pick<HouseBody, 'userId' | 'space' | 'x' | 'z' | 'rotY'>): Pose | null {
    if (body.space === VILLAGE_SPACE) return { x: body.x, z: body.z, rotY: body.rotY };
    const visit = this.visits.get(body.userId);
    const saved = visit?.space === body.space ? visit.pose : null;
    // 개인 집: 실내가 이미 지워졌어도(예외 상황) 입구 기준으로 마을 위치를 돌려준다 → 실내 좌표가 저장되지 않는다
    if (isHomeSpace(body.space)) return houseExitPose(HOME_GATE, saved);
    // 광산: 들어가기 전 마을 위치, 안전하지 않으면 광산 입구 앞 (광산 안 좌표는 저장하지 않는다)
    if (isMineSpace(body.space)) return mineExitPose(saved);
    // 깊은 광산 (업데이트 24-B): 광산에 들어가기 전 마을 위치, 안전하지 않으면 광산 입구 앞 (깊은 광산 좌표는 저장하지 않는다)
    if (isDeepMineSpace(body.space)) return mineExitPose(saved);
    // 모험의 숲 (업데이트 8-3A): 들어가기 전 마을 위치, 안전하지 않으면 아치 앞 (숲 안 좌표는 저장하지 않는다)
    if (isAdventureSpace(body.space)) return adventureExitPose(saved);
    // 수정 동굴 (업데이트 23-C): 숲에 들어가기 전 마을 위치, 안전하지 않으면 아치 앞 (동굴 안 좌표는 저장하지 않는다)
    if (isCaveSpace(body.space)) return adventureExitPose(saved);
    // 숨바꼭질 숲 (업데이트 20-C): 들어가기 전 마을 위치, 안전하지 않으면 정자 앞 (숲 안 좌표는 저장하지 않는다)
    if (isHideSeekSpace(body.space)) return hideExitPose(saved);
    const interior = getHouseInterior(body.space);
    if (!interior) return null;
    return houseExitPose(interior.building, saved);
  }

  /** 완전히 마을을 떠남: 보관한 위치를 지운다 (다른 창으로 넘겨줄 때는 부르지 않는다 → 집 안 상태 유지) */
  forget(userId: string): void {
    this.visits.delete(userId);
    this.lastSwitchAt.delete(userId);
  }

  private coolingDown(userId: string, now: number): boolean {
    const last = this.lastSwitchAt.get(userId);
    return last !== undefined && now - last < this.cooldownMs;
  }
}

/** 광산 안 들어온 자리: 출구 안쪽에서 다른 사람과 겹치지 않는 곳 (끝내 없으면 첫 자리) */
export function mineSpawnFor(occupied: readonly Vec2[]): Pose {
  const base = MINE.spawn;
  for (const dx of MINE_SPAWN_OFFSETS) {
    const x = base.x + dx;
    if (occupied.every((o) => Math.hypot(o.x - x, o.z - base.z) >= CHARACTER_CLEARANCE)) return { x, z: base.z, rotY: base.rotY };
  }
  return { ...base };
}

/** 광산에서 나와 설 자리: 들어가기 전 마을 위치가 안전하면 그대로, 아니면 굴 앞에서 광장 쪽을 바라보게 */
export function mineExitPose(saved: Pose | null | undefined): Pose {
  if (saved && isVillagePosition(saved.x, saved.z) && !isCircleBlocked(saved.x, saved.z)) return { x: saved.x, z: saved.z, rotY: saved.rotY };
  const step = mineDoorstep();
  return { x: step.x, z: step.z, rotY: MINE_ENTRANCE.rotY };
}

/** 모험의 숲에서 나와 설 자리: 들어가기 전 마을 위치가 안전하면 그대로, 아니면 아치 앞에서 광장 쪽을 바라보게 */
export function adventureExitPose(saved: Pose | null | undefined): Pose {
  if (saved && isVillagePosition(saved.x, saved.z) && !isCircleBlocked(saved.x, saved.z)) return { x: saved.x, z: saved.z, rotY: saved.rotY };
  const step = adventureDoorstep();
  return { x: step.x, z: step.z, rotY: ADVENTURE_GATE.rotY };
}

/** 숨바꼭질 숲에서 나와 설 자리: 들어가기 전 마을 위치가 안전하면 그대로, 아니면 정자 앞에서 광장 쪽을 바라보게 */
export function hideExitPose(saved: Pose | null | undefined): Pose {
  if (saved && isVillagePosition(saved.x, saved.z) && !isCircleBlocked(saved.x, saved.z)) return { x: saved.x, z: saved.z, rotY: saved.rotY };
  const step = hideDoorstep();
  return { x: step.x, z: step.z, rotY: HIDE_PAVILION.rotY };
}

/** 입구 근처 빈자리를 찾을 때 둘러보는 거리 */
const FREE_RING = [1.1, 2.2] as const;

/**
 * 마을로 돌아갈 자리: 그 자리에 다른 사람이 서 있으면 개인 집 입구 앞 → 그 둘레에서 마을 안의 막히지 않은 빈자리.
 * 끝내 없으면 입구 앞 (겹쳐도 이동 충돌은 사람끼리 막지 않는다 — 다음 걸음에 비켜 설 수 있다).
 */
export function freeVillagePose(pose: Pose, occupied: readonly Vec2[]): Pose {
  const free = (x: number, z: number) => occupied.every((o) => Math.hypot(o.x - x, o.z - z) >= CHARACTER_CLEARANCE);
  if (free(pose.x, pose.z)) return pose;
  const step = doorstep(HOME_GATE);
  const candidates: Vec2[] = [step];
  for (const r of FREE_RING) {
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      candidates.push({ x: step.x + Math.cos(a) * r, z: step.z + Math.sin(a) * r });
    }
  }
  for (const c of candidates) {
    if (isVillagePosition(c.x, c.z) && !isCircleBlocked(c.x, c.z) && free(c.x, c.z)) return { x: c.x, z: c.z, rotY: HOME_GATE.rotY };
  }
  return { x: step.x, z: step.z, rotY: HOME_GATE.rotY };
}
