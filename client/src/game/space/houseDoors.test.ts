import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { doorstep, getBuilding, getHouseInterior, localToWorld } from '@little-forest/shared';

// 실제 서버 대신: 보낸 요청과 다른 플레이어 위치(보간 버퍼)만 흉내 낸다
// (서버 쪽 검사·공간 전환은 server/src/rooms/house.test.ts 에서 실제 서버로 확인)
const enterHouse = vi.fn(() => true);
const exitHouse = vi.fn(() => true);
const sendJump = vi.fn(() => true);
const buffers = new Map<string, { latest: { x: number; z: number } }>();
vi.mock('../../net/villageConnection', () => ({ getVillageConnection: () => ({ enterHouse, exitHouse, sendJump, buffers }) }));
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
const { runSpaceTransition, receiveSpaceResult, isSpaceTransitioning, useSpaceTransition } = await import('./spaceTransition');
const { tryLocalJump, localJump } = await import('../player/localJump');
const { cameraFocus } = await import('../camera/cameraFocus');
const { touchInput } = await import('../../input/touchInput');
const { useNetworkStore } = await import('../../net/networkStore');
const { useUiStore } = await import('../../store/uiStore');
const { useSocialStore } = await import('../../social/socialStore');

function player(sessionId: string, space: string, isSelf = false) {
  return { sessionId, userId: `u-${sessionId}`, name: sessionId, species: 'rabbit' as const, colorId: 'snow', connected: true, emote: '' as const, action: '', space, furnitureAction: '' as const, furnitureId: '', furnitureSpot: 0, pet: '' as const, isSelf };
}

