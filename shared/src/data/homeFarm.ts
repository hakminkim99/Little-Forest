/**
 * 집 발코니 개인 밭 규칙 (업데이트 20-A) — 서버와 클라이언트가 같이 쓴다.
 *
 * - 작물·씨앗·보상표·"물 두 번" 단계는 마을 텃밭(activities.ts)의 것을 그대로 쓴다 (GARDEN_CROPS · plotStage · harvestReward).
 * - 마을 텃밭과 다른 점: 내 집 발코니 6칸, 집 주인만 심고 거두고, 성장 시간은 서버(DB) 시각 기준이라 접속하지 않아도 흐른다.
 *   시들거나 썩지 않고, 다 자란 채로 기다린다.
 * - 칸 상태는 DB(home_plots)에 저장된다. 여기서는 규칙·좌표·단계 계산만.
 */
import { BALCONY, BALCONY_ROOM } from '../world/balcony';
import { HOME_ORIGIN } from '../world/personalHome';
import type { Vec2 } from '../math';
import { GARDEN_REACH, plotNeedsWater, plotStage, type PlotStage } from './activities';
import { cropGrowMs } from './crops';

/** 발코니 만들기 값 (도토리) */
export const BALCONY_BUILD_COST = 200;
/** 개인 밭이 자라는 시간 (물을 준 뒤 다음 단계까지). 마을 텃밭(60초)보다 길다 */
export const HOME_GROW_MS = 10 * 60_000;
/** 칸에 손이 닿는 거리 (마을 텃밭과 같다) */
export const HOME_PLOT_REACH = GARDEN_REACH;
/** 발코니 칸 id (hp-0 ~ hp-9). DB 의 home_plots.plot_id 검사와 같은 모양 */
export const HOME_PLOT_ID_PATTERN = /^hp-[0-9]$/;

/** 업데이트 21-A: 밭 칸 늘리기 — 처음 6칸 → 8칸 → 10칸. 늘릴 때 드는 도토리 (index = 늘린 뒤 단계 번호 1, 2) */
export const HOME_PLOT_STAGES = [6, 8, 10] as const;
export const HOME_EXPAND_COSTS = [150, 300] as const;
export const HOME_PLOT_MIN = HOME_PLOT_STAGES[0];
export const HOME_PLOT_MAX = HOME_PLOT_STAGES[HOME_PLOT_STAGES.length - 1];

/** 다음에 늘릴 칸 수와 값 (더는 없으면 null) */
export function nextHomePlotStage(count: number): { count: number; cost: number } | null {
  const i = HOME_PLOT_STAGES.indexOf(count as (typeof HOME_PLOT_STAGES)[number]);
  if (i < 0 || i >= HOME_PLOT_STAGES.length - 1) return null;
  return { count: HOME_PLOT_STAGES[i + 1], cost: HOME_EXPAND_COSTS[i] };
}

/** 업데이트 21-A: 친구가 대신 물 주기 (하루 한도는 한 친구가 한 집에, 보상 한도는 그 친구의 하루 전체) */
export const HOME_HELP_DAILY_MAX = 5;
export const HOME_HELP_REWARD = 2;
export const HOME_HELP_REWARD_DAILY_MAX = 10;

export interface HomePlotDef {
  id: string;
  /** 발코니 로컬 좌표 (방 한가운데 = 0,0 기준: x 가로, z 는 뒤 벽 -4 보다 더 뒤쪽) */
  lx: number;
  lz: number;
}

/**
 * 발코니의 밭 (앞줄·뒷줄). hp-0~5 는 처음 6칸(가운데 3열)이고, 늘리면 hp-6·7 (왼쪽 열), hp-8·9 (오른쪽 열) 가 열린다.
 * 이미 심어 둔 칸의 자리는 바뀌지 않는다.
 */
export const HOME_PLOTS: readonly HomePlotDef[] = [
  ...[-5.0, -6.2].flatMap((lz, row) => [-2.6, 0, 2.6].map((lx, col) => ({ id: `hp-${row * 3 + col}`, lx, lz }))),
  { id: 'hp-6', lx: -4.2, lz: -5.0 },
  { id: 'hp-7', lx: -4.2, lz: -6.2 },
  { id: 'hp-8', lx: 4.2, lz: -5.0 },
  { id: 'hp-9', lx: 4.2, lz: -6.2 },
];

/** 칸 수에 맞게 열린 칸만 */
export function unlockedHomePlots(count: number): readonly HomePlotDef[] {
  return HOME_PLOTS.slice(0, Math.max(0, Math.min(count, HOME_PLOTS.length)));
}

