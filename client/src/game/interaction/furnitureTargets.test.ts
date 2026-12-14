import { beforeEach, describe, expect, it, vi } from 'vitest';
import { findFurnitureSpot, getHouseInterior } from '@little-forest/shared';

// 실제 서버 대신: 보낸 요청과 다른 플레이어 위치(보간 버퍼)만 흉내 낸다
// (서버 검사·자리 예약은 server/src/rooms/systems/furnitureSystem.test.ts 와 house.test.ts 에서 실제로 확인)
const useFurniture = vi.fn(() => true);
const leaveFurniture = vi.fn(() => true);
const sendJump = vi.fn(() => true);
const buffers = new Map<string, { latest: { x: number; z: number } }>();
vi.mock('../../net/villageConnection', () => ({ getVillageConnection: () => ({ useFurniture, leaveFurniture, sendJump, buffers }) }));
vi.mock('../../sound/soundscape', () => ({ playSfx: () => undefined }));
const memoryStorage = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), clear: () => m.clear(), key: () => null, length: 0 };
};
vi.stubGlobal('window', { location: { protocol: 'http:', hostname: 'localhost', origin: 'http://localhost' } });
vi.stubGlobal('sessionStorage', memoryStorage());
vi.stubGlobal('localStorage', memoryStorage());

const { findInteractable, interactWithCurrentTarget } = await import('./interactables');
const { furnitureTarget, parseFurnitureTarget, STAND_TARGET } = await import('./furnitureTargets');
const { clearFurniturePending } = await import('./furniturePending');
const { tryLocalJump, localJump } = await import('../player/localJump');
const { useNetworkStore } = await import('../../net/networkStore');
const { useUiStore } = await import('../../store/uiStore');
const { useSocialStore } = await import('../../social/socialStore');

type Use = '' | 'sit' | 'lie';
function player(sessionId: string, space: string, isSelf = false, furnitureAction: Use = '', furnitureId = '', furnitureSpot = 0) {
  return { sessionId, userId: `u-${sessionId}`, name: sessionId, species: 'rabbit' as const, colorId: 'snow', connected: true, emote: '' as const, action: '', space, furnitureAction, furnitureId, furnitureSpot, pet: '' as const, isSelf };
}

const stand = (houseId: string, furnitureId: string, index = 0) => findFurnitureSpot(houseId, furnitureId, index)!.stand;

beforeEach(() => {
  useFurniture.mockClear();
  leaveFurniture.mockClear();
  sendJump.mockClear();
  buffers.clear();
  localJump.reset();
  clearFurniturePending();
  useNetworkStore.setState({ status: 'connected', players: [player('me', 'house-sky', true)], selfSpace: 'house-sky', selfSessionId: 'me' });
  useUiStore.setState({ interactTarget: null, menuOpen: false, adminOpen: false, bagOpen: false });
});

