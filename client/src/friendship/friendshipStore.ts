import { create } from 'zustand';
import type { FriendshipStateEvent, VillagerFriend, VillagerId } from '@little-forest/shared';

/** 업데이트 26-B: 주민 친밀도 (서버가 보낸 값 그대로) 와 선물 고르기 창 */
interface FriendshipStoreState {
  loaded: boolean;
  friends: VillagerFriend[];
  /** 선물을 고르는 중인 주민 */
  giftFor: VillagerId | null;
  /** 답을 기다리는 선물 요청 id */
  pending: string | null;
  notice: string | null;
  receive: (e: FriendshipStateEvent) => void;
  openGift: (villagerId: VillagerId) => void;
  closeGift: () => void;
  begin: (requestId: string) => void;
  /** 답이 왔거나 보내지 못함. text = 창 안에 보일 이유 */
  settle: (text: string | null) => void;
  reset: () => void;
}
const initial = { loaded: false, friends: [], giftFor: null, pending: null, notice: null };

export const useFriendshipStore = create<FriendshipStoreState>()((set) => ({
  ...initial,
  receive: (e) => set({ loaded: true, friends: e.villagers }),
  openGift: (giftFor) => set({ giftFor, pending: null, notice: null }),
  closeGift: () => set({ giftFor: null, notice: null }),
  begin: (pending) => set({ pending, notice: null }),
  settle: (notice) => set({ pending: null, notice }),
  reset: () => set({ ...initial }),
}));

/** 선물 고르기 창이 열려 있는지 (열려 있으면 움직임·점프를 멈춘다) */
export function villagerGiftOpen(): boolean {
  return useFriendshipStore.getState().giftFor !== null;
}
