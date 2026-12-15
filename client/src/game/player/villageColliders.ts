/**
 * 내 캐릭터 예측 이동에 쓰는 마을 충돌체 (업데이트 9 작업 2).
 * 서버(VillageRoom)와 같은 공용 함수(shared/world/dynamicColliders.ts)로 만든다 → 서버 보정이 거의 생기지 않는다.
 * - 주민 위치는 화면에 그리는 보간 위치가 아니라 **서버에서 받은 최신 위치**(activityStore 의 villagerTargets)를 넘긴다 (서버 계산과 가깝게)
 * - 장식물은 방 상태로 받은 목록(progressStore.decorations), 목록이 바뀔 때만 다시 만든다
 * (store 를 직접 읽지 않는 순수 함수라 단위 테스트할 수 있다)
 */
import { VillageColliders, solidDecorations, type MovementOptions } from '@little-forest/shared';

const colliders = new VillageColliders();
let lastDecorations: readonly unknown[] | null = null;

/**
 * 지금 마을 이동 규칙 (마을 충돌체 + 장식물 + 주민). 매 이동 단계마다 불러도 된다:
 * 장식물 목록이 그대로면 다시 만들지 않고, 주민은 자리만 고친다. 돌려주는 객체는 장식물·주민 수가 바뀔 때만 새로 생긴다.
 */
export function villageMovementOptions(
  villagers: Iterable<{ x: number; z: number }>,
  decorations: readonly { itemId: string; x: number; z: number }[],
): MovementOptions {
  if (decorations !== lastDecorations) {
    lastDecorations = decorations;
    colliders.setDecorations(solidDecorations(decorations));
  }
  colliders.setVillagers(villagers);
  return colliders.options();
}
