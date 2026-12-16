import { create } from 'zustand';
import { TREASURE_CLAIM_RANGE, type PetTreasureEvent } from '@little-forest/shared';

/**
 * 업데이트 19-B: 내 반려동물이 찾은 보물 자리 (서버가 보낸 것 그대로, 한 번에 하나).
 * 줍을 수 있는지(내 것인지·만료·거리)는 서버가 다시 확인한다. 여기서는 보여 주고 "주울래요" 만 보낸다.
 */
export interface TreasureSpot {
  spotId: string;
  x: number;
  z: number;
  /** epoch ms */
  expiresAt: number;
}

interface TreasureState {
  spot: TreasureSpot | null;
  receive: (e: PetTreasureEvent) => void;
  clear: () => void;
  reset: () => void;
}

export const usePetTreasureStore = create<TreasureState>((set) => ({
  spot: null,
  receive: (e) => {
    if (typeof e.spotId !== 'string' || ![e.x, e.z, e.expiresAt].every((n) => typeof n === 'number' && Number.isFinite(n))) return;
    set({ spot: { spotId: e.spotId, x: e.x, z: e.z, expiresAt: e.expiresAt } });
  },
  clear: () => set({ spot: null }),
  reset: () => set({ spot: null }),
}));

/** 지금 (now) 아직 주울 수 있는 보물이면 그것, 아니면 null */
export function liveTreasure(spot: TreasureSpot | null, now: number): TreasureSpot | null {
  return spot && now < spot.expiresAt ? spot : null;
}

/** 이 자리에서 손이 닿는 보물 (화면 기준. 서버가 거리를 다시 확인한다) */
export function reachableTreasure(spot: TreasureSpot | null, x: number, z: number, now: number): TreasureSpot | null {
  const live = liveTreasure(spot, now);
  return live && Math.hypot(x - live.x, z - live.z) <= TREASURE_CLAIM_RANGE ? live : null;
}
