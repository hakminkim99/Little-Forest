import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShopTradeMessage } from '@little-forest/shared';

// 실제 서버 대신 "무엇을 보냈는지"만 기록한다 (서버 검증은 server/src/rooms/shop.test.ts 에서 실제 서버로 확인)
const shopOpen = vi.fn(() => true);
const shopTrade = vi.fn((_m: ShopTradeMessage) => true);
let connected = true;
vi.mock('../net/villageConnection', () => ({ getVillageConnection: () => (connected ? { shopOpen, shopTrade } : null) }));
vi.mock('../sound/soundscape', () => ({ playSfx: () => undefined }));
const memoryStorage = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), clear: () => m.clear(), key: () => null, length: 0 };
};
vi.stubGlobal('window', { location: { protocol: 'http:', hostname: 'localhost', origin: 'http://localhost' } });
vi.stubGlobal('sessionStorage', memoryStorage());
vi.stubGlobal('localStorage', memoryStorage());

const { closeShop, confirmDialogue, openShop, sendTrade } = await import('./shopActions');
const { useShopStore } = await import('./shopStore');
const { useActivityStore } = await import('../activity/activityStore');
const { useUiStore } = await import('../store/uiStore');

beforeEach(() => {
  connected = true;
  shopOpen.mockClear();
  shopTrade.mockClear();
  closeShop();
  useShopStore.getState().reset();
  useActivityStore.setState({ dialogue: null });
});

const dialogue = (villagerId: string, index: number, n = 4) =>
  useActivityStore.setState({ dialogue: { villagerId, lines: Array.from({ length: n }, (_, i) => `줄${i}`), index, gift: null, visits: 1 } as never });

/** 서버가 "열어도 된다" 고 답한 상태로 */
function openedByServer() {
  expect(openShop()).toBe(true);
  useShopStore.getState().receiveState({ ok: true, storage: [{ kind: 'rug', quantity: 2 }] });
  useUiStore.getState().setShopOpen(true);
}

describe('포근이 대화 → 상점 열기', () => {
  it('포근이 대화의 마지막 줄에서 확인하면 대화를 닫고 서버에 상점 열기를 요청한다', () => {
    dialogue('pogeun', 2);
    confirmDialogue();
    expect(useActivityStore.getState().dialogue?.index).toBe(3);
    expect(shopOpen).not.toHaveBeenCalled();
    confirmDialogue();
    expect(useActivityStore.getState().dialogue).toBeNull();
    expect(shopOpen).toHaveBeenCalledTimes(1);
    expect(useShopStore.getState().status).toBe('opening');
    // 서버 답 전에는 창이 열리지 않는다
    expect(useUiStore.getState().shopOpen).toBe(false);
  });

  it('다른 주민 대화는 그대로 닫히기만 한다', () => {
    dialogue('momo', 3);
    confirmDialogue();
    expect(useActivityStore.getState().dialogue).toBeNull();
    expect(shopOpen).not.toHaveBeenCalled();
  });

  it('여는 중·열린 상태에서는 다시 요청하지 않는다 (창이 두 번 뜨지 않는다). 서버가 거절하면 닫힌 채', () => {
    expect(openShop()).toBe(true);
    expect(openShop()).toBe(false);
    expect(shopOpen).toHaveBeenCalledTimes(1);
    expect(useShopStore.getState().receiveState({ ok: false, reason: '포근이에게 조금 더 가까이 가 주세요.' })).toEqual({ ok: false, reason: '포근이에게 조금 더 가까이 가 주세요.' });
    expect(useShopStore.getState().status).toBe('closed');
    // 요청하지 않은 SHOP_STATE 는 무시
    expect(useShopStore.getState().receiveState({ ok: true, storage: [] })).toEqual({ ok: false });
  });

  it('연결이 없으면 열지 않는다', () => {
    connected = false;
    expect(openShop()).toBe(false);
    expect(useShopStore.getState().status).toBe('closed');
  });
});

