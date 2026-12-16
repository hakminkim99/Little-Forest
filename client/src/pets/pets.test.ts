import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OwnedPet, PetBuyMessage, PetKind } from '@little-forest/shared';

// 실제 서버 대신 "무엇을 보냈는지"만 기록한다 (서버·DB 검증은 server/src/rooms/shop.test.ts · db/petRepo.test.ts)
const petBuy = vi.fn((_m: PetBuyMessage) => true);
const setActive = vi.fn((_k: PetKind | null) => true);
const shopOpen = vi.fn(() => true);
let connected = true;
vi.mock('../net/villageConnection', () => ({
  getVillageConnection: () => (connected ? { petBuy, setActivePet: setActive, shopOpen } : null),
}));
vi.mock('../sound/soundscape', () => ({ playSfx: () => undefined }));
const memoryStorage = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), clear: () => m.clear(), key: () => null, length: 0 };
};
vi.stubGlobal('window', { location: { protocol: 'http:', hostname: 'localhost', origin: 'http://localhost' } });
vi.stubGlobal('sessionStorage', memoryStorage());
vi.stubGlobal('localStorage', memoryStorage());

const { buyPet, closeShop, openShop } = await import('../shop/shopActions');
const { useShopStore } = await import('../shop/shopStore');
const { setActivePet } = await import('./petActions');
const { usePetStore } = await import('./petStore');

beforeEach(() => {
  connected = true;
  petBuy.mockClear();
  setActive.mockClear();
  closeShop();
  useShopStore.getState().reset();
  usePetStore.getState().reset();
});

describe('반려동물 사기 (업데이트 6-1A)', () => {
  it('상점이 열려 있을 때만, 요청 id·종류만 보낸다. 답이 올 때까지 다른 거래는 막힌다', () => {
    expect(buyPet('puppy')).toBe(false);
    expect(openShop()).toBe(true);
    useShopStore.getState().receiveState({ ok: true, storage: null });
    expect(buyPet('puppy')).toBe(true);
    expect(petBuy).toHaveBeenCalledTimes(1);
    const sent = petBuy.mock.calls[0][0];
    expect(Object.keys(sent).sort()).toEqual(['kind', 'requestId']);
    expect(sent.kind).toBe('puppy');
    expect(useShopStore.getState().pending).toMatchObject({ type: 'pet', productId: 'pet_puppy', quantity: 1 });
    expect(buyPet('kitten')).toBe(false);
    // 서버 답이 오면 풀린다
    useShopStore.getState().receiveResult({
      ok: true,
      requestId: sent.requestId,
      type: 'pet',
      productId: 'pet_puppy',
      quantity: 1,
      unitPrice: 200,
      total: 200,
      duplicate: false,
      message: '새 친구가 생겼네!',
    });
    expect(useShopStore.getState().pending).toBeNull();
    expect(useShopStore.getState().notice).toEqual({ ok: true, text: '새 친구가 생겼네!' });
  });

  it('연결이 끊겨 있으면 보내지 않고 안내한다', () => {
    openShop();
    useShopStore.getState().receiveState({ ok: true, storage: null });
    connected = false;
    expect(buyPet('chick')).toBe(false);
    expect(useShopStore.getState().pending).toBeNull();
    expect(useShopStore.getState().notice?.ok).toBe(false);
  });
});

/** 테스트용 내 반려동물 한 마리 (업데이트 19-A: 친밀도 칸 포함) */
const pet = (kind: PetKind): OwnedPet => ({ kind, nickname: null, acquiredAt: '', affinity: 0, treatsToday: 0, touchToday: 0, playsToday: 0, digsToday: 0 });

describe('데리고 다닐 반려동물 고르기', () => {
  it('서버 값(MY_PETS)이 올 때까지 바뀐 척하지 않고, 기다리는 동안 다른 고르기는 막힌다', () => {
    usePetStore.getState().receive({ pets: [pet('puppy'), pet('chick')], activePet: 'puppy' });
    expect(setActivePet('puppy')).toBe(false); // 이미 데리고 다님
    expect(setActivePet('chick')).toBe(true);
    expect(setActive).toHaveBeenCalledWith('chick');
    expect(usePetStore.getState()).toMatchObject({ busy: true, activePet: 'puppy' });
    expect(setActivePet(null)).toBe(false);
    usePetStore.getState().receive({ pets: usePetStore.getState().pets, activePet: 'chick' });
    expect(usePetStore.getState()).toMatchObject({ busy: false, activePet: 'chick' });
    expect(setActivePet(null)).toBe(true);
    expect(setActive).toHaveBeenLastCalledWith(null);
  });

  it('서버가 거절하면 안내를 보여 주고 값은 그대로, 연결이 없으면 보내지 않는다', () => {
    usePetStore.getState().receive({ pets: [pet('puppy')], activePet: 'puppy' });
    expect(setActivePet(null)).toBe(true);
    usePetStore.getState().receiveResult({ ok: false, message: '저장하지 못했어요.' });
    expect(usePetStore.getState()).toMatchObject({ busy: false, activePet: 'puppy', notice: '저장하지 못했어요.' });
    connected = false;
    expect(setActivePet(null)).toBe(false);
    expect(usePetStore.getState().busy).toBe(false);
  });
});

describe('반려동물 반응 (업데이트 6-1C)', () => {
  it('서버가 보낸 반응을 주인별로 담고, 받을 때마다 번호가 바뀐다. 모르는 값은 버린다', async () => {
    const { usePetReactionStore } = await import('./petReactionStore');
    const store = usePetReactionStore.getState();
    store.reset();
    store.receive({ ownerSessionId: 'a', kind: 'puppy', reaction: 'heart', bySessionId: 'b', byName: '친구' });
    const first = usePetReactionStore.getState().byOwner.a;
    expect(first).toMatchObject({ kind: 'puppy', reaction: 'heart', byName: '친구' });
    store.receive({ ownerSessionId: 'a', kind: 'puppy', reaction: 'heart', bySessionId: 'b', byName: '친구' });
    expect(usePetReactionStore.getState().byOwner.a.seq).not.toBe(first.seq);
    store.receive({ ownerSessionId: 'c', kind: 'dragon', reaction: 'fire', bySessionId: 'b', byName: '친구' } as never);
    expect(usePetReactionStore.getState().byOwner.c).toBeUndefined();
  });
});
