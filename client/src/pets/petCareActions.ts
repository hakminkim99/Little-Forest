import type { PetKind } from '@little-forest/shared';
import { getVillageConnection } from '../net/villageConnection';
import { newRequestId } from '../shop/shopActions';
import { useSocialStore } from '../social/socialStore';
import { usePetStore } from './petStore';

/** 서버가 이 시간 안에 답하지 않으면 다시 누를 수 있게 되돌린다 */
const CARE_TIMEOUT_MS = 6000;
let seq = 0;

function begin(): boolean {
  const store = usePetStore.getState();
  if (store.careBusy) return false;
  store.beginCare();
  const mine = ++seq;
  setTimeout(() => {
    // 그 사이 답이 왔거나 새 요청이 시작됐으면 건드리지 않는다
    if (seq === mine && usePetStore.getState().careBusy) {
      usePetStore.getState().endCare();
      useSocialStore.getState().toast('답이 없어요. 잠시 후 다시 해 주세요.', 'warn');
    }
  }, CARE_TIMEOUT_MS);
  return true;
}

function abort(text: string): false {
  usePetStore.getState().endCare();
  useSocialStore.getState().toast(text, 'warn');
  return false;
}

/**
 * 업데이트 19-A: 데리고 다니는 반려동물에게 간식 주기. 좋아함·친밀도·하루 한도·차감은 서버·DB 가 정한다 —
 * 여기서는 "이 간식을 줄래요" 만 보낸다. 결과는 PET_CARE_RESULT (+ MY_PETS · PLAYER_DATA) 로 온다.
 */
export function feedPet(itemId: string): boolean {
  if (!begin()) return false;
  if (!getVillageConnection()?.petFeed({ requestId: newRequestId(), itemId })) return abort('마을 서버와 연결되어 있을 때만 줄 수 있어요.');
  return true;
}

/** 업데이트 19-A: 이름 짓기 ('' = 지우기). 글자 규칙은 서버가 다시 검사한다 */
export function renamePet(kind: PetKind, name: string): boolean {
  if (!begin()) return false;
  if (!getVillageConnection()?.petRename({ kind, name })) return abort('마을 서버와 연결되어 있을 때만 바꿀 수 있어요.');
  return true;
}

/** 마지막 공놀이 요청 시각 (서버 쿨다운과 별개로 버튼 연타를 줄인다) */
let lastPlayAt = 0;

/** 업데이트 19-B: 공놀이. seed·친밀도·쿨다운은 서버가 정한다 — 연출은 서버가 보내는 PET_REACTION fetch 로 모두에게 같게 */
export function playPet(): boolean {
  const now = Date.now();
  if (now - lastPlayAt < 1000) return false;
  if (!getVillageConnection()?.petPlay({ requestId: newRequestId() })) {
    useSocialStore.getState().toast('마을 서버와 연결되어 있을 때만 놀 수 있어요.', 'warn');
    return false;
  }
  lastPlayAt = now;
  return true;
}

/** 업데이트 19-B: 보물 줍기. 보상·한도는 서버·DB 가 정한다. 결과는 PET_CARE_RESULT (+ MY_PETS · PLAYER_DATA) 로 온다 */
export function claimTreasure(spotId: string): boolean {
  if (!begin()) return false;
  if (!getVillageConnection()?.petTreasureClaim({ requestId: newRequestId(), spotId })) return abort('마을 서버와 연결되어 있을 때만 주울 수 있어요.');
  return true;
}
