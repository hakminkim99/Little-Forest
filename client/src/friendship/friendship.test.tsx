import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { VILLAGERS, VILLAGER_FAVORITES, emptyFriend, type VillagerFriend, type VillagerGiftMessage } from '@little-forest/shared';

vi.mock('../sound/soundscape', () => ({ playSfx: () => undefined }));
const sent = vi.hoisted(() => ({ gifts: [] as unknown[], online: true }));
vi.mock('../net/villageConnection', () => ({
  getVillageConnection: () => ({
    villagerGift: (m: unknown) => {
      if (sent.online) sent.gifts.push(m);
      return sent.online;
    },
  }),
}));
const memoryStorage = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), clear: () => m.clear(), key: () => null, length: 0 };
};
vi.stubGlobal('window', { location: { protocol: 'http:', hostname: 'localhost', origin: 'http://localhost' } });
vi.stubGlobal('sessionStorage', memoryStorage());
vi.stubGlobal('localStorage', memoryStorage());

const { canOfferGift, friendRows, unlockMessage, villagerGiftOptions } = await import('./friendshipModel');
const { useFriendshipStore } = await import('./friendshipStore');
const { giveVillagerGift, openVillagerGift, receiveFriendship, receiveVillagerGift } = await import('./friendshipActions');
const { useActivityStore } = await import('../activity/activityStore');
const { useSocialStore } = await import('../social/socialStore');
const { useProgressStore } = await import('../progress/progressStore');
const { currentSpaceContext } = await import('../game/player/jumpControls');
const { VillagerGiftPicker } = await import('../ui/VillagerGiftPicker');
const { VillagerFriendsList } = await import('../ui/VillagerFriendsList');
const { useCollectionStore } = await import('../collection/collectionStore');

const TODAY = '2026-12-22';
const momo = (p: Partial<VillagerFriend> = {}): VillagerFriend => ({ ...emptyFriend('momo'), ...p });
const bag = [
  { itemId: 'stone', quantity: 4 },
  { itemId: 'silver_coin', quantity: 3 },
  { itemId: 'tulip', quantity: 1 },
  { itemId: 'diamond', quantity: 1 },
  { itemId: 'carrot', quantity: 0 },
];
/** 서버 렌더는 store 의 처음 값을 읽으므로 처음 값을 바꿔 넣는다 */
const initial = <T extends object>(store: { getInitialState(): T }, patch: Partial<T>) => Object.assign(store.getInitialState(), patch);
const toasts = () => useSocialStore.getState().toasts.map((t) => t.text);

beforeEach(() => {
  sent.gifts = [];
  sent.online = true;
  useFriendshipStore.getState().reset();
  useActivityStore.getState().reset();
  useSocialStore.setState({ toasts: [] });
});

describe('선물 고르기 계산', () => {
  it('줄 수 없는 것·없는 것은 빼고, 알아낸 좋아하는 것만 ❤ 로 맨 앞에', () => {
    expect(villagerGiftOptions(bag, momo()).map((o) => [o.itemId, o.loved])).toEqual([['stone', false], ['tulip', false]]);
    expect(villagerGiftOptions(bag, momo({ found: ['tulip'] })).map((o) => [o.itemId, o.loved])).toEqual([['tulip', true], ['stone', false]]);
  });

  it('선물 단추: 상태를 받았고, 오늘 안 줬고, 줄 것이 있을 때만', () => {
    expect(canOfferGift(momo(), bag, TODAY)).toBe(true);
    expect(canOfferGift(null, bag, TODAY)).toBe(false);
    expect(canOfferGift(momo({ giftDay: TODAY }), bag, TODAY)).toBe(false);
    expect(canOfferGift(momo({ giftDay: '2026-12-21' }), bag, TODAY)).toBe(true);
    expect(canOfferGift(momo(), [{ itemId: 'silver_coin', quantity: 3 }], TODAY)).toBe(false);
    expect(canOfferGift(momo(), undefined, TODAY)).toBe(false);
  });
});

