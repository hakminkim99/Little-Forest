import { describe, expect, it, vi } from 'vitest';
import { ADVENTURE, ADVENTURE_GATE, ADVENTURE_SPACE, adventureDoorstep, GATHER_SPOTS, MINE, MINE_SPACE, getGatherSpot, NO_COIN_MESSAGE, PLAZA, POND, VILLAGERS, WISH, canFishFrom, isCircleBlocked, mineDoorstep, MINE2, MINE2_SPACE, minePortalPoint, minePortalReturnPose, SHOP_INTERIOR, SHOP_SPACE, SHOP_KEEPER_ID, houseDoorPoint } from '@little-forest/shared';

// 실제 서버 연결 대신 "말 걸기·채집 요청을 보냈는지"만 기록한다 (서버 검증은 server/src/rooms/activities.test.ts 에서 실제 서버로 확인)
const talk = vi.fn(() => true);
const gather = vi.fn(() => true);
const throwCoin = vi.fn(() => true);
const petInteract = vi.fn((_s: string) => true);
vi.mock('../../net/villageConnection', () => ({ getVillageConnection: () => ({ talk, gather, throwCoin, petInteract, buffers: new Map() }) }));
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
const { petPoses } = await import('../pets/ownerPoses');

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

  it('업데이트 24-C: 던진 뒤 1분 동안은 "🪙 0:42 기다리는 중…", 누르면 보내지 않고 남은 시간 안내. 시간이 지나면 다시 던지기', () => {
    const at = { x: PLAZA.x, z: PLAZA.z + (WISH.minDist + WISH.maxDist) / 2 };
    setCoins(3);
    const sent = throwCoin.mock.calls.length;
    // 던지기 성공 결과가 오면 1분 대기
    useActivityStore.getState().receiveResult({ kind: 'wish', ok: true, message: '소원', newEntries: [] } as never);
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 18_000);
    try {
      const waiting = findInteractable(at.x, at.z)!;
      expect(waiting).toEqual({ id: 'wish:wait:0:42', actionLabel: '🪙 0:42 기다리는 중…' });
      useUiStore.setState({ interactTarget: waiting } as never);
      expect(interactWithCurrentTarget()).toBe(true);
      expect(throwCoin.mock.calls.length).toBe(sent);
      expect(useUiStore.getState().message?.text).toContain('0:42 남음');
      // 서버가 남은 시간을 알려 주면 그 값으로
      useActivityStore.getState().setWishWait(5_000);
      expect(findInteractable(at.x, at.z)?.actionLabel).toBe('🪙 0:05 기다리는 중…');
      clock.mockReturnValue(now + 18_000 + 5_001);
      expect(findInteractable(at.x, at.z)).toEqual({ id: 'wish:3', actionLabel: '은색 동전 던지기 🪙 (3개)' });
    } finally {
      clock.mockRestore();
      useActivityStore.setState({ wishReadyAt: 0 });
    }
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

describe('모험의 숲 입구·출구 (업데이트 8-3A)', () => {
  it('마을 아치 앞에서 "⚔️ 모험의 숲에 들어가기", 숲 안 출구 앞에서 "마을로 나가기", 숲 한가운데서는 아무것도 없다', () => {
    useNetworkStore.setState({ selfSpace: '' } as never);
    const step = adventureDoorstep(0.6);
    expect(findInteractable(step.x, step.z)).toMatchObject({ id: 'door:adventure', actionLabel: '⚔️ 모험의 숲에 들어가기' });
    expect(findInteractable(ADVENTURE_GATE.x, ADVENTURE_GATE.z)?.id).toBe('door:adventure');
    // 아치 뒤(숲 쪽)에서는 버튼이 없다
    const back = adventureDoorstep(-1.4);
    expect(findInteractable(back.x, back.z)?.id ?? '').not.toBe('door:adventure');
    useNetworkStore.setState({ selfSpace: ADVENTURE_SPACE } as never);
    expect(findInteractable(ADVENTURE.exit.x, ADVENTURE.exit.z - 0.6)).toMatchObject({ id: 'door:adventure-exit', actionLabel: '마을로 나가기' });
    expect(findInteractable(ADVENTURE.origin.x, ADVENTURE.origin.z)).toBeNull();
    // 숲 안에서는 마을 입구 좌표여도 마을 버튼이 나오지 않는다
    expect(findInteractable(step.x, step.z)?.id ?? '').not.toBe('door:adventure');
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

describe('깊은 광산 포탈 (업데이트 24-B)', () => {
  it('1층 포탈 앞에서 "💎 깊은 광산으로", 깊은 광산 출구 앞에서 "광산으로 돌아가기", 깊은 광산 다이아 바위 옆에서 캐기', () => {
    const p = minePortalPoint();
    useNetworkStore.setState({ selfSpace: MINE_SPACE } as never);
    expect(findInteractable(p.x, p.z)).toMatchObject({ id: 'door:deep-mine', actionLabel: '💎 깊은 광산으로' });
    // 돌아왔을 때 서는 자리에서는 포탈 버튼이 아니다 (바로 다시 들어가지 않게)
    const back = minePortalReturnPose();
    expect(findInteractable(back.x, back.z)?.id ?? '').not.toBe('door:deep-mine');
    // 마을에서는 같은 좌표여도 포탈이 없다
    useNetworkStore.setState({ selfSpace: '' } as never);
    expect(findInteractable(p.x, p.z)?.id ?? '').not.toBe('door:deep-mine');

    useNetworkStore.setState({ selfSpace: MINE2_SPACE } as never);
    expect(findInteractable(MINE2.exit.x, MINE2.exit.z - 0.6)).toMatchObject({ id: 'door:deep-mine-exit', actionLabel: '광산으로 돌아가기' });
    const rock = getGatherSpot('ore2-9')!;
    expect(findInteractable(rock.x + 1.1, rock.z)).toEqual({ id: 'gather:ore2-9', actionLabel: '다이아몬드 캐기 ⛏️' });
    // 1층에서는 깊은 광산 바위가 안 잡힌다
    useNetworkStore.setState({ selfSpace: MINE_SPACE } as never);
    expect(findInteractable(rock.x + 1.1, rock.z)?.id ?? '').not.toBe('gather:ore2-9');
    useNetworkStore.setState({ selfSpace: '' } as never);
  });
});

describe('포근이네 상점 (업데이트 25-C)', () => {
  it('작은 상점 문 앞에서 "🛒 상점에 들어가기", 상점 안 계산대 앞에서 포근이와 이야기, 현관 앞에서 마을로 나가기', () => {
    const b = SHOP_INTERIOR.building;
    const door = houseDoorPoint(b);
    useNetworkStore.setState({ selfSpace: '' } as never);
    expect(findInteractable(door.x + Math.sin(b.rotY) * 0.5, door.z + Math.cos(b.rotY) * 0.5)).toMatchObject({ id: `door:enter:${SHOP_SPACE}`, actionLabel: '🛒 상점에 들어가기' });

    // 포근이는 상점 안 계산대 뒤 (서버가 보낸 위치)
    const keeper = VILLAGERS.find((v) => v.id === SHOP_KEEPER_ID)!.home;
    villagerShown.set(SHOP_KEEPER_ID, { x: keeper.x, z: keeper.z, rotY: 0 } as never);
    // 마을의 같은 좌표·예전 자리에서는 포근이 버튼이 없다
    expect(findInteractable(keeper.x, keeper.z + 1.9)?.id ?? '').not.toBe(`villager:${SHOP_KEEPER_ID}`);
    expect(findInteractable(10, 9.3)?.id ?? '').not.toBe(`villager:${SHOP_KEEPER_ID}`);

    useNetworkStore.setState({ selfSpace: SHOP_SPACE } as never);
    expect(findInteractable(keeper.x, keeper.z + 1.9)).toMatchObject({ id: `villager:${SHOP_KEEPER_ID}`, actionLabel: '🦝 포근이와 이야기하기' });
    expect(findInteractable(SHOP_INTERIOR.door.x, SHOP_INTERIOR.door.z - 0.5)).toMatchObject({ id: 'door:exit', actionLabel: '마을로 나가기' });
    villagerShown.delete(SHOP_KEEPER_ID);
    useNetworkStore.setState({ selfSpace: '' } as never);
  });
});

describe('반려동물 쓰다듬기 (업데이트 6-1C)', () => {
  const me = (x: number, z: number, space = '') => ({
    sessionId: 'me', userId: 'u-me', name: '나', species: 'bear', colorId: 'cocoa', connected: true, emote: '', action: '',
    space, furnitureAction: '', furnitureId: '', furnitureSpot: 0, pet: 'puppy', isSelf: true, _x: x, _z: z,
  });
  const friend = (space = '') => ({
    sessionId: 'friend', userId: 'u-f', name: '숲지기', species: 'rabbit', colorId: 'snow', connected: true, emote: '', action: '',
    space, furnitureAction: '', furnitureId: '', furnitureSpot: 0, pet: 'chick', isSelf: false,
  });
  /** (x, z) 에 서 있고, 내 반려동물이 바로 옆 (0.8) 에 있다 */
  function withMyPet(x: number, z: number, space = '') {
    useNetworkStore.setState({ status: 'connected', players: [me(x, z, space)], selfSpace: space } as never);
    petPoses.clear();
    petPoses.set('me', { x: x + 0.8, z });
  }

  it('다른 대상이 없으면 내 반려동물 "🐶 강아지 쓰다듬기", 친구 반려동물은 주인 이름과 함께. E 로 주인 id 만 보낸다', () => {
    // 아무 대상도 없는 빈 자리 찾기
    useNetworkStore.setState({ status: 'connected', players: [], selfSpace: '' } as never);
    let p: { x: number; z: number } | null = null;
    for (let gx = -20; gx <= 20 && !p; gx += 1.5) {
      for (let gz = -20; gz <= 20 && !p; gz += 1.5) {
        if (!isCircleBlocked(gx, gz) && findInteractable(gx, gz) === null && findInteractable(gx, gz + 3) === null) p = { x: gx, z: gz };
      }
    }
    if (!p) throw new Error('빈 자리가 없음');
    withMyPet(p.x, p.z);
    expect(findInteractable(p.x, p.z)).toEqual({ id: 'pet:me', actionLabel: '🐶 강아지 쓰다듬기' });
    // 멀면 없음
    petPoses.set('me', { x: p.x + 3, z: p.z });
    expect(findInteractable(p.x, p.z)).toBeNull();
    // 친구 반려동물
    useNetworkStore.setState({ players: [me(p.x, p.z), friend()] } as never);
    petPoses.set('friend', { x: p.x, z: p.z + 0.5 });
    const t = findInteractable(p.x, p.z)!;
    expect(t.actionLabel).toBe('숲지기의 🐥 병아리 쓰다듬기');
    useUiStore.setState({ interactTarget: t } as never);
    expect(interactWithCurrentTarget()).toBe(true);
    expect(petInteract).toHaveBeenLastCalledWith('friend');
    // 다른 공간(집 안)의 반려동물은 잡히지 않는다
    useNetworkStore.setState({ players: [me(p.x, p.z), friend('house-sky')] } as never);
    expect(findInteractable(p.x, p.z)?.id ?? '').not.toBe('pet:friend');
    petPoses.clear();
  });

  it('반려동물은 주민 대화·채집·분수·낚시·광산 출구를 가로막지 않는다', () => {
    // 주민
    const v = VILLAGERS[0];
    villagerShown.set(v.id, { x: v.home.x, z: v.home.z });
    const nearV = standNear(v.home.x, v.home.z, 1.2);
    withMyPet(nearV.x, nearV.z);
    petPoses.set('me', { x: nearV.x + 0.1, z: nearV.z }); // 주민보다 훨씬 가까워도
    expect(findInteractable(nearV.x, nearV.z)?.id).toBe(`villager:${v.id}`);
    villagerShown.delete(v.id);

    // 채집물
    const spot = GATHER_SPOTS.find((s) => s.kind === 'mushroom')!;
    const nearS = standNear(spot.x, spot.z, 0.6);
    withMyPet(nearS.x, nearS.z);
    expect(findInteractable(nearS.x, nearS.z)?.id).toBe(`gather:${spot.id}`);

    // 분수
    const at = { x: PLAZA.x, z: PLAZA.z + (WISH.minDist + WISH.maxDist) / 2 };
    withMyPet(at.x, at.z);
    expect(findInteractable(at.x, at.z)?.id ?? '').toMatch(/^wish:/);

    // 낚시 (연못가)
    let bank: { x: number; z: number } | null = null;
    for (let a = 0; a < 64 && !bank; a++) {
      const x = POND.x + Math.cos((a / 64) * Math.PI * 2) * (POND.waterRadius + 0.5);
      const z = POND.z + Math.sin((a / 64) * Math.PI * 2) * (POND.waterRadius + 0.5);
      if (canFishFrom(x, z) && !isCircleBlocked(x, z)) bank = { x, z };
    }
    expect(bank).not.toBeNull();
    withMyPet(bank!.x, bank!.z);
    const fish = findInteractable(bank!.x, bank!.z);
    expect(fish?.id.startsWith('pet:')).toBe(false);

    // 광산 출구 (동굴 안)
    const exit = { x: MINE.exit.x, z: MINE.exit.z - 0.6 };
    withMyPet(exit.x, exit.z, MINE_SPACE);
    expect(findInteractable(exit.x, exit.z)?.id).toBe('door:mine-exit');
    // 광산 안 빈 곳에서는 반려동물
    const inside = { x: MINE.origin.x, z: MINE.origin.z - 5 };
    withMyPet(inside.x, inside.z, MINE_SPACE);
    expect(findInteractable(inside.x, inside.z)?.id).toBe('pet:me');
    petPoses.clear();
    useNetworkStore.setState({ status: 'connected', players: [], selfSpace: '' } as never);
  });
});
