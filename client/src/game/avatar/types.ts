import type { MutableRefObject } from 'react';
import type { AvatarColor, Emote, Species } from '@little-forest/shared';

/** 3D 모델 종류: 플레이어가 고를 수 있는 동물 + 주민 전용(여우) */
export type AnimalKind = Species | 'fox';

/**
 * 모델에 넘기는 모습. 플레이어는 AvatarAppearance 그대로, 주민은 color 를 직접 넣는다.
 */
export interface ModelAppearance {
  species: AnimalKind;
  colorId: string;
  name: string;
  /** 주민처럼 정해진 색이 있으면 (없으면 species+colorId 로 찾음) */
  color?: AvatarColor;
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
   * - 플레이어: 'fishing' | 'fishBite' | 'gather' | 'water' | 'plant' | 'harvest'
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
}

export type AvatarMotionRef = MutableRefObject<AvatarMotion>;

/**
 * 모든 캐릭터 모델이 따르는 약속. 기본 도형 모델이든 나중에 만들 GLB 모델이든
 * 이 props 만 받으면 Avatar 가 그대로 쓸 수 있다.
 * 좌표: 발바닥이 원점, 정면이 +z, 키는 약 2 유닛.
 */
export interface AvatarModelProps {
  appearance: ModelAppearance;
  motionRef: AvatarMotionRef;
}
