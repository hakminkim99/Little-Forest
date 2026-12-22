/**
 * 업데이트 26-A: 구리 물뿌리개 화면 규칙 — 지금 물을 주면 같이 물을 줄 옆 칸은 어디인지, 물방울을 언제 떨어뜨릴지.
 * 옆 칸 고르기는 서버와 같은 shared 함수(gardenWaterNeighbor · homeWaterNeighbor)를 쓴다. 최종 판단은 서버.
 */
import { gardenWaterNeighbor, homeWaterNeighbor, type GardenPlot, type HomePlot, type ToolId } from '@little-forest/shared';
import { useCombatStore } from '../combat/combatStore';
import { useNetworkStore } from '../../net/networkStore';

const NO_TOOLS: readonly ToolId[] = [];

/** 내가 가진 생활 도구 (서버가 알려 준 것) */
export function useSelfTools(): readonly ToolId[] {
  const selfId = useNetworkStore((s) => s.selfSessionId);
  return useCombatStore((s) => (selfId ? s.gear[selfId]?.tools : undefined)) ?? NO_TOOLS;
}

/** 마을 텃밭: 상호작용 대상이 'garden:plot-3:water:…' 이고 물뿌리개가 있을 때만 */
export function gardenFocusNeighbor(targetId: string | undefined, tools: readonly ToolId[], plots: readonly GardenPlot[], now: number): string | null {
  if (!targetId || !tools.includes('copper_watering_can')) return null;
  const [kind, plotId, action] = targetId.split(':');
  return kind === 'garden' && action === 'water' ? gardenWaterNeighbor(plotId, plots, now) : null;
}

/** 발코니: 'balcony:plot:hp-1:water:…' (주인) · 'balcony:plot:hp-1:help:…' (대신 물 주는 손님) */
export function homeFocusNeighbor(targetId: string | undefined, tools: readonly ToolId[], plots: readonly HomePlot[], plotCount: number, now: number): string | null {
  if (!targetId || !tools.includes('copper_watering_can')) return null;
  const [kind, what, plotId, action] = targetId.split(':');
  return kind === 'balcony' && what === 'plot' && (action === 'water' || action === 'help') ? homeWaterNeighbor(plotId, plots, plotCount, now) : null;
}

/** 물을 준 횟수가 늘었을 때만 물방울 (처음 화면에 나타난 칸·새로 심은 칸은 아니다) */
export function justWatered(before: number | null, after: number | null): boolean {
  return before !== null && after !== null && after > before;
}