describe('가구 안내 문구', () => {
  it('침대 옆: "눕기" / "E 키를 눌러 침대에 눕기"', () => {
    const s = stand('house-sky', 'house-sky:bed');
    expect(findInteractable(s.x, s.z)).toEqual({ id: 'furniture:use:0:house-sky:bed', actionLabel: '눕기', keyboardLabel: 'E 키를 눌러 침대에 눕기' });
  });

  it('소파 앞: "앉기" / "E 키를 눌러 소파에 앉기", 내 쪽에 가까운 자리', () => {
    for (const index of [0, 1]) {
      const s = stand('house-sky', 'house-sky:sofa', index);
      expect(findInteractable(s.x, s.z)).toEqual({ id: `furniture:use:${index}:house-sky:sofa`, actionLabel: '앉기', keyboardLabel: 'E 키를 눌러 소파에 앉기' });
    }
  });

  it('의자 뒤: "앉기" / "E 키를 눌러 의자에 앉기" (두 집 모두)', () => {
    for (const houseId of ['house-sky', 'house-peach']) {
      useNetworkStore.setState({ selfSpace: houseId, players: [player('me', houseId, true)] });
      for (const chair of getHouseInterior(houseId)!.furniture.filter((p) => p.kind === 'chair')) {
        const s = stand(houseId, chair.id);
        expect(findInteractable(s.x, s.z), chair.id).toMatchObject({ id: `furniture:use:0:${chair.id}`, actionLabel: '앉기', keyboardLabel: 'E 키를 눌러 의자에 앉기' });
      }
    }
  });

  it('소파 한 자리가 차 있으면 빈자리, 다 차 있으면 "이미 사용 중이에요"', () => {
    const s = stand('house-sky', 'house-sky:sofa', 0);
    useNetworkStore.setState({ players: [player('me', 'house-sky', true), player('a', 'house-sky', false, 'sit', 'house-sky:sofa', 0)] });
    buffers.set('a', { latest: { x: 0, z: 0 } }); // 멀리 (인사 대상 아님)
    expect(findInteractable(s.x, s.z)?.id).toBe('furniture:use:1:house-sky:sofa');
    useNetworkStore.setState({
      players: [player('me', 'house-sky', true), player('a', 'house-sky', false, 'sit', 'house-sky:sofa', 0), player('b', 'house-sky', false, 'sit', 'house-sky:sofa', 1)],
    });
    buffers.set('b', { latest: { x: 0, z: 0 } });
    expect(findInteractable(s.x, s.z)).toEqual({ id: 'furniture:busy:house-sky:sofa', actionLabel: '이미 사용 중이에요', keyboardLabel: '이미 사용 중이에요' });
  });

  it('다른 공간(다른 집·마을)에서 같은 이름 자리를 쓰는 사람은 자리를 차지하지 않는다', () => {
    const s = stand('house-sky', 'house-sky:bed');
    useNetworkStore.setState({ players: [player('me', 'house-sky', true), player('x', 'house-peach', false, 'lie', 'house-sky:bed', 0)] });
    expect(findInteractable(s.x, s.z)?.id).toBe('furniture:use:0:house-sky:bed');
  });

  it('앉거나 누워 있으면 어디서든 "일어나기"만 (문 앞이어도)', () => {
    const sky = getHouseInterior('house-sky')!;
    useNetworkStore.setState({ players: [player('me', 'house-sky', true, 'lie', 'house-sky:bed', 0)] });
    expect(findInteractable(sky.door.x, sky.door.z - 0.6)).toEqual(STAND_TARGET);
    expect(STAND_TARGET).toMatchObject({ actionLabel: '일어나기', keyboardLabel: 'E 키를 눌러 일어나기' });
  });

  it('현관 앞에서는 나가기가 먼저, 아무 가구 근처도 아니면 null, 연결이 끊기면 가구 안내 없음', () => {
    const sky = getHouseInterior('house-sky')!;
    expect(findInteractable(sky.door.x, sky.door.z - 0.6)?.id).toBe('door:exit');
    expect(findInteractable(sky.spawn.x, sky.spawn.z)).toBeNull();
    useNetworkStore.setState({ status: 'offline' });
    const s = stand('house-sky', 'house-sky:bed');
    expect(findInteractable(s.x, s.z)).toBeNull();
  });

  it('마을에서는 가구 안내가 나오지 않는다', () => {
    useNetworkStore.setState({ selfSpace: '', players: [player('me', '', true)] });
    const s = stand('house-sky', 'house-sky:bed');
    expect(findInteractable(s.x, s.z)?.id ?? '').not.toMatch(/^furniture:/);
  });

  it('책상·식탁 앞만 있는 곳에는 가구 안내가 없다', () => {
    const h = getHouseInterior('house-sky')!;
    expect(furnitureTarget('house-sky', h.spawn.x, h.spawn.z, [])).toBeNull();
  });
});

describe('E 키·모바일 버튼 → 서버 요청', () => {
  it('앉기 대상이면 그 가구·자리로 요청, 답을 기다리는 동안 다시 눌러도 한 번만 보낸다', () => {
    useUiStore.setState({ interactTarget: { id: 'furniture:use:1:house-sky:sofa', actionLabel: '앉기' } });
    expect(interactWithCurrentTarget()).toBe(true);
    expect(interactWithCurrentTarget()).toBe(true);
    expect(useFurniture).toHaveBeenCalledTimes(1);
    expect(useFurniture).toHaveBeenCalledWith('house-sky:sofa', 1);
  });

  it('일어나기 대상이면 일어나기 요청', () => {
    useUiStore.setState({ interactTarget: STAND_TARGET });
    expect(interactWithCurrentTarget()).toBe(true);
    expect(leaveFurniture).toHaveBeenCalledTimes(1);
    expect(useFurniture).not.toHaveBeenCalled();
  });

  it('사용 중 대상이면 요청 없이 안내만', () => {
    const toast = vi.spyOn(useSocialStore.getState(), 'toast');
    useUiStore.setState({ interactTarget: { id: 'furniture:busy:house-sky:bed', actionLabel: '이미 사용 중이에요' } });
    expect(interactWithCurrentTarget()).toBe(true);
    expect(useFurniture).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith('이미 사용 중이에요. 다른 자리를 찾아보세요.', 'info');
  });

  it('id 해석: 가구 id 안의 ":" 도 그대로 살린다, 엉뚱한 id 는 null', () => {
    expect(parseFurnitureTarget('furniture:use:0:house-peach:chair-2')).toEqual({ kind: 'use', spot: 0, furnitureId: 'house-peach:chair-2' });
    expect(parseFurnitureTarget('furniture:stand')).toEqual({ kind: 'stand' });
    expect(parseFurnitureTarget('furniture:busy:house-sky:bed')).toEqual({ kind: 'busy' });
    expect(parseFurnitureTarget('furniture:use:x:bed')).toBeNull();
    expect(parseFurnitureTarget('door:exit')).toBeNull();
  });
});

describe('앉아 있는 동안 점프 막기 (클라)', () => {
  it('앉아 있으면 점프 요청을 보내지 않고, 일어나면 다시 된다', () => {
    useNetworkStore.setState({ players: [player('me', 'house-sky', true, 'sit', 'house-sky:sofa', 0)] });
    expect(tryLocalJump()).toBe(false);
    expect(sendJump).not.toHaveBeenCalled();
    useNetworkStore.setState({ players: [player('me', 'house-sky', true)] });
    expect(tryLocalJump()).toBe(true);
    expect(sendJump).toHaveBeenCalledTimes(1);
  });
});
