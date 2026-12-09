import { findFurnitureSpot } from '@little-forest/shared';
import type { NetPlayer } from '../../net/networkStore';
import type { FurniturePose } from './types';

/**
 * 플레이어의 가구 사용 상태 → 한 줄 문자열 ('' = 서 있음).
 * React 에서 store 를 고를 때 새 객체 대신 이 문자열을 골라 쓰면, 실제로 바뀔 때만 다시 그린다.
 */
export function seatKeyOf(p: Pick<NetPlayer, 'space' | 'furnitureAction' | 'furnitureId' | 'furnitureSpot'> | null | undefined): string {
  return p?.furnitureAction ? `${p.space}\n${p.furnitureId}\n${p.furnitureSpot}` : '';
}

/** seatKeyOf 의 문자열 → 아바타가 그릴 자세 (공용 가구 데이터에서 높이·앞뒤 위치를 꺼낸다). 모르는 자리면 null */
export function furniturePoseFromKey(key: string): FurniturePose | null {
  if (!key) return null;
  const [space, furnitureId, spot] = key.split('\n');
  const s = findFurnitureSpot(space, furnitureId, Number(spot));
  return s ? { use: s.use, y: s.y, offset: s.offset, rotY: s.rotY, x: s.x, z: s.z } : null;
}
