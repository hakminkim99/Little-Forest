import type { MutableRefObject } from 'react';
import type { AvatarColor, Emote, EquipmentTier, OutfitState, Species } from '@little-forest/shared';

/** 3D 모델 종류: 플레이어가 고를 수 있는 동물 + 주민 전용(여우·다람쥐·너구리, 업데이트 6-3A 호랑이·코끼리·캥거루·원숭이) */
export type AnimalKind = Species | 'fox' | 'squirrel' | 'raccoon' | 'tiger' | 'elephant' | 'kangaroo' | 'monkey' | 'beaver';

/** 업데이트 8-3C: 장비 모습 (칼·갑옷 등급, 칼을 손에 들었는지 — 모험의 숲에서만 손에, 마을에서는 등에) */
export interface AvatarGear {
  weapon: EquipmentTier;
  armor: EquipmentTier;
  inHand: boolean;
  /** 업데이트 23-D: 다이아 칼 강화 수치 (없으면 0) */
  plus?: number;
}

/**
 * 모델에 넘기는 모습. 플레이어는 AvatarAppearance 그대로, 주민은 color 를 직접 넣는다.
 */
export interface ModelAppearance {
  species: AnimalKind;
  colorId: string;
  name: string;
  /** 주민처럼 정해진 색이 있으면 (없으면 species+colorId 로 찾음) */
  color?: AvatarColor;
  /** 업데이트 8-3C: 플레이어 장비 (없으면 맨손·갑옷 없음) */
  gear?: AvatarGear;
  /** 업데이트 22-A: 입은 옷 (플레이어만, 없으면 옷 없음) */
  outfit?: OutfitState;
}

/**
 * 캐릭터의 움직임 상태. 캐릭터를 움직이는 쪽(내 캐릭터 / 다른 플레이어 보간)이 매 프레임 갱신하고,
 * 모델은 이 값을 읽어 걷기·대기 애니메이션을 고른다. React 상태가 아니라 ref 라서 리렌더가 없다.
 */
export interface AvatarMotion {
  /** 실제 이동 속도 (유닛/초) */
  speed: number;
  /** 지금 하고 있는 감정 표현 (몸 동작이 있는 것만 애니메이션에 영향) */
  emote?: Emote | '';
  /**
   * 활동·행동 (8단계)
   * - 플레이어: 'fishing' | 'fishBite' | 'gather' | 'chop' | 'water' | 'plant' | 'harvest'
   * - 주민: 'hop' | 'stretch' | 'spin' | 'wave' | 'happy' | 'sniff' | 'nap'
   */
  action?: string;
  /**
   * 점프로 더해지는 높이 (업데이트 3단계). 지면 높이와 따로, 아바타 안쪽 묶음만 들어 올린다.
   * 0 또는 없음 = 땅 위.
   */
  jumpY?: number;
  /** 점프를 시작한 뒤 흐른 시간 (ms). 점프한 적 없으면 Infinity/없음 — 점프 자세·착지 눌림에 쓴다 */
  jumpElapsed?: number;
  /** 가구 사용 자세 (업데이트 4단계, '' = 없음). 걷기·대기·감정 동작보다 먼저 적용된다 */
  furniture?: 'sit' | 'lie' | '';
  /** 업데이트 8-3B: 마지막으로 휘두른 시각 (performance.now, 없으면 안 휘두름)과 동작 */
  swingAt?: number;
  swingMove?: 'attack' | 'whirl';
  /** 업데이트 8-3B: 기절 (HP 0) — 어질어질 주저앉는다 */
  dizzy?: boolean;
}

export type AvatarMotionRef = MutableRefObject<AvatarMotion>;

/**
 * 가구에 앉거나 누운 자세 (업데이트 4단계). 공용 가구 데이터(furnitureUse.ts)의 자리 하나에서 온다.
 * 캐릭터 묶음(위치·방향)은 자리의 기준점(x, z)·rotY 에 놓이고, 모델만 y 만큼 들어 올리고 offset 만큼 앞으로 민다.
 * 실제 이동 좌표(지면 높이 0)와는 따로다.
 */
export interface FurniturePose {
  use: 'sit' | 'lie';
  /** 모델을 들어 올리는 높이 */
  y: number;
  /** 모델을 바라보는 쪽 앞으로 미는 거리 */
  offset: number;
  /** 자리의 기준점과 방향 (월드) */
  x: number;
  z: number;
  rotY: number;
}

/**
 * 모든 캐릭터 모델이 따르는 약속. 기본 도형 모델이든 나중에 만들 GLB 모델이든
 * 이 props 만 받으면 Avatar 가 그대로 쓸 수 있다.
 * 좌표: 발바닥이 원점, 정면이 +z, 키는 약 2 유닛.
 */
export interface AvatarModelProps {
  appearance: ModelAppearance;
  motionRef: AvatarMotionRef;
}
