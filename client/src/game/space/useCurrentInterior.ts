import { useMemo } from 'react';
import { getHouseInterior, isHomeSpace, type HouseInterior } from '@little-forest/shared';
import { useNetworkStore } from '../../net/networkStore';
import { useHomeStore } from '../../net/homeStore';
import { useGuestHomeStore } from '../../net/guestHomeStore';

/**
 * 내가 지금 있는 실내 (마을이면 null). 서버가 정한 내 공간을 따른다.
 * 개인 집은 실내가 고정 목록이 아니라 내 집 정보(homeStore)로 만들어지므로,
 * 공간이 같아도 집 정보가 도착·변경되면 다시 계산한다.
 */
export function useCurrentInterior(): { space: string; interior: HouseInterior | null; indoors: boolean } {
  const space = useNetworkStore((s) => s.selfSpace);
  const home = useHomeStore((s) => s.interior);
  // 남의 집에 놀러 갔을 때의 실내 (4-7단계) — 내 집 배치와 따로 등록된다
  const guest = useGuestHomeStore((s) => s.interior);
  return useMemo(() => {
    const interior = getHouseInterior(space);
    // 개인 집 배치가 아직 오지 않았어도 마을은 숨긴다 (집 안 좌표에 마을이 그려지지 않게)
    return { space, interior, indoors: interior !== null || isHomeSpace(space) };
    // home·guest 는 쓰지 않지만 의존값에 둔다: 개인 집 실내가 등록·교체되면 다시 찾는다 (공간 id 로 찾으므로 남의 집에서 내 집 배치가 나오지 않는다)
  }, [space, home, guest]);
}
