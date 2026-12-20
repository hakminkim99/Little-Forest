import { BUG_CATCH_REACH, FISHING_WATER_INFO, bugPositionAt, getCollectible, type BugInstance, type FishingWater } from '@little-forest/shared';
import { useBugStore } from '../bugs/bugStore';

/** 업데이트 22-C: 낚싯대 던지기 버튼 글자 (연못은 예전 그대로) */
export function fishCastLabel(water: FishingWater): string {
  return water === 'pond' ? '낚싯대 던지기 🎣' : `${FISHING_WATER_INFO[water].name}에서 낚싯대 던지기 🎣`;
}

/**
 * 업데이트 22-C: 손이 닿는 가장 가까운 곤충 ("🫙 노랑나비 잡기").
 * 위치는 서버가 잡기 거리를 볼 때와 같은 bugPositionAt(곤충, 서버 시각) 으로 계산한다. 최종 판단은 서버.
 */
export function nearestBugTarget(
  x: number,
  z: number,
  serverMs: number,
  bugs: readonly (BugInstance & { id: string })[] = useBugStore.getState().bugs,
): { id: string; label: string; distance: number } | null {
  let best: { id: string; label: string; distance: number } | null = null;
  for (const b of bugs) {
    const p = bugPositionAt(b, serverMs);
    if (!p) continue;
    const d = Math.hypot(x - p.x, z - p.z);
    if (d > BUG_CATCH_REACH || (best && d >= best.distance)) continue;
    best = { id: b.id, label: `🫙 ${getCollectible(b.bugId)?.name ?? '곤충'} 잡기`, distance: d };
  }
  return best;
}
