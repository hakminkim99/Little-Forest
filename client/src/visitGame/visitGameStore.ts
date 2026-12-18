import { create } from 'zustand';
import type { RpsPick, VisitGameView } from '@little-forest/shared';
import { parseVisitGameEvent } from './visitGameModel';

/**
 * 업데이트 21-C: 지금 하고 있는 방문 놀이 — 서버가 나에게만 보낸 화면(VISIT_GAME)만 넣는다.
 * 방 상태(players 등)와 따로 둔다. 판정·눈·보상을 여기서 계산하지 않는다.
 * chosen = 이번 판에서 내가 고른 가위바위보 (내 화면에만 있다. 서버는 공개 전에 돌려보내지 않는다).
 */
interface VisitGameStoreState {
  view: VisitGameView | null;
  /** 서버 시각 − 내 시계 */
  clockOffset: number;
  chosen: RpsPick | null;
  /** 서버가 보낸 화면을 받는다. 'ended' 는 화면에 남기지 않고 문구를 돌려준다 (받지 못했으면 null) */
  receive(raw: unknown): { ended: string | null } | null;
  choose(pick: RpsPick): void;
  /** 창 닫기 (결과를 보고 난 뒤) */
  dismiss(): void;
  reset(): void;
}

const INITIAL = { view: null as VisitGameView | null, clockOffset: 0, chosen: null as RpsPick | null };

export const useVisitGameStore = create<VisitGameStoreState>((set) => ({
  ...INITIAL,
  receive: (raw) => {
    const parsed = parseVisitGameEvent(raw);
    if (!parsed) return null;
    const offset = parsed.serverNow - Date.now();
    if (parsed.view.phase === 'ended') {
      set({ view: null, chosen: null, clockOffset: offset });
      return { ended: parsed.view.message };
    }
    set((s) => ({
      view: parsed.view,
      clockOffset: offset,
      // 내 선택 표시는 "고른 뒤 상대를 기다리는 동안"에만 남긴다 (새 회차·결과·신청 화면에서는 비운다)
      chosen: parsed.view.phase === 'play' && parsed.view.myDone ? s.chosen : null,
    }));
    return { ended: null };
  },
  choose: (pick) => set((s) => (s.chosen === null ? { chosen: pick } : s)),
  dismiss: () => set({ view: null, chosen: null }),
  reset: () => set({ ...INITIAL }),
}));

/** 서버 시계 기준 지금 */
export function visitGameNow(): number {
  return Date.now() + useVisitGameStore.getState().clockOffset;
}
