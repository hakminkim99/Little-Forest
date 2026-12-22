/**
 * 업데이트 26-B: 주민 친밀도 화면의 계산 (순수 함수 — 화면 그리기와 따로 테스트한다).
 * 점수·알아낸 것·오늘 선물했는지는 서버가 보낸 값(FRIENDSHIP_STATE) 그대로. 여기서는 보여 줄 모양만 만든다.
 */
import {
  VILLAGERS,
  VILLAGER_FAVORITES,
  emptyFriend,
  friendHearts,
  friendProgress,
  friendTitleOf,
  getCollectible,
  getTitleDef,
  isVillagerGiftItem,
  withJosa,
  type FriendTitleDef,
  type FriendUnlock,
  type VillagerFriend,
  type VillagerId,
} from '@little-forest/shared';

type Inventory = readonly { itemId: string; quantity: number }[];

export interface VillagerGiftOption {
  itemId: string;
  name: string;
  emoji: string;
  quantity: number;
  /** 이 주민이 좋아한다는 걸 이미 알아냈는지 (모르면 티 내지 않는다) */
  loved: boolean;
}

/** 가방에서 줄 수 있는 것. 알아낸 좋아하는 것이 먼저, 나머지는 가방 순서 */
export function villagerGiftOptions(inventory: Inventory, friend: VillagerFriend): VillagerGiftOption[] {
  const out: VillagerGiftOption[] = [];
  for (const row of inventory) {
    const item = getCollectible(row.itemId);
    if (row.quantity <= 0 || !item || !isVillagerGiftItem(row.itemId)) continue;
    out.push({ itemId: item.id, name: item.name, emoji: item.emoji, quantity: row.quantity, loved: friend.found.includes(row.itemId) });
  }
  return out.sort((a, b) => Number(b.loved) - Number(a.loved));
}

/** 대화창에 "🎁 선물하기"를 보일지: 상태를 받았고, 오늘 아직 안 줬고, 줄 것이 있을 때 */
export function canOfferGift(friend: VillagerFriend | null, inventory: Inventory | undefined, today: string): boolean {
  return friend !== null && friend.giftDay !== today && !!inventory && villagerGiftOptions(inventory, friend).length > 0;
}

export interface FriendRow {
  id: VillagerId;
  name: string;
  emoji: string;
  level: number;
  hearts: string;
  /** 다음 단계까지 0~1 */
  ratio: number;
  nextText: string;
  /** 알아낸 좋아하는 것 (표 순서) 과 아직 모르는 개수 */
  found: { itemId: string; emoji: string; name: string }[];
  unknown: number;
  giftedToday: boolean;
  title: FriendTitleDef;
}

/** 주민 목록 (주민 표 순서. 만난 적 없는 주민도 ♥1 로 보인다) */
export function friendRows(friends: readonly VillagerFriend[], today: string): FriendRow[] {
  return VILLAGERS.map((v) => {
    const f = friends.find((x) => x.villagerId === v.id) ?? emptyFriend(v.id);
    const p = friendProgress(f.points);
    const favorites = VILLAGER_FAVORITES[v.id];
    const found = favorites.filter((id) => f.found.includes(id)).map((id) => ({ itemId: id, emoji: getCollectible(id)?.emoji ?? '🎁', name: getCollectible(id)?.name ?? id }));
    return {
      id: v.id,
      name: v.name,
      emoji: v.emoji,
      level: p.level,
      hearts: friendHearts(p.level),
      ratio: p.ratio,
      nextText: p.needed === null ? '가장 친한 사이예요!' : `다음 ♥까지 ${p.needed - p.current}`,
      found,
      unknown: favorites.length - found.length,
      giftedToday: f.giftDay === today,
      title: friendTitleOf(v.id),
    };
  });
}

/** 새 단계가 됐을 때의 한 줄 (여러 단계를 한꺼번에 받았으면 가장 높은 단계 기준) */
export function unlockMessage(villagerName: string, unlocked: readonly FriendUnlock[]): string | null {
  if (unlocked.length === 0) return null;
  const level = Math.max(...unlocked.map((u) => u.level));
  const titleId = unlocked.find((u) => u.titleId)?.titleId;
  const title = titleId ? getTitleDef(titleId) : undefined;
  return `💗 ${withJosa(villagerName, '와/과')} ${friendHearts(level)} 사이가 됐어요!${title ? ` 칭호 「${title.emoji} ${title.title}」도 받았어요.` : ''}`;
}
