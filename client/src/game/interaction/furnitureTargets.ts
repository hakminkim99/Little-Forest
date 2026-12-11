import { VILLAGE_SPACE, furnitureSpotsFor, nearestOutdoorBench, nearestUsableFurniture, type SeatKind } from '@little-forest/shared';
import type { InteractTarget } from '../../store/uiStore';

/**
 * 가구 상호작용 대상 (업데이트 4단계) — 기존 E 키·모바일 상호작용 버튼 흐름(findInteractable)에 끼워 넣는다.
 * id 모양:
 *   furniture:stand                       — 앉거나 누워 있을 때: 일어나기
 *   furniture:use:<자리 번호>:<가구 id>    — 빈자리에 앉기·눕기 (가구 id 에 ':' 가 들어 있어 맨 뒤에 둔다)
 *   furniture:busy:<가구 id>              — 자리가 모두 차 있음
 * 어느 자리에 앉을지는 여기서 "가장 가까운 빈자리"로 고르지만, 실제로 앉힐지는 서버가 다시 확인한다.
 */
export const FURNITURE_PREFIX = 'furniture:';

/** 다른 사람이 쓰고 있는 자리 */
export interface TakenSeat {
  furnitureId: string;
  furnitureSpot: number;
}

const LABELS: Partial<Record<SeatKind, { button: string; keyboard: string }>> = {
  bed: { button: '눕기', keyboard: 'E 키를 눌러 침대에 눕기' },
  sofa: { button: '앉기', keyboard: 'E 키를 눌러 소파에 앉기' },
  chair: { button: '앉기', keyboard: 'E 키를 눌러 의자에 앉기' },
  bench: { button: '벤치에 앉기', keyboard: 'E 키를 눌러 벤치에 앉기' },
};

export const STAND_TARGET: InteractTarget = { id: `${FURNITURE_PREFIX}stand`, actionLabel: '일어나기', keyboardLabel: 'E 키를 눌러 일어나기' };

/** (x, z)에서 손이 닿는 가장 가까운 앉기·눕기 대상과 가구까지 거리 (없으면 null) */
export function furnitureTarget(houseId: string, x: number, z: number, taken: readonly TakenSeat[]): { target: InteractTarget; dist: number } | null {
  // 마을이면 광장 벤치, 집 안이면 가구
  const bench = houseId === VILLAGE_SPACE ? nearestOutdoorBench(x, z) : null;
  const near = bench ? { piece: { id: bench.bench.id, kind: 'bench' as SeatKind }, dist: bench.dist } : houseId === VILLAGE_SPACE ? null : nearestUsableFurniture(houseId, x, z);
  if (!near) return null;
  const { piece, dist } = near;
  const label = LABELS[piece.kind];
  if (!label) return null;
  const free = furnitureSpotsFor(houseId).filter(
    (s) => s.furnitureId === piece.id && !taken.some((t) => t.furnitureId === s.furnitureId && t.furnitureSpot === s.index),
  );
  if (free.length === 0) {
    return { target: { id: `${FURNITURE_PREFIX}busy:${piece.id}`, actionLabel: '이미 사용 중이에요', keyboardLabel: '이미 사용 중이에요' }, dist };
  }
  // 소파처럼 자리가 여러 개면 내 쪽에 가까운 빈자리
  const spot = free.reduce((a, b) => (Math.hypot(b.x - x, b.z - z) < Math.hypot(a.x - x, a.z - z) ? b : a));
  return {
    target: { id: `${FURNITURE_PREFIX}use:${spot.index}:${piece.id}`, actionLabel: label.button, keyboardLabel: label.keyboard },
    dist,
  };
}

/** 대상 id → 할 일 */
export function parseFurnitureTarget(id: string): { kind: 'stand' } | { kind: 'use'; furnitureId: string; spot: number } | { kind: 'busy' } | null {
  if (!id.startsWith(FURNITURE_PREFIX)) return null;
  const rest = id.slice(FURNITURE_PREFIX.length);
  if (rest === 'stand') return { kind: 'stand' };
  if (rest.startsWith('busy:')) return { kind: 'busy' };
  const m = /^use:(\d+):(.+)$/.exec(rest);
  return m ? { kind: 'use', spot: Number(m[1]), furnitureId: m[2] } : null;
}