beforeEach(() => {
  vi.useFakeTimers();
  enterHouse.mockClear();
  exitHouse.mockClear();
  sendJump.mockClear();
  buffers.clear();
  localJump.reset();
  cameraFocus.snapRequested = false;
  useSpaceTransition.setState({ phase: 'idle' });
  useNetworkStore.setState({ status: 'connected', players: [player('me', '', true)], selfSessionId: 'me', selfSpace: '' });
  useUiStore.setState({ interactTarget: null, menuOpen: false, adminOpen: false, bagOpen: false });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('현관문 상호작용 대상', () => {
  for (const id of ['house-sky', 'house-peach']) {
    it(`${id}: 문 앞이면 "집에 들어가기" (PC 는 "E 키를 눌러 집에 들어가기"), 멀어지면 사라진다`, () => {
      const b = getBuilding(id);
      const step = doorstep(b);
      expect(findInteractable(step.x, step.z)).toEqual({
        id: `door:enter:${id}`,
        actionLabel: '집에 들어가기',
        keyboardLabel: 'E 키를 눌러 집에 들어가기',
      });
      const far = localToWorld(b.x, b.z, b.rotY, 0, b.depth / 2 + 2);
      expect(findInteractable(far.x, far.z)?.id ?? null).not.toBe(`door:enter:${id}`);
    });
  }

  it('문 앞에 친구가 서 있어도 문이 먼저 선택된다', () => {
    const step = doorstep(getBuilding('house-sky'));
    useNetworkStore.setState({ players: [player('me', '', true), player('friend', '')] });
    buffers.set('friend', { latest: { x: step.x + 0.9, z: step.z } });
    expect(findInteractable(step.x, step.z)?.id).toBe('door:enter:house-sky');
    // 캐릭터끼리는 겹칠 수 있다: 친구가 바로 옆(문보다 가까이)에 있어도 문
    buffers.set('friend', { latest: { x: step.x + 0.1, z: step.z + 0.1 } });
    expect(findInteractable(step.x, step.z)?.id).toBe('door:enter:house-sky');
    // 문에서 멀어지면 친구 인사
    const b = getBuilding('house-sky');
    const away = localToWorld(b.x, b.z, b.rotY, 0, b.depth / 2 + 3);
    buffers.set('friend', { latest: { x: away.x + 0.9, z: away.z } });
    expect(findInteractable(away.x, away.z)?.id).toBe('player:friend');
  });

  it('서버와 연결되지 않았으면 들어가기를 보여 주지 않는다', () => {
    useNetworkStore.setState({ status: 'offline' });
    const step = doorstep(getBuilding('house-sky'));
    expect(findInteractable(step.x, step.z)).toBeNull();
  });

  it('집 안: 현관 앞에서만 "마을로 나가기", 같은 집 친구에게만 인사', () => {
    const sky = getHouseInterior('house-sky')!;
    useNetworkStore.setState({ selfSpace: 'house-sky', players: [player('me', 'house-sky', true)] });
    expect(findInteractable(sky.door.x, sky.door.z - 0.6)).toEqual({
      id: 'door:exit',
      actionLabel: '마을로 나가기',
      keyboardLabel: 'E 키를 눌러 마을로 나가기',
    });
    expect(findInteractable(sky.spawn.x, sky.spawn.z)).toBeNull();
    // 마을에 있는 사람이 (좌표상) 가까이 있어도 인사 대상이 아니다
    useNetworkStore.setState({ players: [player('me', 'house-sky', true), player('outside', ''), player('inside', 'house-sky')] });
    buffers.set('outside', { latest: { x: sky.spawn.x + 0.8, z: sky.spawn.z } });
    expect(findInteractable(sky.spawn.x, sky.spawn.z)).toBeNull();
    buffers.set('inside', { latest: { x: sky.spawn.x - 1, z: sky.spawn.z } });
    expect(findInteractable(sky.spawn.x, sky.spawn.z)?.id).toBe('player:inside');
    // 현관 앞에서는 바로 옆 친구보다 나가기가 먼저
    buffers.set('inside', { latest: { x: sky.door.x + 0.1, z: sky.door.z - 0.6 } });
    expect(findInteractable(sky.door.x, sky.door.z - 0.6)?.id).toBe('door:exit');
  });
});

describe('화면 전환', () => {
  it('E(문) → 어두워진 뒤 요청 → 승인·새 공간 도착 → 카메라 맞춤 → 밝아짐. 전환 중에는 E·점프를 받지 않는다', async () => {
    const touchReset = vi.spyOn(touchInput, 'reset');
    useUiStore.setState({ interactTarget: { id: 'door:enter:house-sky', actionLabel: '집에 들어가기' } });
    expect(interactWithCurrentTarget()).toBe(true);
    expect(useSpaceTransition.getState().phase).toBe('out');
    expect(touchReset).toHaveBeenCalled();
    // 어두워지는 동안에는 아직 요청을 보내지 않는다
    expect(enterHouse).not.toHaveBeenCalled();
    // 전환 중: E·점프 무시
    expect(interactWithCurrentTarget()).toBe(false);
    expect(tryLocalJump()).toBe(false);
    await vi.advanceTimersByTimeAsync(260);
    expect(enterHouse).toHaveBeenCalledWith('house-sky');
    expect(useSpaceTransition.getState().phase).toBe('waiting');
    // 서버 승인 + 방 상태 도착
    receiveSpaceResult({ ok: true, space: 'house-sky' });
    useNetworkStore.setState({ selfSpace: 'house-sky' });
    await vi.advanceTimersByTimeAsync(100);
    expect(cameraFocus.snapRequested).toBe(true);
    expect(useSpaceTransition.getState().phase).toBe('in');
    await vi.advanceTimersByTimeAsync(400);
    expect(isSpaceTransitioning()).toBe(false);
    expect(enterHouse).toHaveBeenCalledTimes(1);
    // 끝나면 다시 점프 가능
    expect(tryLocalJump()).toBe(true);
  });

  it('서버가 거절하면 공간은 그대로, 이유를 알려 주고 화면을 다시 밝힌다', async () => {
    const toast = vi.spyOn(useSocialStore.getState(), 'toast');
    const done = runSpaceTransition(() => true);
    await vi.advanceTimersByTimeAsync(260);
    receiveSpaceResult({ ok: false, space: '', reason: '현관문에 조금 더 가까이 가 주세요.' });
    await vi.advanceTimersByTimeAsync(400);
    expect(await done).toBe(false);
    expect(toast).toHaveBeenCalledWith('현관문에 조금 더 가까이 가 주세요.', 'warn');
    expect(useNetworkStore.getState().selfSpace).toBe('');
    expect(cameraFocus.snapRequested).toBe(false);
    expect(isSpaceTransitioning()).toBe(false);
  });

  it('서버 응답이 없으면 기다리다가 그대로 돌아온다', async () => {
    const done = runSpaceTransition(() => true);
    await vi.advanceTimersByTimeAsync(5000);
    expect(await done).toBe(false);
    expect(isSpaceTransitioning()).toBe(false);
    expect(useNetworkStore.getState().selfSpace).toBe('');
  });

  it('연결이 없어 보내지 못하면 바로 돌아오고, 전환 중 두 번째 요청은 무시된다', async () => {
    const first = runSpaceTransition(() => false);
    expect(await runSpaceTransition(() => true)).toBe(false);
    await vi.advanceTimersByTimeAsync(700);
    expect(await first).toBe(false);
    expect(isSpaceTransitioning()).toBe(false);
  });

  it('집 안에서 E(문) → 나가기 요청', async () => {
    useNetworkStore.setState({ selfSpace: 'house-sky' });
    useUiStore.setState({ interactTarget: { id: 'door:exit', actionLabel: '마을로 나가기' } });
    expect(interactWithCurrentTarget()).toBe(true);
    await vi.advanceTimersByTimeAsync(260);
    expect(exitHouse).toHaveBeenCalledTimes(1);
    receiveSpaceResult({ ok: true, space: '' });
    useNetworkStore.setState({ selfSpace: '' });
    await vi.advanceTimersByTimeAsync(600);
    expect(isSpaceTransitioning()).toBe(false);
  });
});
