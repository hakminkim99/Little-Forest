import { dailyKey, emptyFriend, getVillager, withJosa, type FriendshipStateEvent, type VillagerFriend, type VillagerGiftResultEvent, type VillagerId } from '@little-forest/shared';
import { useActivityStore } from '../activity/activityStore';
import { getVillageConnection } from '../net/villageConnection';
import { newRequestId } from '../shop/shopActions';
import { useSocialStore } from '../social/socialStore';
import { playSfx } from '../sound/soundscape';
import { useFriendshipStore } from './friendshipStore';

/** 서버가 이 시간 안에 답하지 않으면 다시 누를 수 있게 되돌린다 */
const GIFT_TIMEOUT_MS = 6000;
const OFFLINE = '마을 서버에 연결되어 있을 때만 선물할 수 있어요.';

/** 서버 시계로 본 오늘 (한국 시간) */
export function friendToday(): string {
  return dailyKey(Date.now() - useActivityStore.getState().clockOffset);
}

/** 이 주민과 나 사이 (아직 상태를 못 받았으면 null) */
export function findFriend(loaded: boolean, friends: readonly VillagerFriend[], villagerId: VillagerId): VillagerFriend | null {
  return loaded ? (friends.find((f) => f.villagerId === villagerId) ?? emptyFriend(villagerId)) : null;
}

/** 대화창의 "🎁 선물하기" — 대화를 닫고 고르기 창을 연다 */
export function openVillagerGift(villagerId: VillagerId): void {
  useActivityStore.getState().closeDialogue();
  useFriendshipStore.getState().openGift(villagerId);
}

/** 선물 보내기. 주민·물건 id 만 보낸다 — 점수·좋아함·하루 한도는 서버가 정한다. 결과는 VILLAGER_GIFT_RESULT 로 온다 */
export function giveVillagerGift(itemId: string): boolean {
  const store = useFriendshipStore.getState();
  if (!store.giftFor || store.pending) return false;
  const requestId = newRequestId();
  store.begin(requestId);
  if (!getVillageConnection()?.villagerGift({ requestId, villagerId: store.giftFor, itemId })) {
    store.settle(OFFLINE);
    return false;
  }
  setTimeout(() => {
    if (useFriendshipStore.getState().pending === requestId) useFriendshipStore.getState().settle('답이 없어요. 잠시 후 다시 해 주세요.');
  }, GIFT_TIMEOUT_MS);
  return true;
}

export function receiveFriendship(e: FriendshipStateEvent): void {
  useFriendshipStore.getState().receive(e);
  if (e.gained) {
    const name = getVillager(e.gained.villagerId)?.name ?? '주민';
    useSocialStore.getState().toast(`💗 ${withJosa(name, '와/과')} 더 친해졌어요. ♥ +${e.gained.points}`, 'info');
  }
}

export function receiveVillagerGift(e: VillagerGiftResultEvent): void {
  const store = useFriendshipStore.getState();
  const mine = store.pending === e.requestId && store.giftFor === e.villagerId;
  if (store.pending === e.requestId) store.settle(e.ok ? null : e.message);
  if (!e.ok) {
    if (!mine) useSocialStore.getState().toast(`🍃 ${e.message}`, 'warn');
    return;
  }
  useSocialStore.getState().toast(e.message, 'info');
  if (!mine) return; // 창을 이미 닫았으면 알림만
  store.closeGift();
  playSfx(e.love ? 'levelUp' : 'pickup');
  // 받은 주민이 한마디 (평소 대화창 그대로 — 끝에서 부탁·상점도 이어서 할 수 있다)
  if (e.line) useActivityStore.getState().showLines(e.villagerId, [e.line]);
}
