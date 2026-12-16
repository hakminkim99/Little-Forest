import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OwnedPet, PetCareResultEvent, PetFeedMessage, PetKind, PetRenameMessage } from '@little-forest/shared';

// 실제 서버 대신 "무엇을 보냈는지"만 기록한다 (서버·DB 검증은 server/src/rooms/petCare.test.ts · db/petCareRepo.test.ts)
const petFeed = vi.fn((_m: PetFeedMessage) => true);
const petRename = vi.fn((_m: PetRenameMessage) => true);
let connected = true;
vi.mock('../net/villageConnection', () => ({
  getVillageConnection: () => (connected ? { petFeed, petRename } : null),
}));
const sfx = vi.fn((_k: string) => undefined);
vi.mock('../sound/soundscape', () => ({ playSfx: (k: string) => sfx(k) }));
const memoryStorage = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), clear: () => m.clear() };
};
vi.stubGlobal('window', { location: { protocol: 'http:', hostname: 'localhost', origin: 'http://localhost' } });
vi.stubGlobal('sessionStorage', memoryStorage());
vi.stubGlobal('localStorage', memoryStorage());

const { feedPet, renamePet } = await import('./petCareActions');
const { receivePetCareResult } = await import('./petCareResult');
const { petCareView, treatOptions } = await import('./petCareModel');
const { usePetStore } = await import('./petStore');
const { useSocialStore } = await import('../social/socialStore');
const { usePetReactionStore } = await import('./petReactionStore');

const pet = (kind: PetKind, extra: Partial<OwnedPet> = {}): OwnedPet => ({ kind, nickname: null, acquiredAt: '', affinity: 0, treatsToday: 0, touchToday: 0, playsToday: 0, digsToday: 0, ...extra });
const toasts = () => useSocialStore.getState().toasts.map((t) => t.text);

beforeEach(() => {
  connected = true;
  petFeed.mockClear();
  petRename.mockClear();
  sfx.mockClear();
  usePetStore.getState().reset();
  usePetStore.getState().receive({ pets: [pet('puppy')], activePet: 'puppy' });
  useSocialStore.setState({ toasts: [] });
});

describe('간식 목록 (업데이트 19-A)', () => {
  const bag = [
    { itemId: 'peach', quantity: 2 },
    { itemId: 'apple', quantity: 3 },
    { itemId: 'lemon', quantity: 5 },
    { itemId: 'sunflower', quantity: 1 },
    { itemId: 'minnow', quantity: 0 },
    { itemId: 'crucian', quantity: 1 },
  ];

  it('강아지: 좋아하는 간식(사과·붕어)이 먼저, 보통(복숭아)이 뒤. 별로·간식 아님(해바라기·레몬)·0개는 뺀다', () => {
    const list = treatOptions(pet('puppy'), bag);
    expect(list.map((o) => [o.itemId, o.taste, o.quantity])).toEqual([
      ['apple', 'love', 3],
      ['crucian', 'love', 1],
      ['peach', 'ok', 2],
    ]);
    expect(list[0]).toMatchObject({ name: '사과', emoji: '🍎' });
  });

  it('햄스터는 해바라기를 좋아한다. 가방이 비면 빈 목록', () => {
    expect(treatOptions(pet('hamster'), bag)[0]).toMatchObject({ itemId: 'sunflower', taste: 'love' });
    expect(treatOptions(pet('puppy'), [])).toEqual([]);
  });
});

describe('돌봄 보기 (친밀도·이름·간식 수)', () => {
  it('이름이 없으면 종류 이름, ♥ 단계와 다음 단계까지', () => {
    expect(petCareView(pet('puppy'))).toMatchObject({ name: '강아지', level: 1, hearts: '♥♡♡♡♡', toNext: 20, treatsToday: 0, treatsMax: 5, canFeedMore: true });
    expect(petCareView(pet('kitten', { nickname: '냥이', affinity: 30, treatsToday: 5 }))).toMatchObject({
      name: '냥이',
      level: 2,
      hearts: '♥♥♡♡♡',
      toNext: 30,
      canFeedMore: false,
    });
    expect(petCareView(pet('chick', { affinity: 999 }))).toMatchObject({ level: 5, toNext: null, ratio: 1 });
  });
});