describe('주민 목록', () => {
  it('모든 주민이 나오고, 다음 단계까지와 모르는 개수를 보인다', () => {
    const rows = friendRows([momo({ points: 20, found: ['tulip'], giftDay: TODAY })], TODAY);
    expect(rows.map((r) => r.id)).toEqual(VILLAGERS.map((v) => v.id));
    const m = rows.find((r) => r.id === 'momo')!;
    expect(m).toMatchObject({ level: 2, nextText: '다음 ♥까지 25', giftedToday: true, unknown: VILLAGER_FAVORITES.momo.length - 1 });
    expect(m.found.map((f) => f.itemId)).toEqual(['tulip']);
    expect(rows.find((r) => r.id === 'coco')).toMatchObject({ level: 1, giftedToday: false, nextText: '다음 ♥까지 15' });
    expect(friendRows([momo({ points: 230 })], TODAY)[0]).toMatchObject({ level: 5, ratio: 1, nextText: '가장 친한 사이예요!' });
  });

  it('칭호 달기는 받은 칭호에만 보인다', () => {
    initial(useFriendshipStore, { loaded: true, friends: [momo({ points: 200 })] });
    initial(useCollectionStore, { claimed: ['friend_momo'], activeTitle: null });
    const html = renderToStaticMarkup(<VillagerFriendsList />);
    expect(html).toContain('모모의 단짝');
    expect(html.match(/>달기</g)).toHaveLength(1);
    initial(useFriendshipStore, { loaded: false, friends: [] });
  });
});

describe('선물하기 흐름', () => {
  it('대화를 닫고 창을 열면 점프가 멈추고, 한 번만 보낸다. 성공하면 창이 닫히고 주민이 한마디 한다', () => {
    receiveFriendship({ villagers: [momo()] });
    useActivityStore.getState().receiveTalk({ villagerId: 'momo', lines: ['안녕'], visits: 3 });
    openVillagerGift('momo');
    expect(useActivityStore.getState().dialogue).toBeNull();
    expect(currentSpaceContext().uiBlocking).toBe(true);
    expect(giveVillagerGift('tulip')).toBe(true);
    expect(giveVillagerGift('tulip')).toBe(false);
    expect(sent.gifts).toHaveLength(1);
    const { requestId } = sent.gifts[0] as VillagerGiftMessage;
    expect(sent.gifts[0]).toEqual({ requestId, villagerId: 'momo', itemId: 'tulip' });
    receiveVillagerGift({ ok: true, requestId, villagerId: 'momo', message: '선물했어요. ♥ +5', line: '정말 좋아!', gained: 5, love: true });
    expect(useFriendshipStore.getState()).toMatchObject({ giftFor: null, pending: null });
    expect(useActivityStore.getState().dialogue).toMatchObject({ villagerId: 'momo', lines: ['정말 좋아!'] });
    expect(toasts()).toEqual(['선물했어요. ♥ +5']);
  });

  it('거절되면 창 안에 이유를 보이고 다시 누를 수 있다. 연결이 없으면 보내지 않는다', () => {
    useFriendshipStore.getState().openGift('momo');
    giveVillagerGift('stone');
    const { requestId } = sent.gifts[0] as VillagerGiftMessage;
    receiveVillagerGift({ ok: false, requestId, villagerId: 'momo', message: '오늘은 이미 줬어요.' });
    expect(useFriendshipStore.getState()).toMatchObject({ giftFor: 'momo', pending: null, notice: '오늘은 이미 줬어요.' });
    sent.online = false;
    expect(giveVillagerGift('stone')).toBe(false);
    expect(useFriendshipStore.getState().notice).toContain('연결');
  });

  it('고르기 창은 줄 수 있는 것만 보인다', () => {
    initial(useFriendshipStore, { giftFor: 'momo', friends: [momo({ found: ['tulip'] })] });
    initial(useProgressStore, { progress: { inventory: bag } as never });
    const html = renderToStaticMarkup(<VillagerGiftPicker />);
    expect(html).toContain('모모에게 무엇을 줄까요?');
    expect(html).toContain('좋아하는 선물');
    expect(html).not.toContain('은색 동전');
    initial(useFriendshipStore, { giftFor: null, friends: [] });
  });
});

describe('단계 보상 알림', () => {
  it('대화가 끝날 때 보상마다 알림, 새 단계는 한 줄로 모아서', () => {
    useActivityStore.getState().receiveTalk({
      villagerId: 'momo',
      lines: ['안녕'],
      visits: 9,
      friend: { gained: 2, unlocked: [{ level: 4 }, { level: 5, reward: { items: [], currency: 50 }, titleId: 'friend_momo' }] },
    });
    expect(useActivityStore.getState().dialogue?.gained).toBe(2);
    expect(useActivityStore.getState().rewards).toEqual([]);
    useActivityStore.getState().closeDialogue();
    expect(useActivityStore.getState().rewards.map((r) => [r.title, r.currency])).toEqual([['모모의 ♥5 선물', 50]]);
    expect(toasts()).toHaveLength(1);
    expect(toasts()[0]).toContain('모모의 단짝');
  });

  it('새 단계가 없으면 문구도 없다', () => {
    expect(unlockMessage('모모', [])).toBeNull();
    expect(unlockMessage('곰돌', [{ level: 2 }])).toContain('곰돌과');
  });
});