describe('거래 보내기', () => {
  it('상품 id·종류·수량·요청 id 만 보내고, 서버 답이 올 때까지 다음 거래를 막는다', () => {
    openedByServer();
    expect(sendTrade('sell', 'wildflower', 3)).toBe(true);
    expect(shopTrade).toHaveBeenCalledTimes(1);
    const sent = shopTrade.mock.calls[0][0];
    expect(Object.keys(sent).sort()).toEqual(['productId', 'quantity', 'requestId', 'type']);
    expect(sent.requestId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(sendTrade('buy', 'bed', 1)).toBe(false);
    expect(shopTrade).toHaveBeenCalledTimes(1);
    // 다른 요청 id 의 답은 무시
    expect(useShopStore.getState().receiveResult({ ok: false, requestId: 'other', code: 'x', message: 'x' })).toBe(false);
    expect(useShopStore.getState().pending).not.toBeNull();
    expect(
      useShopStore.getState().receiveResult({ ok: true, requestId: sent.requestId, type: 'sell', productId: 'wildflower', quantity: 3, unitPrice: 3, total: 9, duplicate: false, message: '팔았어요' }),
    ).toBe(true);
    expect(useShopStore.getState().pending).toBeNull();
    expect(useShopStore.getState().notice).toEqual({ ok: true, text: '팔았어요' });
    expect(sendTrade('buy', 'bed', 1)).toBe(true);
  });

  it('구매 결과의 보관함으로 보유 수량을 바꾸고, 실패하면 오류만 보여 준다', () => {
    openedByServer();
    sendTrade('buy', 'rug', 1);
    const id = shopTrade.mock.calls[0][0].requestId;
    useShopStore.getState().receiveResult({ ok: true, requestId: id, type: 'buy', productId: 'rug', quantity: 1, unitPrice: 25, total: 25, duplicate: false, message: '샀어요', storage: [{ kind: 'rug', quantity: 3 }] });
    expect(useShopStore.getState().storage).toEqual([{ kind: 'rug', quantity: 3 }]);
    sendTrade('buy', 'bed', 1);
    const id2 = shopTrade.mock.calls[1][0].requestId;
    useShopStore.getState().receiveResult({ ok: false, requestId: id2, code: 'not_enough_currency', message: '도토리가 모자라요.' });
    expect(useShopStore.getState().notice).toEqual({ ok: false, text: '도토리가 모자라요.' });
    expect(useShopStore.getState().storage).toEqual([{ kind: 'rug', quantity: 3 }]);
  });

  it('상점이 열려 있지 않거나 연결이 끊겼으면 보내지 않는다', () => {
    expect(sendTrade('sell', 'wildflower', 1)).toBe(false);
    openedByServer();
    connected = false;
    expect(sendTrade('sell', 'wildflower', 1)).toBe(false);
    expect(useShopStore.getState().pending).toBeNull();
    expect(useShopStore.getState().notice?.ok).toBe(false);
    closeShop();
    expect(useUiStore.getState().shopOpen).toBe(false);
    expect(useShopStore.getState().status).toBe('closed');
  });
});

describe('업데이트 20-B: 실용품 하루 한도 표시', () => {
  it('상점을 열면 서버가 알려 준 오늘 산 개수를 받고, 실용품을 사면 서버가 알려 준 새 개수로 바뀐다', () => {
    expect(openShop()).toBe(true);
    useShopStore.getState().receiveState({ ok: true, storage: [], goodsBought: { whetstone: 1 } });
    expect(useShopStore.getState().goodsBought).toEqual({ whetstone: 1 });
    useShopStore.getState().beginTrade({ requestId: 'r1', type: 'goods', productId: 'whetstone', quantity: 2 });
    useShopStore.getState().receiveResult({ ok: true, requestId: 'r1', type: 'goods', productId: 'whetstone', quantity: 2, unitPrice: 40, total: 80, duplicate: false, message: '샀어요', boughtToday: 3 });
    expect(useShopStore.getState().goodsBought).toEqual({ whetstone: 3 });
    expect(useShopStore.getState().notice).toEqual({ ok: true, text: '샀어요' });
  });

  it('한도 정보가 없으면 빈 값으로 시작한다 (다시 열면 새로 받는다)', () => {
    expect(openShop()).toBe(true);
    useShopStore.getState().receiveState({ ok: true, storage: [] });
    expect(useShopStore.getState().goodsBought).toEqual({});
  });
});
