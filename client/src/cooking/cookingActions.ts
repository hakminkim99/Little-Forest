import { isNearKitchen } from '@little-forest/shared';
import { getVillageConnection } from '../net/villageConnection';
import { newRequestId } from '../shop/shopActions';
import { useSocialStore } from '../social/socialStore';
import { useUiStore } from '../store/uiStore';
import { localPose } from '../game/interaction/interactables';
import { useCookingStore } from './cookingStore';

/** 업데이트 10: 솥 앞에서 E → 요리 창 열기 (요리할 수 있는지는 요리할 때 서버가 다시 확인) */
export function openKitchen(): boolean {
  if (useUiStore.getState().cookOpen) return false;
  useCookingStore.getState().reset();
  useUiStore.getState().setCookOpen(true);
  return true;
}

export function closeKitchen(): void {
  useUiStore.getState().setCookOpen(false);
  useCookingStore.getState().reset();
}

/** 요리 보내기. 앞 요청이 끝나기 전에는 보내지 않는다 (버튼도 잠김). 결과는 서버 답으로 */
export function cookRecipe(recipeId: string): boolean {
  const store = useCookingStore.getState();
  if (store.pending) return false;
  if (!isNearKitchen(localPose.x, localPose.z)) {
    store.abort('모닥불 솥에 조금 더 가까이 가 주세요.');
    return false;
  }
  const pending = { requestId: newRequestId(), recipeId };
  store.begin(pending);
  if (!getVillageConnection()?.cook(pending)) {
    store.abort('마을 서버에 연결되어 있지 않아요. 다시 연결되면 시도해 주세요.');
    return false;
  }
  return true;
}

/** 요리 결과 알림 (창이 닫혀 있어도 보이게) */
export function toastCookResult(ok: boolean, text: string): void {
  if (!useUiStore.getState().cookOpen) useSocialStore.getState().toast(text, ok ? 'info' : 'warn');
}
