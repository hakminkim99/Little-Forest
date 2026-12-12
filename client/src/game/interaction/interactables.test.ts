import { describe, expect, it, vi } from 'vitest';
import { GATHER_SPOTS, MINE, MINE_SPACE, getGatherSpot, NO_COIN_MESSAGE, PLAZA, VILLAGERS, WISH, isCircleBlocked, mineDoorstep } from '@little-forest/shared';

// 실제 서버 연결 대신 "말 걸기·채집 요청을 보냈는지"만 기록한다 (서버 검증은 server/src/rooms/activities.test.ts 에서 실제 서버로 확인)
const talk = vi.fn(() => true);
const gather = vi.fn(() => true);
const throwCoin = vi.fn(() => true);
vi.mock('../../net/villageConnection', () => ({ getVillageConnection: () => ({ talk, gather, throwCoin, buffers: new Map() }) }));
vi.mock('../../sound/soundscape', () => ({ playSfx: () => undefined }));
const memoryStorage = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), clear: () => m.clear(), key: () => null, length: 0 };
};
vi.stubGlobal('window', { location: { protocol: 'http:', hostname: 'localhost', origin: 'http://localhost' } });
vi.stubGlobal('sessionStorage', memoryStorage());
vi.stubGlobal('localStorage', memoryStorage());

const { findInteractable, interactWithCurrentTarget } = await import('./interactables');
const { useProgressStore } = await import('../../progress/progressStore');
const { useUiStore } = await import('../../store/uiStore');
const { useActivityStore, villagerShown } = await import('../../activity/activityStore');
const { useNetworkStore } = await import('../../net/networkStore');

useNetworkStore.setState({ status: 'connected', players: [], selfSpace: '' } as never);

/** (cx, cz) 에서 거리 r 쯤의 설 수 있는 자리 */
function standNear(cx: number, cz: number, r: number) {
  for (let a = 0; a < 32; a++) {
    const x = cx + Math.cos((a / 32) * Math.PI * 2) * r;
    const z = cz + Math.sin((a / 32) * Math.PI * 2) * r;
    if (!isCircleBlocked(x, z)) return { x, z };
  }
  throw new Error('설 자리가 없음');
}

describe('새 주민·땅 채집물 안내 버튼 (Stage 5-2)', () => {
  it('나루·보리 가까이 가면 "이야기하기", 멀면 안 보인다', () => {
    for (const [id, label] of [
      ['naru', '🐱 나루와 이야기하기'],
      ['bori', '🐿️ 보리와 이야기하기'],
    ] as const) {
      const v = VILLAGERS.find((d) => d.id === id)!;
      villagerShown.set(id, { x: v.home.x, z: v.home.z });
      const near = standNear(v.home.x, v.home.z, 1.2);
      expect(findInteractable(near.x, near.z)).toEqual({ id: `villager:${id}`, actionLabel: label });
      const far = findInteractable(v.home.x + 6, v.home.z);
      expect(far?.id ?? '').not.toBe(`villager:${id}`);
      villagerShown.delete(id);
    }
  });

  it('들꽃·버섯·나뭇가지 옆에서 각자의 버튼이 보이고, 누가 따 간 자리는 버튼이 사라진다', () => {
    for (const [kind, label] of [
      ['wildflower', '들꽃 따기'],
      ['mushroom', '버섯 따기'],
      ['branch', '나뭇가지 줍기'],
    ] as const) {
      const spot = GATHER_SPOTS.find((s) => s.kind === kind)!;
      const p = standNear(spot.x, spot.z, 0.6);
      expect(findInteractable(p.x, p.z)).toEqual({ id: `gather:${spot.id}`, actionLabel: label });
      useActivityStore.getState().setGatherDepleted(new Set([spot.id]));
      expect(findInteractable(p.x, p.z)?.id ?? '').not.toBe(`gather:${spot.id}`);
      useActivityStore.getState().setGatherDepleted(new Set());
    }
  });
});

