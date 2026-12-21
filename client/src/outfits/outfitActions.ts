import type { OutfitState } from '@little-forest/shared';
import { getVillageConnection } from '../net/villageConnection';
import { newRequestId } from '../shop/shopActions';
import { useOutfitStore } from './outfitStore';

const OFFLINE = '마을 서버에 연결되어 있지 않아요.';

/** 업데이트 22-A: 포근이에게서 옷 사기 (요청 id·옷 id 만 — 가격·잔액은 서버·DB) */
export function buyOutfit(outfitId: string): boolean {
  const store = useOutfitStore.getState();
  if (store.busy) return false;
  store.begin();
  if (!getVillageConnection()?.outfitBuy({ requestId: newRequestId(), outfitId })) {
    store.abort(OFFLINE);
    return false;
  }
  return true;
}

/** 업데이트 22-A: 옷 입기 (칸마다 옷 id, '' = 벗기 — 가진 옷인지는 서버·DB 가 확인) */
export function wearOutfit(outfit: OutfitState): boolean {
  const store = useOutfitStore.getState();
  if (store.busy) return false;
  store.begin();
  if (!getVillageConnection()?.outfitWear({ hat: outfit.hat, top: outfit.top, acc: outfit.acc, bottom: outfit.bottom })) {
    store.abort(OFFLINE);
    return false;
  }
  return true;
}

export function openOutfitPanel(): void {
  useOutfitStore.getState().openPanel();
}
