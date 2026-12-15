import { getVillageConnection } from '../net/villageConnection';
import { useCollectionStore } from './collectionStore';

/** 업데이트 10: 도감 보상 받기 (조건은 서버·DB 가 도감으로 다시 확인) */
export function claimCollectionReward(rewardId: string): boolean {
  const store = useCollectionStore.getState();
  if (store.busy) return false;
  store.begin();
  if (!getVillageConnection()?.collectionClaim(rewardId)) {
    store.abort('마을 서버에 연결되어 있지 않아요.');
    return false;
  }
  return true;
}

/** 업데이트 10: 이름표 칭호 고르기 (null = 떼기) */
export function setTitle(titleId: string | null): boolean {
  const store = useCollectionStore.getState();
  if (store.busy) return false;
  store.begin();
  if (!getVillageConnection()?.setTitle(titleId)) {
    store.abort('마을 서버에 연결되어 있지 않아요.');
    return false;
  }
  return true;
}