describe('은색 동전과 분수 (업데이트 1)', () => {
  const setCoins = (n: number) =>
    useProgressStore.setState({ progress: { currency: 0, inventory: n ? [{ itemId: 'silver_coin', quantity: n }] : [], decorations: [], collection: [] } } as never);

  it('공용 집 안: 동전 옆에서 "동전 줍기", 누가 주우면 사라진다. 마을에서는 실내 동전이 안 잡힌다', () => {
    const coin = GATHER_SPOTS.find((s) => s.kind === 'silverCoin')!;
    useNetworkStore.setState({ selfSpace: coin.space } as never);
    expect(findInteractable(coin.x + 0.4, coin.z)).toEqual({ id: `gather:${coin.id}`, actionLabel: '동전 줍기 🪙' });
    useActivityStore.getState().setGatherDepleted(new Set([coin.id]));
    expect(findInteractable(coin.x + 0.4, coin.z)?.id ?? '').not.toBe(`gather:${coin.id}`);
    useActivityStore.getState().setGatherDepleted(new Set());
    // 다른 집이면 안 잡힌다
    useNetworkStore.setState({ selfSpace: coin.space === 'house-sky' ? 'house-peach' : 'house-sky' } as never);
    expect(findInteractable(coin.x + 0.4, coin.z)?.id ?? '').not.toBe(`gather:${coin.id}`);
    useNetworkStore.setState({ selfSpace: '' } as never);
    expect(findInteractable(coin.x + 0.4, coin.z)?.id ?? '').not.toBe(`gather:${coin.id}`);
  });

  it('분수 둘레에서 "은색 동전 던지기 🪙 (n개)", 멀면 안 보인다. 동전이 없으면 보내지 않고 안내한다', () => {
    const at = { x: PLAZA.x, z: PLAZA.z + (WISH.minDist + WISH.maxDist) / 2 };
    setCoins(2);
    expect(findInteractable(at.x, at.z)).toEqual({ id: 'wish:2', actionLabel: '은색 동전 던지기 🪙 (2개)' });
    expect(findInteractable(PLAZA.x, PLAZA.z + WISH.maxDist + 0.6)?.id ?? '').not.toMatch(/^wish:/);
    useUiStore.setState({ interactTarget: findInteractable(at.x, at.z) } as never);
    expect(interactWithCurrentTarget()).toBe(true);
    expect(throwCoin).toHaveBeenCalledTimes(1);
    setCoins(0);
    const empty = findInteractable(at.x, at.z)!;
    expect(empty).toEqual({ id: 'wish:0', actionLabel: '은색 동전 던지기 🪙 (0개)' });
    useUiStore.setState({ interactTarget: empty } as never);
    expect(interactWithCurrentTarget()).toBe(true);
    expect(throwCoin).toHaveBeenCalledTimes(1);
    expect(useUiStore.getState().message?.text).toBe(NO_COIN_MESSAGE);
  });
});

describe('광산 입구·출구 (업데이트 3-A)', () => {
  it('마을의 광산 입구 앞에서 "⛏️ 광산에 들어가기", 동굴 안 출구 앞에서 "마을로 나가기", 동굴 안쪽에서는 아무것도 없다', () => {
    useNetworkStore.setState({ selfSpace: '' } as never);
    const step = mineDoorstep(0.5);
    expect(findInteractable(step.x, step.z)).toMatchObject({ id: 'door:mine', actionLabel: '⛏️ 광산에 들어가기' });
    expect(findInteractable(step.x + 4, step.z + 4)?.id ?? '').not.toBe('door:mine');
    useNetworkStore.setState({ selfSpace: MINE_SPACE } as never);
    expect(findInteractable(MINE.exit.x, MINE.exit.z - 0.6)).toMatchObject({ id: 'door:mine-exit', actionLabel: '마을로 나가기' });
    expect(findInteractable(MINE.origin.x, MINE.origin.z - 5)).toBeNull();
    // 광산 안에서는 마을 입구 좌표에 서 있어도(있을 수 없지만) 마을 버튼이 나오지 않는다
    expect(findInteractable(step.x, step.z)?.id ?? '').not.toBe('door:mine');
    useNetworkStore.setState({ selfSpace: '' } as never);
  });
});

describe('광석 바위 (업데이트 3-B)', () => {
  it('광산 안 바위 옆에서 "○○ 캐기 ⛏️", 누가 캐면 사라진다. 마을에서는 광석 바위가 안 잡힌다', () => {
    const rock = getGatherSpot('ore-25')!; // 다이아바위
    const at = { x: rock.x + 1.1, z: rock.z };
    useNetworkStore.setState({ selfSpace: MINE_SPACE } as never);
    expect(findInteractable(at.x, at.z)).toEqual({ id: 'gather:ore-25', actionLabel: '다이아몬드 캐기 ⛏️' });
    useActivityStore.getState().setGatherDepleted(new Set(['ore-25']));
    expect(findInteractable(at.x, at.z)).toBeNull();
    useActivityStore.getState().setGatherDepleted(new Set());
    useNetworkStore.setState({ selfSpace: '' } as never);
    expect(findInteractable(at.x, at.z)?.id ?? '').not.toBe('gather:ore-25');
  });
});
