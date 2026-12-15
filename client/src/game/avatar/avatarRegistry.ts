import type { ComponentType } from 'react';
import type { AnimalKind, AvatarModelProps } from './types';
import { NAME_TAG_HEIGHT, PrimitiveAnimal } from './models/PrimitiveAnimal';

/**
 * 동물 종 → 3D 모델 컴포넌트.
 * GLB 모델이 준비되면 해당 종의 값만 GLB 모델 컴포넌트로 바꾸면 된다.
 * (GLB 파일은 client/public/models/ 에 실제로 넣은 것만 사용한다)
 */
export const AVATAR_MODELS: Record<AnimalKind, ComponentType<AvatarModelProps>> = {
  rabbit: PrimitiveAnimal,
  bear: PrimitiveAnimal,
  cat: PrimitiveAnimal,
  fox: PrimitiveAnimal,
  squirrel: PrimitiveAnimal,
  raccoon: PrimitiveAnimal,
  tiger: PrimitiveAnimal,
  elephant: PrimitiveAnimal,
  kangaroo: PrimitiveAnimal,
  monkey: PrimitiveAnimal,
  beaver: PrimitiveAnimal,
};

/** 머리 위 이름표 높이 */
export const AVATAR_TAG_HEIGHT: Record<AnimalKind, number> = NAME_TAG_HEIGHT;
