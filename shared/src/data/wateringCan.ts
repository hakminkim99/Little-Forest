/**
 * 업데이트 26-A: 구리 물뿌리개 — 물을 한 번 줄 때 같이 물을 줄 옆 칸 하나를 고른다.
 *
 * - 같은 밭에서, 고른 칸에서 WATERING_CAN_REACH 안에 있고, 지금 물이 필요한 가장 가까운 칸. 거리가 같으면 번호가 작은 칸.
 * - 고른 칸이 비었거나 물이 필요 없으면 옆 칸도 없다 (물 주기 자체가 거절된다).
 * - 서버는 이 함수로 옆 칸을 고르고, 화면은 같은 함수로 "여기도 같이" 테두리를 그린다.
 *   도구가 있는지·옆 칸이 아직 목마른지는 DB(lf_garden_water_pair 등)가 한 번 더 확인한다.
 */
import { GARDEN_GROW_MS, GARDEN_PLOTS, gardenPlotGrowMs, plotNeedsWater, plotStage, type GardenPlot } from './activities';
import { HOME_GROW_MS, homePlotStage, unlockedHomePlots, type HomePlot } from './homeFarm';

/** 옆 칸으로 볼 거리 (m). 마을 밭은 한 밭 전체, 발코니는 바로 옆·앞뒤·대각선 칸까지 */
export const WATERING_CAN_REACH = 3;
/** 옆 칸에도 줬을 때 안내 끝에 붙는 말 */
export const WATERING_CAN_NOTE = '🪣 옆 칸에도 물을 줬어요!';

interface Spot {
  id: string;
  x: number;
  z: number;
}

/** spots 는 번호 순서. 거리는 mm 로 반올림해 비교한다 (기울어진 밭의 소수 오차로 순서가 바뀌지 않게) */
function nearestThirsty(plotId: string, spots: readonly Spot[], thirsty: ReadonlySet<string>): string | null {
  const from = spots.find((s) => s.id === plotId);
  if (!from || !thirsty.has(plotId)) return null;
  let best: string | null = null;
  let bestMm = WATERING_CAN_REACH * 1000;
  for (const s of spots) {
    if (s.id === plotId || !thirsty.has(s.id)) continue;
    const mm = Math.round(Math.hypot(s.x - from.x, s.z - from.z) * 1000);
    if (mm < bestMm || (best === null && mm === bestMm)) {
      best = s.id;
      bestMm = mm;
    }
  }
  return best;
}

/** 마을 텃밭: 같이 물을 줄 옆 칸 id (없으면 null). growMs 는 제철이 아닐 때의 기본 시간 */
export function gardenWaterNeighbor(
  plotId: string,
  plots: Iterable<Pick<GardenPlot, 'plotId' | 'waterCount' | 'wateredAt' | 'inSeason'>>,
  now: number,
  growMs: number = GARDEN_GROW_MS,
): string | null {
  const bed = GARDEN_PLOTS.find((p) => p.id === plotId)?.bed;
  if (bed === undefined) return null;
  const thirsty = new Set<string>();
  for (const p of plots) if (plotNeedsWater(plotStage(p, now, gardenPlotGrowMs(p, growMs)))) thirsty.add(p.plotId);
  return nearestThirsty(plotId, GARDEN_PLOTS.filter((p) => p.bed === bed), thirsty);
}

/** 발코니 밭: 같이 물을 줄 옆 칸 id (열린 칸만, 없으면 null) */
export function homeWaterNeighbor(
  plotId: string,
  plots: Iterable<Pick<HomePlot, 'plotId' | 'waterCount' | 'wateredAt' | 'inSeason'>>,
  plotCount: number,
  now: number,
  growMs: number = HOME_GROW_MS,
): string | null {
  const thirsty = new Set<string>();
  for (const p of plots) if (plotNeedsWater(homePlotStage(p, now, growMs))) thirsty.add(p.plotId);
  return nearestThirsty(plotId, unlockedHomePlots(plotCount).map((p) => ({ id: p.id, x: p.lx, z: p.lz })), thirsty);
}
