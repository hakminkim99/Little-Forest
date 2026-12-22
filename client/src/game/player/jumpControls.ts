import { useOutfitStore } from '../../outfits/outfitStore';
import { friendsPanelOpen, useFriendsStore } from '../../friends/friendsStore';
import { useFriendshipStore, villagerGiftOpen } from '../../friendship/friendshipStore';
import { decideSpaceAction, type SpaceKeyContext } from '@little-forest/shared';
import { useUiStore } from '../../store/uiStore';
import { useActivityStore } from '../../activity/activityStore';
import { useQuestStore } from '../../quest/questStore';
import { tryLocalJump } from './localJump';
import { useNetworkStore } from '../../net/networkStore';

/**
 * 점프 입력의 공통 입구 (업데이트 4단계).
 * PC 의 Space 와 모바일 점프 버튼이 같은 상태 판단과 같은 점프 요청(tryLocalJump)을 쓴다.
 * 점프 높이·시간·서버 검증·jumpSeq 동기화는 3단계 그대로.
 */

/** 지금 게임 상태 (대화·낚시·창 열림) — Space 우선순위 판단용 */
export function currentSpaceContext(): SpaceKeyContext {
  const ui = useUiStore.getState();
  const activity = useActivityStore.getState();
  return {
    typing: false,
    dialogueOpen: Boolean(activity.dialogue) || Boolean(useQuestStore.getState().panel),
    fishingTarget: Boolean(ui.interactTarget?.id.startsWith('fish:')),
    fishingActive: activity.fishing !== 'idle',
    uiBlocking: ui.menuOpen || ui.adminOpen || ui.bagOpen || ui.questJournalOpen || ui.minimapOpen || ui.shopOpen || ui.smithOpen || ui.cookOpen || friendsPanelOpen() || villagerGiftOpen() || useOutfitStore.getState().panelOpen,
  };
}

/**
 * 모바일 점프 버튼: 지금 점프가 허용되는 상황(PC 에서 Space 가 점프가 되는 상황)일 때만 점프를 요청한다.
 * 대화·낚시·메뉴 중이면 아무것도 하지 않는다 (낚시·대화는 상호작용 버튼으로).
 * 공중·착지 직후·낚시 중인지는 tryLocalJump 가 다시 확인한다. 뛰었으면 true.
 */
export function pressJumpButton(): boolean {
  if (decideSpaceAction(currentSpaceContext()) !== 'jump') return false;
  return tryLocalJump();
}

/** 점프 버튼을 켜 둘지 (React 화면용 — 상태가 바뀔 때만 다시 그린다) */
export function useJumpAllowed(): boolean {
  const talking = useActivityStore((s) => Boolean(s.dialogue));
  const questOpen = useQuestStore((s) => Boolean(s.panel));
  const dialogueOpen = talking || questOpen;
  const fishingActive = useActivityStore((s) => s.fishing !== 'idle');
  const fishingTarget = useUiStore((s) => Boolean(s.interactTarget?.id.startsWith('fish:')));
  const friendsOpen = useFriendsStore((s) => Boolean(s.giftOpen) || s.boardOpen);
  const outfitOpen = useOutfitStore((s) => s.panelOpen);
  const villagerGift = useFriendshipStore((s) => s.giftFor !== null);
  const uiBlocking = useUiStore((s) => s.menuOpen || s.adminOpen || s.bagOpen || s.questJournalOpen || s.minimapOpen || s.shopOpen || s.smithOpen || s.cookOpen) || friendsOpen || outfitOpen || villagerGift;
  // 가구에 앉거나 누워 있는 동안에는 점프 버튼을 끈다
  const seated = useNetworkStore((s) => Boolean(s.players.find((p) => p.isSelf)?.furnitureAction));
  if (seated) return false;
  return decideSpaceAction({ typing: false, dialogueOpen, fishingActive, fishingTarget, uiBlocking }) === 'jump';
}
