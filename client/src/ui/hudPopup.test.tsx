import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('../sound/soundscape', () => ({ playSfx: () => undefined }));
const compact = vi.hoisted(() => ({ on: true }));
vi.mock('./compactHud', () => ({ useCompactHud: () => compact.on }));
const memoryStorage = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), clear: () => m.clear(), key: () => null, length: 0 };
};
vi.stubGlobal('window', { location: { protocol: 'http:', hostname: 'localhost', origin: 'http://localhost' } });
vi.stubGlobal('sessionStorage', memoryStorage());
vi.stubGlobal('localStorage', memoryStorage());

const { useUiStore } = await import('../store/uiStore');
const { useNetworkStore } = await import('../net/networkStore');
const { closesHudPopup, setHudPopup } = await import('./hudPopup');
const { VillagePlayers } = await import('./VillageStatus');
const { NowAppearing } = await import('./NowAppearing');
const { ForestClock } = await import('./ForestClock');
const { PetBar } = await import('./PetBar');
const { usePetStore } = await import('../pets/petStore');

/** 서버 렌더는 store 의 처음 값을 읽으므로 처음 값을 바꿔 넣는다 */
const initial = <T extends object>(store: { getInitialState(): T }, patch: Partial<T>) => Object.assign(store.getInitialState(), patch);
const popup = () => useUiStore.getState().hudPopup;

beforeEach(() => {
  compact.on = true;
  useUiStore.getState().setHudPopup(null);
  initial(useUiStore, { hudPopup: null });
});

describe('휴대폰 작은 창은 한 번에 하나 (업데이트 26-0)', () => {
  it('하나를 열면 다른 것은 닫히고, 이미 바뀐 창은 닫지 않는다', () => {
    setHudPopup('friends', true);
    setHudPopup('pet', true);
    expect(popup()).toBe('pet');
    setHudPopup('friends', false);
    expect(popup()).toBe('pet');
    setHudPopup('pet', false);
    expect(popup()).toBeNull();
  });

  it('창 안과 조이스틱을 누르면 그대로, 다른 곳을 누르면 닫는다', () => {
    const el = (...matches: string[]) => ({ closest: (s: string) => (matches.includes(s) ? {} : null) });
    expect(closesHudPopup(el('[data-hud-popup="pet"]'), 'pet')).toBe(false);
    expect(closesHudPopup(el('[data-hud-popup="emote"]'), 'pet')).toBe(true);
    expect(closesHudPopup(el('.mobile-controls'), 'pet')).toBe(false);
    expect(closesHudPopup(el(), 'pet')).toBe(true);
    expect(closesHudPopup(null, 'pet')).toBe(true);
    expect(closesHudPopup(el(), null)).toBe(false);
  });
});

describe('접은 단추에도 기능이 그대로 있다', () => {
  const player = (sessionId: string, userId: string, name: string) => ({ ...useNetworkStore.getState().players[0], sessionId, userId, name, species: 'bear', connected: true });
  const online = () =>
    initial(useNetworkStore, { status: 'connected', selfSessionId: 'me', pingMs: 40, players: [player('me', 'u1', '나무'), player('f', 'u2', '망고')] as never });

  it('친구 단추는 인원만, 열면 이름·핑·음소거가 있다', () => {
    online();
    const folded = renderToStaticMarkup(<VillagePlayers />);
    expect(folded).toContain('👥 2');
    expect(folded).not.toContain('망고');
    initial(useUiStore, { hudPopup: 'friends' });
    const open = renderToStaticMarkup(<VillagePlayers />);
    expect(open).toContain('망고');
    expect(open).toContain('40ms');
    expect(open).toContain('mute-button');
  });

  it('연결이 끊기면 글자로 알린다', () => {
    initial(useNetworkStore, { status: 'reconnecting' });
    expect(renderToStaticMarkup(<VillagePlayers />)).toContain('재연결 중…');
    online();
  });

  it('시계·지금 나오는 것은 아이콘만, 읽어 주는 이름은 남는다', () => {
    const now = renderToStaticMarkup(<NowAppearing />);
    expect(now).toContain('aria-label="지금 나오는 것"');
    expect(now).not.toContain('🔎 지금 나오는 것');
    const clock = renderToStaticMarkup(<ForestClock />);
    expect(clock).toMatch(/aria-label="[^"]*(오전|오후)/);
    initial(useUiStore, { hudPopup: 'clock' });
    expect(renderToStaticMarkup(<ForestClock />)).toContain('지금 날씨');
  });

  it('반려동물은 단추 하나, 펼치면 쓰다듬기·간식·공놀이·이름 짓기가 다 있다', () => {
    online();
    initial(usePetStore, { activePet: 'chick', pets: [{ kind: 'chick', nickname: '아리', acquiredAt: '', affinity: 0, treatsToday: 0, touchToday: 0 }] as never });
    const folded = renderToStaticMarkup(<PetBar />);
    expect(folded).toContain('아리 돌보기 펼치기');
    expect(folded).not.toContain('간식 주기');
    initial(useUiStore, { hudPopup: 'pet' });
    const open = renderToStaticMarkup(<PetBar />);
    for (const label of ['쓰다듬기', '간식 주기', '공놀이', '이름 짓기']) expect(open).toContain(`aria-label="${label}"`);
    // 컴퓨터는 늘 펼쳐져 있고, 쓰다듬기는 E 키 단추로 한다
    compact.on = false;
    const desktop = renderToStaticMarkup(<PetBar />);
    expect(desktop).toContain('간식 주기');
    expect(desktop).not.toContain('pet-toggle');
    expect(desktop).not.toContain('aria-label="쓰다듬기"');
  });

  it('컴퓨터 화면은 예전 모양 그대로 — 목록은 펼쳐져 있고, 작은 창 상태에 영향받지 않는다', () => {
    online();
    compact.on = false;
    initial(useUiStore, { hudPopup: 'now' });
    const players = renderToStaticMarkup(<VillagePlayers />);
    expect(players).toContain('village-players');
    expect(players).toContain('망고');
    const now = renderToStaticMarkup(<NowAppearing />);
    expect(now).toContain('🔎 지금 나오는 것');
    expect(now).toContain('aria-expanded="false"');
  });
});
