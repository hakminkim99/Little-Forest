import { create } from 'zustand';
import type { EventResultEvent, VillageEventState } from '@little-forest/shared';
import { parseVillageEvent } from './eventModel';

/**
 * 업데이트 21-B: 지금 열린 마을 이벤트와 내 진행 — 서버가 나에게만 보낸 값(VILLAGE_EVENT)만 넣는다.
 * 방 상태(players 등)와 따로 둔다. 점수·단계를 여기서 계산하거나 바꾸지 않는다.
 * clockOffset = 서버 시각 − 내 시계: 남은 시간을 서버 시계 기준으로 보여 주려고.
 */
interface EventStoreState {
  event: VillageEventState | null;
  clockOffset: number;
  /** 단계 창이 열려 있는지 */
  panelOpen: boolean;
  /** 보상 받기를 눌러 서버 답을 기다리는 중 */
  claiming: boolean;
  setPanelOpen(open: boolean): void;
  setClaiming(on: boolean): void;
  receive(raw: unknown): boolean;
  receiveResult(result: EventResultEvent): void;
  reset(): void;
}

const INITIAL = { event: null as VillageEventState | null, clockOffset: 0, panelOpen: false, claiming: false };

export const useEventStore = create<EventStoreState>((set) => ({
  ...INITIAL,
  setPanelOpen: (panelOpen) => set({ panelOpen }),
  setClaiming: (claiming) => set({ claiming }),
  receive: (raw) => {
    const parsed = parseVillageEvent(raw);
    if (!parsed) return false;
    set((s) => ({
      event: parsed.state,
      clockOffset: parsed.serverNow - Date.now(),
      // 이벤트가 닫히면 창도 닫는다
      panelOpen: parsed.state ? s.panelOpen : false,
    }));
    return true;
  },
  receiveResult: () => set({ claiming: false }),
  reset: () => set({ ...INITIAL }),
}));

/** 서버 시계 기준 지금 */
export function serverNow(): number {
  return Date.now() + useEventStore.getState().clockOffset;
}
