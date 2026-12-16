import { describe, expect, it } from 'vitest';
import { TREASURE_CLAIM_RANGE, TREASURE_LIFETIME_MS, treasureDailyCap, type OwnedPet } from '@little-forest/shared';
import { liveTreasure, reachableTreasure, usePetTreasureStore } from './petTreasureStore';
import { petCareView } from './petCareModel';
import { usePetReactionStore } from './petReactionStore';

const spot = { spotId: 'a', x: 10, z: 10, expiresAt: 1000 + TREASURE_LIFETIME_MS };

describe('보물 반짝 표시 모델 (업데이트 19-B)', () => {
  it('만료 전에만 보이고, 손이 닿는 거리 안에서만 주울 수 있다', () => {
    expect(liveTreasure(spot, 1000)).toEqual(spot);
    expect(liveTreasure(spot, spot.expiresAt)).toBeNull();
    expect(liveTreasure(null, 0)).toBeNull();
    expect(reachableTreasure(spot, 10 + TREASURE_CLAIM_RANGE - 0.1, 10, 1000)).toEqual(spot);
    expect(reachableTreasure(spot, 10 + TREASURE_CLAIM_RANGE + 0.5, 10, 1000)).toBeNull();
    expect(reachableTreasure(spot, 10, 10, spot.expiresAt + 1)).toBeNull();
  });

  it('서버가 보낸 보물 자리만 받는다 (이상한 값은 버린다)', () => {
    const s = usePetTreasureStore.getState();
    s.reset();
    s.receive({ spotId: 'x', x: Number.NaN, z: 1, expiresAt: 5 });
    expect(usePetTreasureStore.getState().spot).toBeNull();
    s.receive({ spotId: 'x', x: 1, z: 2, expiresAt: 5 });
    expect(usePetTreasureStore.getState().spot).toEqual({ spotId: 'x', x: 1, z: 2, expiresAt: 5 });
    s.clear();
    expect(usePetTreasureStore.getState().spot).toBeNull();
  });
});

describe('돌봄 화면 계산 (19-B)', () => {
  const pet = (over: Partial<OwnedPet> = {}): OwnedPet => ({ kind: 'puppy', nickname: null, acquiredAt: '', affinity: 0, treatsToday: 0, touchToday: 0, playsToday: 4, digsToday: 2, ...over });
  it('오늘 줍기 n / ♥ 단계별 한도, 공놀이 점수', () => {
    expect(petCareView(pet())).toMatchObject({ digsToday: 2, digsMax: 3, playsToday: 4, playsMax: 10 });
    expect(petCareView(pet({ affinity: 300 })).digsMax).toBe(treasureDailyCap(5));
  });
});

describe('공놀이 반응 (19-B)', () => {
  it('seed 를 함께 받고, 모르는 반응은 여전히 무시한다', () => {
    const s = usePetReactionStore.getState();
    s.reset();
    s.receive({ ownerSessionId: 'o', kind: 'puppy', reaction: 'fetch', bySessionId: 'o', byName: '나', seed: 42 });
    expect(usePetReactionStore.getState().byOwner.o).toMatchObject({ reaction: 'fetch', seed: 42 });
    s.reset();
    s.receive({ ownerSessionId: 'o', kind: 'puppy', reaction: 'fireworks' as never, bySessionId: 'o', byName: '나' });
    expect(usePetReactionStore.getState().byOwner.o).toBeUndefined();
    s.receive({ ownerSessionId: 'o', kind: 'puppy', reaction: 'dig', bySessionId: 'o', byName: '나', seed: Number.NaN });
    expect(usePetReactionStore.getState().byOwner.o.seed).toBeUndefined();
  });
});