describe('간식·이름 보내기', () => {
  it('간식: 요청 id·아이템 id 만 보내고, 답이 올 때까지 다른 돌봄은 막는다', () => {
    expect(feedPet('apple')).toBe(true);
    expect(petFeed).toHaveBeenCalledTimes(1);
    const sent = petFeed.mock.calls[0][0];
    expect(Object.keys(sent).sort()).toEqual(['itemId', 'requestId']);
    expect(sent.itemId).toBe('apple');
    expect(sent.requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(usePetStore.getState().careBusy).toBe(true);
    expect(feedPet('apple')).toBe(false);
    expect(renamePet('puppy', '몽이')).toBe(false);
    expect(petFeed).toHaveBeenCalledTimes(1);
  });

  it('이름: 종류와 이름만 보낸다 (검사는 서버가 다시 한다)', () => {
    expect(renamePet('puppy', '몽이')).toBe(true);
    expect(petRename).toHaveBeenCalledWith({ kind: 'puppy', name: '몽이' });
  });

  it('연결이 없으면 보내지 않고 안내하고, 다시 누를 수 있다', () => {
    connected = false;
    expect(feedPet('apple')).toBe(false);
    expect(petFeed).not.toHaveBeenCalled();
    expect(toasts()).toContain('마을 서버와 연결되어 있을 때만 줄 수 있어요.');
    expect(usePetStore.getState().careBusy).toBe(false);
    connected = true;
    expect(feedPet('apple')).toBe(true);
  });
});

describe('돌봄 결과 받기', () => {
  it('성공: 알림과 냠냠 소리, 다시 누를 수 있다', () => {
    feedPet('apple');
    receivePetCareResult({ ok: true, action: 'feed', message: '🍎 강아지에게 사과 줬어요.' } satisfies PetCareResultEvent);
    expect(usePetStore.getState().careBusy).toBe(false);
    expect(toasts()).toContain('🍎 강아지에게 사과 줬어요.');
    expect(sfx).toHaveBeenCalledWith('munch');
  });

  it('실패: 경고 알림만, 소리 없음, 다시 누를 수 있다', () => {
    feedPet('apple');
    receivePetCareResult({ ok: false, action: 'feed', message: '배가 불러요~ 내일 또 주세요. 🐾' });
    expect(usePetStore.getState().careBusy).toBe(false);
    expect(useSocialStore.getState().toasts.find((t) => t.text.includes('배가 불러요'))?.tone).toBe('warn');
    expect(sfx).not.toHaveBeenCalled();
  });

  it('같은 요청이 다시 온 경우(duplicate)는 소리를 내지 않는다', () => {
    receivePetCareResult({ ok: true, action: 'feed', message: '벌써 줬어요. 😋', duplicate: true });
    expect(sfx).not.toHaveBeenCalled();
  });

  it('간식으로 단계가 오르면 단계 알림을 한 줄 더, 띠링 소리', () => {
    usePetStore.getState().receive({ pets: [pet('puppy', { nickname: '몽이', affinity: 21 })], activePet: 'puppy' });
    receivePetCareResult({ ok: true, action: 'feed', message: '간식 줬어요.', levelUp: 2 });
    expect(toasts()).toContain('✨ 몽이와 더 가까워졌어요! ♥♥♡♡♡');
    expect(sfx).toHaveBeenCalledWith('levelUp');
  });

  it('쓰다듬기로 단계가 오르면 서버 글이 곧 단계 알림이다 (같은 말을 두 번 하지 않는다). 기다리는 요청은 풀지 않는다', () => {
    feedPet('apple');
    receivePetCareResult({ ok: true, action: 'touch', message: '✨ 강아지와 더 가까워졌어요! ♥♥♡♡♡', levelUp: 2 });
    expect(toasts().filter((t) => t.includes('더 가까워졌어요'))).toHaveLength(1);
    expect(usePetStore.getState().careBusy).toBe(true);
    expect(sfx).toHaveBeenCalledWith('levelUp');
    expect(sfx).not.toHaveBeenCalledWith('munch');
  });

  it('이름 짓기 성공은 알림만 (소리 없음)', () => {
    renamePet('puppy', '몽이');
    receivePetCareResult({ ok: true, action: 'rename', message: '이름을 "몽이"(으)로 지었어요. 🐾' });
    expect(usePetStore.getState().careBusy).toBe(false);
    expect(sfx).not.toHaveBeenCalled();
  });
});

describe('새 반응 받기', () => {
  it('간식·단계 반응도 담고, 모르는 반응은 버린다 (예전 서버·화면과 섞여도 깨지지 않게)', () => {
    const store = usePetReactionStore.getState();
    store.reset();
    for (const reaction of ['eat', 'love', 'spin', 'sit', 'shower', 'special'] as const) {
      store.receive({ ownerSessionId: reaction, kind: 'puppy', reaction, bySessionId: 'x', byName: '주인' });
      expect(usePetReactionStore.getState().byOwner[reaction]).toMatchObject({ reaction });
    }
    store.receive({ ownerSessionId: 'z', kind: 'puppy', reaction: 'fireworks', bySessionId: 'x', byName: '주인' } as never);
    expect(usePetReactionStore.getState().byOwner.z).toBeUndefined();
  });
});
