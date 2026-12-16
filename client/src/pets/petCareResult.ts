import { PET_CARE_TEXT, TREASURE_TEXT, petLevelUpMessage, type PetCareResultEvent } from '@little-forest/shared';
import { playSfx } from '../sound/soundscape';
import { useSocialStore } from '../social/socialStore';
import { usePetStore } from './petStore';
import { usePetTreasureStore } from './petTreasureStore';

/**
 * 업데이트 19-A: 서버의 돌봄 결과 (간식 주기·이름 짓기·쓰다듬기로 단계가 오름).
 * 알림과 소리만 맡는다 — 친밀도·가방은 MY_PETS·PLAYER_DATA 로 따로 온다. (villageConnection 이 부른다)
 */
export function receivePetCareResult(event: PetCareResultEvent): void {
  // 쓰다듬기 알림은 요청에 대한 답이 아니다 (기다리는 간식·이름 요청을 풀지 않는다)
  if (event.action !== 'touch' && event.action !== 'play') usePetStore.getState().endCare();
  const toast = useSocialStore.getState().toast;
  // 보물: 주웠거나 사라졌거나 한도가 찼으면 자리를 지운다 (멀어서 못 주운 것은 그대로 둔다)
  if (event.action === 'treasure' && (event.ok || event.message === TREASURE_TEXT.gone || event.message === TREASURE_TEXT.full)) usePetTreasureStore.getState().clear();
  if (!event.ok) return toast(event.message || PET_CARE_TEXT.unavailable, 'warn');
  toast(event.message);
  if (event.action === 'feed' && !event.duplicate) playSfx('munch');
  if (event.action === 'treasure' && !event.duplicate) playSfx('treasure');
  if (event.levelUp) {
    playSfx('levelUp');
    // 간식으로 단계가 오르면 서버 글은 간식 한마디뿐이라 단계 알림을 한 줄 더 (쓰다듬기는 서버 글이 곧 단계 알림이다)
    if (event.action === 'feed' || event.action === 'treasure') {
      const { pets, activePet } = usePetStore.getState();
      const pet = pets.find((p) => p.kind === activePet);
      if (pet) toast(petLevelUpMessage(pet.kind, pet.nickname, event.levelUp));
    }
  }
}
