import { GIFT_PROMPT_RANGE, isBoardColor, type BoardColor } from '@little-forest/shared';
import { getVillageConnection } from '../net/villageConnection';
import { newRequestId } from '../shop/shopActions';
import { useSocialStore } from '../social/socialStore';
import { useUiStore } from '../store/uiStore';
import { nearbyFriends } from '../game/interaction/interactables';
import { useFriendsStore } from './friendsStore';

const OFFLINE = '마을 서버에 연결되어 있지 않아요. 다시 연결되면 시도해 주세요.';

/** 업데이트 18: 선물 창 열기 (target = 미리 고른 친구). 다른 창은 닫는다 */
export function openGiftPanel(target: string | null = null): void {
  const ui = useUiStore.getState();
  ui.setMenuOpen(false);
  ui.setBagOpen(false);
  useFriendsStore.getState().openGift(target);
}

export function closeGiftPanel(): void {
  useFriendsStore.getState().closeGift();
}

/** 지금 선물할 수 있는 친구들 (화면용) */
export function giftTargets() {
  return nearbyFriends(GIFT_PROMPT_RANGE);
}

/** 선물 보내기. 앞 요청이 끝나기 전에는 보내지 않는다 (버튼도 잠김). 결과는 서버 답으로 */
export function sendGift(targetSessionId: string, itemId: string, quantity: number, note: string): boolean {
  const store = useFriendsStore.getState();
  if (store.giftPending) return false;
  const pending = { requestId: newRequestId(), targetSessionId, itemId, quantity, note: note.trim() };
  store.beginGift(pending);
  const sent = getVillageConnection()?.sendGift({
    requestId: pending.requestId,
    targetSessionId,
    itemId,
    quantity,
    ...(pending.note ? { note: pending.note } : {}),
  });
  if (!sent) {
    store.abortGift(OFFLINE);
    return false;
  }
  return true;
}

/** 마을 게시판 열기 (최신 목록도 다시 받는다) */
export function openBoard(): boolean {
  const ui = useUiStore.getState();
  ui.setMenuOpen(false);
  useFriendsStore.getState().setBoardOpen(true);
  getVillageConnection()?.boardOpen();
  return true;
}

export function closeBoard(): void {
  useFriendsStore.getState().setBoardOpen(false);
}

export function postToBoard(text: string, color: BoardColor): boolean {
  const store = useFriendsStore.getState();
  if (store.boardBusy || !isBoardColor(color)) return false;
  const requestId = newRequestId();
  store.beginBoard(requestId);
  if (!getVillageConnection()?.boardPost({ requestId, text, color })) {
    store.abortBoard(OFFLINE);
    return false;
  }
  return true;
}

export function deleteBoardPost(postId: string): boolean {
  const store = useFriendsStore.getState();
  if (store.boardBusy) return false;
  store.beginBoard(null);
  if (!getVillageConnection()?.boardDelete(postId)) {
    store.abortBoard(OFFLINE);
    return false;
  }
  return true;
}

export function heartBoardPost(postId: string): boolean {
  const store = useFriendsStore.getState();
  if (store.boardBusy) return false;
  store.beginBoard(null);
  if (!getVillageConnection()?.boardHeart(postId)) {
    store.abortBoard(OFFLINE);
    return false;
  }
  return true;
}

/** 창이 닫혀 있을 때 결과 알림 */
export function toastIfClosed(open: boolean, ok: boolean, text: string): void {
  if (!open) useSocialStore.getState().toast(text, ok ? 'info' : 'warn');
}
