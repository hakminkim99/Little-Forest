import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HOME_GATE, doorstep, getHomeTemplate, getHouseInterior, localToWorld, type MyHome } from '@little-forest/shared';

// 실제 서버 대신: 보낸 요청만 흉내 낸다 (서버 쪽 검사·공간 전환은 server/src/rooms/homeVisit.test.ts 에서 실제 서버로 확인)
const enterHome = vi.fn(() => true);
const enterHouse = vi.fn(() => true);
const exitHouse = vi.fn(() => true);
const buffers = new Map<string, { latest: { x: number; z: number } }>();
vi.mock('../../net/villageConnection', () => ({ getVillageConnection: () => ({ enterHome, enterHouse, exitHouse, buffers }) }));
vi.mock('../../sound/soundscape', () => ({ playSfx: () => undefined }));
const memoryStorage = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), clear: () => m.clear(), key: () => null, length: 0 };
};
vi.stubGlobal('window', { location: { protocol: 'http:', hostname: 'localhost', origin: 'http://localhost' } });
vi.stubGlobal('sessionStorage', memoryStorage());
vi.stubGlobal('localStorage', memoryStorage());
vi.stubGlobal('requestAnimationFrame', (cb: () => void) => setTimeout(cb, 16));

const { findInteractable, interactWithCurrentTarget } = await import('../interaction/interactables');
const { receiveSpaceResult, useSpaceTransition } = await import('./spaceTransition');
const { useNetworkStore } = await import('../../net/networkStore');
const { useHomeStore } = await import('../../net/homeStore');
const { useUiStore } = await import('../../store/uiStore');

const HOME_ID = '22222222-2222-4222-8222-222222222222';
const template = getHomeTemplate('cozy-basic')!;
const myHome: MyHome = {
  homeId: HOME_ID,
  template: 'cozy-basic',
  templateVersion: 1,
  name: null,
  revision: 0,
  furniture: template.furniture.map((f, i) => ({ ...f, id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, variant: null })),
};
const SPACE = `home:${HOME_ID}`;

function player(sessionId: string, space: string, isSelf = false) {
  return { sessionId, userId: `u-${sessionId}`, name: sessionId, species: 'rabbit' as const, colorId: 'snow', connected: true, emote: '' as const, action: '', space, furnitureAction: '' as const, furnitureId: '', furnitureSpot: 0, pet: '' as const, isSelf };
}

beforeEach(() => {
  vi.useFakeTimers();
  enterHome.mockClear();
  enterHouse.mockClear();
  buffers.clear();
  useHomeStore.getState().reset();
  useSpaceTransition.setState({ phase: 'idle' });
  useNetworkStore.setState({ status: 'connected', players: [player('me', '', true)], selfSessionId: 'me', selfSpace: '' });
  useUiStore.setState({ interactTarget: null, menuOpen: false, adminOpen: false, bagOpen: false });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('마을의 개인 집 입구', () => {
  it('입구 앞이면 "🏠 내 집에 들어가기" (PC: "E 키를 눌러 내 집에 들어가기"), 멀거나 뒤쪽이면 없다', () => {
    const step = doorstep(HOME_GATE);
    expect(findInteractable(step.x, step.z)).toEqual({ id: 'door:home', actionLabel: '🏠 내 집에 들어가기', keyboardLabel: 'E 키를 눌러 내 집에 들어가기' });
    const far = localToWorld(HOME_GATE.x, HOME_GATE.z, HOME_GATE.rotY, 0, 4);
    expect(findInteractable(far.x, far.z)?.id ?? null).not.toBe('door:home');
    const back = localToWorld(HOME_GATE.x, HOME_GATE.z, HOME_GATE.rotY, 0, -1);
    expect(findInteractable(back.x, back.z)?.id ?? null).not.toBe('door:home');
  });

  it('입구 앞에 친구가 있어도 입구가 먼저, 서버와 끊겼으면 보이지 않는다', () => {
    const step = doorstep(HOME_GATE);
    useNetworkStore.setState({ players: [player('me', '', true), player('friend', '')] });
    buffers.set('friend', { latest: { x: step.x + 0.1, z: step.z } });
    expect(findInteractable(step.x, step.z)?.id).toBe('door:home');
    useNetworkStore.setState({ status: 'offline' });
    expect(findInteractable(step.x, step.z)).toBeNull();
  });

  it('E(또는 모바일 상호작용 버튼) → 화면이 어두워진 뒤 집 id 없이 입장 요청 → 승인되면 내 집 공간으로', async () => {
    useUiStore.setState({ interactTarget: { id: 'door:home', actionLabel: '🏠 내 집에 들어가기' } });
    expect(interactWithCurrentTarget()).toBe(true);
    expect(useSpaceTransition.getState().phase).toBe('out');
    await vi.advanceTimersByTimeAsync(300);
    expect(enterHome).toHaveBeenCalledTimes(1);
    expect(enterHome).toHaveBeenCalledWith();
    expect(enterHouse).not.toHaveBeenCalled();
    // 전환 중 다시 눌러도 요청은 한 번
    expect(interactWithCurrentTarget()).toBe(false);
    useHomeStore.getState().receive({ ok: true, created: false, home: myHome });
    receiveSpaceResult({ ok: true, space: SPACE });
    useNetworkStore.setState({ selfSpace: SPACE, players: [player('me', SPACE, true)] });
    await vi.advanceTimersByTimeAsync(1000);
    expect(useSpaceTransition.getState().phase).toBe('idle');
    expect(enterHome).toHaveBeenCalledTimes(1);
  });
});

describe('개인 집 안 (클라이언트)', () => {
  it('받은 배치로 만든 실내가 등록되고: 출구에서 "마을로 나가기", 침대·소파 앞에서 눕기·앉기', () => {
    useHomeStore.getState().receive({ ok: true, created: false, home: myHome });
    const h = getHouseInterior(SPACE)!;
    expect(h).not.toBeNull();
    expect(h.furniture).toHaveLength(17);
    useNetworkStore.setState({ selfSpace: SPACE, players: [player('me', SPACE, true)] });
    expect(findInteractable(h.door.x, h.door.z - 0.6)?.id).toBe('door:exit');
    const bed = h.furniture.find((f) => f.kind === 'bed')!;
    const nearBed = { x: h.origin.x + bed.x + bed.width / 2 + 0.4, z: h.origin.z + bed.z };
    expect(findInteractable(nearBed.x, nearBed.z)?.id).toBe(`furniture:use:0:${bed.id}`);
    const sofa = h.furniture.find((f) => f.kind === 'sofa')!;
    const nearSofa = { x: h.origin.x + sofa.x + sofa.depth / 2 + 0.4, z: h.origin.z + sofa.z - 0.3 };
    expect(findInteractable(nearSofa.x, nearSofa.z)?.id).toMatch(new RegExp(`^furniture:use:\\d:${sofa.id}$`));
  });

  it('로그아웃·마을 이동(reset) 하면 실내 등록이 지워진다', () => {
    useHomeStore.getState().receive({ ok: true, created: false, home: myHome });
    expect(getHouseInterior(SPACE)).not.toBeNull();
    useHomeStore.getState().reset();
    expect(getHouseInterior(SPACE)).toBeNull();
  });
});