/** 이 칸이 칸 수 count 에서 열려 있는지 */
export function isHomePlotUnlocked(id: string, count: number): boolean {
  return unlockedHomePlots(count).some((p) => p.id === id);
}

export function isHomePlotId(v: unknown): v is string {
  return typeof v === 'string' && HOME_PLOT_ID_PATTERN.test(v);
}

/** 발코니 로컬 좌표 → 월드 좌표 (개인 집은 모두 같은 자리 HOME_ORIGIN 을 쓴다) */
export function homeLocalToWorld(lx: number, lz: number, origin: Vec2 = HOME_ORIGIN): Vec2 {
  return { x: origin.x + lx, z: origin.z + lz };
}

/** 칸 하나의 월드 좌표 */
export function homePlotPoint(plot: HomePlotDef, origin: Vec2 = HOME_ORIGIN): Vec2 {
  return homeLocalToWorld(plot.lx, plot.lz, origin);
}

export function getHomePlot(id: string): HomePlotDef | null {
  return HOME_PLOTS.find((p) => p.id === id) ?? null;
}

/** (x, z)에서 손이 닿는 가장 가까운 칸 */
export function nearestHomePlot(x: number, z: number, reach = HOME_PLOT_REACH, origin: Vec2 = HOME_ORIGIN, count: number = HOME_PLOT_MAX): HomePlotDef | null {
  let best: HomePlotDef | null = null;
  let bestDist = reach;
  for (const p of unlockedHomePlots(count)) {
    const w = homePlotPoint(p, origin);
    const d = Math.hypot(w.x - x, w.z - z);
    if (d <= bestDist) {
      best = p;
      bestDist = d;
    }
  }
  return best;
}

/** 서버가 보내는 칸 하나 (시각은 서버 시계 기준 ms) */
export interface HomePlot {
  plotId: string;
  seedId: string;
  /** 다 자라면 거두는 작물 id */
  cropId: string;
  waterCount: number;
  /** 마지막으로 물을 준 서버 시각 (ms, 없으면 0). 비료를 주면 남은 시간이 절반이 되도록 이 값이 앞당겨진다 */
  wateredAt: number;
  /** 업데이트 20-B: 이번 심기에 비료를 이미 줬는지 (칸마다 한 번) */
  fertilized?: boolean;
  /** 업데이트 22-B: 제철에 심었는지 (자라는 시간 절반). 없으면 false */
  inSeason?: boolean;
}

type PlotTiming = Pick<HomePlot, 'waterCount' | 'wateredAt'> & { inSeason?: boolean };

/** 비료를 줄 수 있는 칸인가: 물을 준 뒤 아직 자라는 중이고 비료를 안 준 칸 (화면 표시용 — 최종 판단은 DB) */
export function homePlotCanFertilize(plot: PlotTiming & { fertilized?: boolean }, now: number, growMs: number = HOME_GROW_MS): boolean {
  return plot.waterCount > 0 && plot.fertilized !== true && homePlotRemainingMs(plot, now, growMs) > 0;
}

/** 비료를 준 뒤의 마지막 물 준 시각: 남은 시간의 절반만큼 앞당긴다 (DB 의 lf_home_plot_fertilize 와 같은 계산) */
export function fertilizedWateredAt(plot: PlotTiming, now: number, growMs: number = HOME_GROW_MS): number {
  return plot.wateredAt - Math.floor(homePlotRemainingMs(plot, now, growMs) / 2);
}

/** 칸의 단계 (마을 텃밭과 같은 단계, 성장 시간만 HOME_GROW_MS — 업데이트 22-B: 제철 칸은 절반) */
export function homePlotStage(plot: PlotTiming, now: number, growMs: number = HOME_GROW_MS): PlotStage {
  return plotStage(plot, now, cropGrowMs(growMs, plot.inSeason));
}

/** 자라는 중인 칸이 다 자라기까지 남은 시간 (ms, 물이 필요하거나 이미 자랐으면 0) */
export function homePlotRemainingMs(plot: PlotTiming, now: number, growMs: number = HOME_GROW_MS): number {
  if (plot.waterCount <= 0) return 0;
  return Math.max(0, plot.wateredAt + cropGrowMs(growMs, plot.inSeason) - now);
}

export { plotNeedsWater as homePlotNeedsWater };

/** 발코니 칸이 모두 발코니 안인지 확인할 때 쓰는 범위 (방 로컬) */
export const HOME_BALCONY_LOCAL = {
  minX: -BALCONY_ROOM.width / 2,
  maxX: BALCONY_ROOM.width / 2,
  minZ: -BALCONY_ROOM.depth / 2 - BALCONY.depth,
  maxZ: -BALCONY_ROOM.depth / 2,
} as const;
