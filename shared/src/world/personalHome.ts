/**
 * 개인 집 출입 (개인 집 시스템 3단계) — 서버와 클라이언트가 같은 값을 쓴다.
 *
 * 공간 id
 *  - 'home:<personal_homes.id>' : 그 개인 집의 실내 (공용 집 'house-sky' 등과 구분)
 *  - 집 id 는 서버가 DB 에서 확인한 값만 쓴다. 클라는 입장 요청에 집 id 를 넣지 않는다.
 *
 * 실내
 *  - 벽·문·창문·이동 범위는 공용 집과 같은 방(INTERIOR_ROOM)을 쓰고, 가구만 DB 배치에서 온다.
 *  - 가구 크기·충돌체는 DB 에 없다: 언제나 공용 가구 크기표(FURNITURE_SPECS)에서 꺼낸다.
 *  - DB 에서 온 배치도 그대로 믿지 않는다: buildHomeInterior 가 개수·종류·좌표·회전·id 중복·
 *    입장 자리가 막히지 않았는지를 다시 검사하고, 통과해야만 실내를 만든다.
 *  - 개인 집은 서로 다른 공간이라 같은 자리(HOME_ORIGIN)를 함께 써도 섞이지 않는다
 *    (다른 사람의 개인 집 안 위치는 서버가 아예 보내지 않는다 — VillageRoom 의 StateView).
 */
import { HOUSE_DOOR_RANGE, INTERIOR_DOOR_INSIDE_INSET, houseDoorPoint, isAtHouseDoor, makeInterior, type HouseInterior } from './interior';
import { HOME_GATE } from './layout';
import { HOME_MAX_FURNITURE, checkHomeFurniture, homeFurniturePiece, type HomeFurniture } from './homeFurniture';
import { HOME_TEMPLATE_ID_PATTERN } from './homeTemplates';
import { isStandableIndoors } from './furnitureUse';
import { BALCONY_DOOR_FRONT } from './balcony';
import type { Vec2 } from '../math';

export const HOME_SPACE_PREFIX = 'home:';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** 개인 집 실내를 놓는 자리 (월드 좌표). 마을(반지름 약 34)·공용 집(100,0)·(100,30) 과 멀리 */
export const HOME_ORIGIN: Vec2 = { x: 100, z: -40 };

/** 집 id → 공간 id */
export function homeSpaceId(homeId: string): string {
  return `${HOME_SPACE_PREFIX}${homeId}`;
}

/** 개인 집 공간인지 ('home:' + 올바른 uuid) */
export function isHomeSpace(space: string): boolean {
  return homeIdOfSpace(space) !== null;
}

/** 공간 id → 집 id (개인 집 공간이 아니면 null) */
export function homeIdOfSpace(space: string): string | null {
  if (typeof space !== 'string' || !space.startsWith(HOME_SPACE_PREFIX)) return null;
  const id = space.slice(HOME_SPACE_PREFIX.length);
  return UUID.test(id) ? id : null;
}

/** 마을의 개인 집 입구 앞인지 (정면 = 길 쪽에서만) */
export function isAtHomeGate(x: number, z: number, range = HOUSE_DOOR_RANGE): boolean {
  return isAtHouseDoor(HOME_GATE, x, z, range);
}

/** 개인 집 입구의 문 위치 (상호작용 거리 계산용) */
export function homeGatePoint(): Vec2 {
  return houseDoorPoint(HOME_GATE);
}

/** 실내를 만들 때 쓰는 개인 집 정보 (MyHome 의 일부) */
export interface HomeLayoutInput {
  homeId: string;
  template: string;
  revision: number;
  furniture: readonly HomeFurniture[];
  /** 업데이트 20-A: 발코니를 만들었는지 (없으면 false 로 본다) */
  balconyBuilt?: boolean;
}

export type HomeInteriorResult = { ok: true; interior: HouseInterior } | { ok: false; reason: string };

/**
 * 개인 집 배치 → 실내. 하나라도 규칙에 어긋나면 만들지 않는다 (집에 들어가지 못하게).
 * 서버(입장 검사)와 클라(그리기)가 같은 함수를 쓴다 → 같은 배치면 같은 충돌체.
 */
export function buildHomeInterior(home: HomeLayoutInput): HomeInteriorResult {
  if (!home || typeof home.homeId !== 'string' || !UUID.test(home.homeId)) return { ok: false, reason: '집 id 가 올바르지 않아요.' };
  if (typeof home.template !== 'string' || !HOME_TEMPLATE_ID_PATTERN.test(home.template)) return { ok: false, reason: '집 모양이 올바르지 않아요.' };
  if (!Number.isInteger(home.revision) || home.revision < 0) return { ok: false, reason: '집 버전이 올바르지 않아요.' };
  if (!Array.isArray(home.furniture) || home.furniture.length > HOME_MAX_FURNITURE) {
    return { ok: false, reason: `가구는 ${HOME_MAX_FURNITURE}개까지예요.` };
  }
  const ids = new Set<string>();
  for (const row of home.furniture) {
    if (!row || typeof row.id !== 'string' || !UUID.test(row.id)) return { ok: false, reason: '가구 id 가 올바르지 않아요.' };
    if (ids.has(row.id)) return { ok: false, reason: '같은 가구 id 가 두 번 있어요.' };
    ids.add(row.id);
    const checked = checkHomeFurniture(row);
    if (!checked.ok) return { ok: false, reason: checked.reason };
  }
  const id = homeSpaceId(home.homeId);
  const interior: HouseInterior = {
    ...makeInterior(id, HOME_GATE, HOME_ORIGIN, home.furniture.map(homeFurniturePiece), home.balconyBuilt === true),
    styleId: `home-${home.template}`,
    revision: home.revision,
  };
  // 들어온 자리와 현관문 앞이 가구로 막혀 있으면 들어갔다가 갇힐 수 있다 → 실내를 만들지 않는다
  const doorInside = { x: interior.door.x, z: interior.door.z - INTERIOR_DOOR_INSIDE_INSET };
  if (!isStandableIndoors(interior, interior.spawn.x, interior.spawn.z) || !isStandableIndoors(interior, doorInside.x, doorInside.z)) {
    return { ok: false, reason: '현관 앞이 가구로 막혀 있어요.' };
  }
  // 업데이트 20-A: 발코니가 열린 집은 유리문 앞도 가구로 막으면 안 된다 (발코니로 나가지 못하고, 밭을 돌볼 수 없다)
  if (home.balconyBuilt === true && !isStandableIndoors(interior, HOME_ORIGIN.x + BALCONY_DOOR_FRONT.x, HOME_ORIGIN.z + BALCONY_DOOR_FRONT.z)) {
    return { ok: false, reason: '유리문 앞이 가구로 막혀 있어요.' };
  }
  return { ok: true, interior };
}
