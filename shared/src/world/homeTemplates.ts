/**
 * 개인 집 기본 인테리어 템플릿 (개인 집 시스템 2단계).
 *
 * - 공용 집(HOUSE_FURNITURE: 하늘색·복숭아색 지붕 집)과 완전히 따로 둔다. 서로 참조하지 않는다.
 * - 개인 집을 "처음 만들 때 한 번만" 이 배치가 DB(home_furniture)에 복사된다. 그 뒤로는 DB 배치가 정답이라,
 *   여기 값을 고쳐도 이미 만들어진 집은 바뀌지 않는다.
 * - 배치를 고칠 때는 version 을 올린다. 집마다 만들 때 쓴 template·template_version 이 DB 에 남으므로
 *   나중에 "옛 버전으로 만든 집에만 새 가구를 선물" 같은 이전 작업을 따로 할 수 있다 (자동으로는 하지 않음).
 * - 좌표는 공용 집과 같은 방 로컬 좌표 (x -5~5, z -4(뒤 벽)~4(현관 벽)), 회전은 라디안·90° 단위.
 *
 * 지켜야 할 자리 (homeTemplates.test.ts 로 확인 — 공용 집 배치 규칙과 같음)
 *  - 현관문 ~ 들어온 자리(z≈2.1, x -2.2~2.2)는 비워 둔다
 *  - 부딪히는 가구끼리 겹치지 않고, 걸어 다닐 수 있는 곳이 한 덩어리
 *  - 키 큰 가구(옷장·책장·주방 선반·침대)는 창문·액자를 가리지 않는다
 *    (뒤 벽 창문 x=±2.6·액자 x=0, 옆 벽 창문 z≈-0.6·액자 z=2, 앞 벽 창문 x=±3)
 */
import type { HomeFurnitureDraft } from './homeFurniture';

const QUARTER = Math.PI / 2;

export interface HomeTemplate {
  id: string;
  /** 배치를 바꾸면 1 올린다 */
  version: number;
  name: string;
  furniture: readonly HomeFurnitureDraft[];
}

/**
 * 아늑한 기본 집: 왼쪽 뒤 침실, 왼쪽 앞 거실(벽에 붙은 소파), 오른쪽 가운데 식탁, 오른쪽 뒤 작업 공간,
 * 오른쪽 앞 주방 선반. 가운데는 넓게 비워 둔다 (나중에 직접 꾸밀 자리).
 */
const COZY_BASIC: HomeTemplate = {
  id: 'cozy-basic',
  version: 1,
  name: '아늑한 기본 집',
  furniture: [
    // 침실 (왼쪽 뒤): 머리판이 뒤 벽, 왼쪽 창문(x -3.15~-2.05)은 비켜서
    { kind: 'bed', x: -4.2, z: -3.0, rotY: 0 },
    { kind: 'nightstand', x: -3.25, z: -3.76, rotY: 0 },
    { kind: 'rug', x: -2.85, z: -2.55, rotY: 0 },
    // 옷장: 뒤 벽, 왼쪽 창문과 가운데 액자 사이
    { kind: 'wardrobe', x: -1.2, z: -3.7, rotY: 0 },
    // 책장: 뒤 벽, 가운데 액자와 오른쪽 창문 사이
    { kind: 'bookshelf', x: 1.22, z: -3.8, rotY: 0 },
    // 작업 공간 (오른쪽 벽): 책상은 방 안쪽(-x)을 보고, 의자는 책상을 본다
    { kind: 'desk', x: 4.725, z: -2.6, rotY: -QUARTER },
    { kind: 'chair', x: 3.95, z: -2.6, rotY: QUARTER },
    { kind: 'plant', x: 4.6, z: -3.62, rotY: 0 },
    // 거실 (왼쪽 앞): 소파는 왼쪽 벽에 붙어 오른쪽(+x)을 본다
    { kind: 'rug', x: -3.75, z: 1.4, rotY: QUARTER },
    { kind: 'sofa', x: -4.55, z: 1.4, rotY: QUARTER },
    { kind: 'coffeeTable', x: -3.4, z: 1.4, rotY: QUARTER },
    { kind: 'floorLamp', x: -4.6, z: 2.88, rotY: 0 },
    { kind: 'plant', x: -4.45, z: 3.5, rotY: 0 },
    // 식탁 (오른쪽 가운데) + 마주 보는 의자 둘
    { kind: 'diningTable', x: 3.0, z: 0.9, rotY: 0 },
    { kind: 'chair', x: 3.0, z: 0.05, rotY: 0 },
    { kind: 'chair', x: 3.0, z: 1.75, rotY: Math.PI },
    // 주방 선반 (오른쪽 벽 앞쪽, 옆 벽 액자 z 1.72~2.28 은 비켜서)
    { kind: 'kitchenShelf', x: 4.75, z: 3.15, rotY: -QUARTER },
  ],
};

export const HOME_TEMPLATES: Readonly<Record<string, HomeTemplate>> = {
  [COZY_BASIC.id]: COZY_BASIC,
};

/** 새 개인 집에 쓰는 템플릿 */
export const DEFAULT_HOME_TEMPLATE_ID = COZY_BASIC.id;

export function getHomeTemplate(id: string): HomeTemplate | null {
  return Object.prototype.hasOwnProperty.call(HOME_TEMPLATES, id) ? HOME_TEMPLATES[id] : null;
}

/** 템플릿 id 형식 (DB check 와 같음) */
export const HOME_TEMPLATE_ID_PATTERN = /^[a-z0-9-]{1,32}$/;
