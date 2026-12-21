/**
 * 업데이트 25-C: 포근이네 상점 — 마을 "작은 상점" 건물 현관문으로 들어가는 실내.
 *  - 공간 id 'shop'. 마을 집과 같은 실내 규칙(makeInterior: 네 벽·현관문·들어온 자리·이동 범위)으로 만든다
 *    → 서버는 집 드나들기(HouseSystem.enter/exit)를, 클라는 실내 그리기·이동 예측을 그대로 쓴다.
 *  - 지시서의 "문 앞 포탈" 대신 건물 문으로 드나든다 (사용자 선택).
 *  - 좌표는 마을 집 실내(100, 0)·(100, 30), 개인 집(100, -40), 깊은 광산(-100, 60)과 겹치지 않는 (100, 60).
 *  - 포근이(shop keeper)는 계산대 뒤에 있고, 손님은 계산대 앞에서 말을 건다.
 * 이 파일은 값만 둔다 (실내 자체는 interior.ts 의 SHOP_INTERIOR — 순환 import 를 피하려고).
 */
import type { Vec2 } from '../math';

export const SHOP_SPACE = 'shop';
export const SHOP_INTERIOR_NAME = '포근이네 상점';
/** 들어왔을 때 들어간 사람에게만 보이는 안내 */
export const SHOP_ENTER_MESSAGE = '🦝 포근이네 상점에 왔어요!';
/** 마을에서 포근이를 찾을 때의 안내 (안내판·서버 거절 메시지) */
export const SHOP_KEEPER_INSIDE = '포근이는 가게 안에 있어요. 🦝';
export const SHOP_ORIGIN: Vec2 = { x: 100, z: 60 };

/** 계산대 (방 로컬 좌표, 상자 반폭·반깊이). 방은 x -5~5, z -4(뒤 벽)~4(현관 벽) */
export const SHOP_COUNTER = { x: 0, z: -1.6, hw: 1.6, hd: 0.35, height: 0.9 } as const;
/** 포근이가 서는 자리 (방 로컬, 계산대 뒤) */
export const SHOP_KEEPER_LOCAL = { x: 0, z: -2.75 } as const;
/** 포근이가 계산대 뒤에서 움직이는 반지름 */
export const SHOP_KEEPER_WANDER = 0.6;

/** 마을의 안내판 자리 (포근이가 서 있던 입구 왼쪽 빈터, 월드 좌표) */
export const SHOP_SIGN: Vec2 = { x: 10, z: 8.25 };

export function isShopSpace(space: string): boolean {
  return space === SHOP_SPACE;
}

/** 방 로컬 → 월드 */
export function shopWorld(local: { x: number; z: number }): Vec2 {
  return { x: SHOP_ORIGIN.x + local.x, z: SHOP_ORIGIN.z + local.z };
}
