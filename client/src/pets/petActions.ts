import type { PetKind } from '@little-forest/shared';
import { getVillageConnection } from '../net/villageConnection';
import { usePetStore } from './petStore';

/** 서버가 이 시간 안에 답하지 않으면 다시 누를 수 있게 되돌린다 */
const SET_TIMEOUT_MS = 6000;
let timer: ReturnType<typeof setTimeout> | null = null;

/**
 * 업데이트 6-1A: 데리고 다닐 반려동물 고르기 (null = 모두 집에서 쉬기).
 * 가진 반려동물인지는 서버·DB 가 확인한다. 결과는 MY_PETS(성공) 또는 PET_RESULT(실패)로 온다.
 */
export function setActivePet(kind: PetKind | null): boolean {
  const store = usePetStore.getState();
  if (store.busy || store.activePet === kind) return false;
  store.beginSet();
  if (!getVillageConnection()?.setActivePet(kind)) {
    store.abortSet('마을 서버에 연결되어 있을 때만 바꿀 수 있어요.');
    return false;
  }
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    if (usePetStore.getState().busy) usePetStore.getState().abortSet('답이 없어요. 잠시 후 다시 해 주세요.');
  }, SET_TIMEOUT_MS);
  return true;
}
