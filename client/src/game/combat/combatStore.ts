import { create } from 'zustand';
import { NO_EQUIPMENT, type Equipment } from '@little-forest/shared';

/**
 * 업데이트 8-3B: 체력·마력 (서버가 정한 값, 방 상태에서 읽음). 맞을 때만 바뀌는 값이라 store 에 두되
 * 실제로 바뀌었을 때만 갱신한다 (villageConnection). 화면에는 모험의 숲 안에서만 보인다.
 */
export interface Vitals {
  hp: number;
  maxHp: number;
  mp: number;
  maxMp: number;
}

interface CombatState {
  /** 내 체력·마력 (입장 전 null) */
  self: Vitals | null;
  /** 다른 사람 체력 (sessionId → 값) — 머리 위 작은 HP 바 */
  others: Record<string, { hp: number; maxHp: number }>;
  /** 기절해서 깨어날 때까지 (performance.now 기준 시각, 기절 아니면 null) */
  faintUntil: number | null;
  setVitals(self: Vitals | null, others: Record<string, { hp: number; maxHp: number }>): void;
  setFaint(until: number | null): void;
  /** 업데이트 20-B: 숫돌 효과가 끝나는 시각 (performance.now 기준, 없으면 null). 서버가 보낸 남은 시간으로만 정한다 */
  buffUntil: number | null;
  setBuff(until: number | null): void;
  /** 업데이트 8-3C: 장비 등급 (sessionId → 칼·갑옷, 나 포함). 대장간에서 만들 때만 바뀐다 */
  gear: Record<string, Equipment>;
  setGear(gear: Record<string, Equipment>): void;
}

export const useCombatStore = create<CombatState>((set) => ({
  self: null,
  others: {},
  faintUntil: null,
  setVitals: (self, others) => set({ self, others }),
  setFaint: (faintUntil) => set({ faintUntil }),
  buffUntil: null,
  setBuff: (buffUntil) => set({ buffUntil }),
  gear: {},
  setGear: (gear) => set({ gear }),
}));

/** 이 사람의 장비 (모르면 맨손) */
export function useGear(sessionId: string | null): Equipment {
  return useCombatStore((s) => (sessionId ? s.gear[sessionId] : undefined) ?? NO_EQUIPMENT);
}

/** 내가 기절했는지 (HP 0) */
export function isSelfFainted(): boolean {
  const self = useCombatStore.getState().self;
  return !!self && self.hp <= 0;
}
