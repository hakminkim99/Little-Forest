import { create } from 'zustand';
import { isHomePlotId, isHomeSpace, type HomeFarmEvent, type HomePlot } from '@little-forest/shared';

/**
 * 업데이트 20-A: 지금 들어가 있는 집(내 집 또는 놀러 간 집)의 발코니 밭 — 서버가 그 집 안에 있는 사람에게만 보낸 값.
 * 방 상태(players 등)와 따로 둔다. 칸의 단계는 시간이 지나면 바뀌므로 저장하지 않고, 그릴 때마다 서버 시계 기준으로 계산한다
 * (clockOffset = 서버 시각 − 내 시계). 매 프레임 바뀌는 값은 아니라서 React 상태에 둬도 된다.
 */
interface HomeFarmState {
  /** 이 밭이 있는 집 공간 id (없으면 '') */
  space: string;
  balconyBuilt: boolean;
  plots: HomePlot[];
  clockOffset: number;
  receive(event: HomeFarmEvent): boolean;
  reset(): void;
}

const INITIAL = { space: '', balconyBuilt: false, plots: [] as HomePlot[], clockOffset: 0 };

/** 서버가 보낸 값을 한 번 더 걸러 쓴다 (칸 id·숫자 모양이 이상한 줄은 버린다) */
export function parseHomeFarm(raw: unknown): { space: string; balconyBuilt: boolean; plots: HomePlot[]; serverNow: number } | null {
  if (!raw || typeof raw !== 'object') return null;
  const e = raw as Partial<HomeFarmEvent>;
  if (typeof e.space !== 'string' || !isHomeSpace(e.space) || !Array.isArray(e.plots)) return null;
  const plots: HomePlot[] = [];
  for (const p of e.plots) {
    if (!p || !isHomePlotId(p.plotId) || typeof p.seedId !== 'string' || typeof p.cropId !== 'string') continue;
    if (!Number.isInteger(p.waterCount) || p.waterCount < 0 || p.waterCount > 2 || !Number.isFinite(p.wateredAt)) continue;
    plots.push({ plotId: p.plotId, seedId: p.seedId, cropId: p.cropId, waterCount: p.waterCount, wateredAt: p.wateredAt, ...(p.fertilized === true ? { fertilized: true } : {}) });
  }
  return { space: e.space, balconyBuilt: e.balconyBuilt === true, plots, serverNow: Number.isFinite(e.serverNow) ? (e.serverNow as number) : Date.now() };
}

export const useHomeFarmStore = create<HomeFarmState>()((set) => ({
  ...INITIAL,
  receive(event) {
    const parsed = parseHomeFarm(event);
    if (!parsed) return false;
    set({ space: parsed.space, balconyBuilt: parsed.balconyBuilt, plots: parsed.plots, clockOffset: Date.now() - parsed.serverNow });
    return true;
  },
  reset() {
    set({ ...INITIAL });
  },
}));
