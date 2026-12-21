import { useMemo } from 'react';
import { getHouseInterior, isAdventureSpace, isCaveSpace, isHideSeekSpace, isHomeSpace, isMineSpace, isDeepMineSpace, type HouseInterior } from '@little-forest/shared';
import { useNetworkStore } from '../../net/networkStore';
import { useHomeStore } from '../../net/homeStore';
import { useGuestHomeStore } from '../../net/guestHomeStore';

/**
 * 내가 지금 있는 실내 (마을이면 null). 서버가 정한 내 공간을 따른다.
 * 개인 집은 실내가 고정 목록이 아니라 내 집 정보(homeStore)로 만들어지므로,
 * 공간이 같아도 집 정보가 도착·변경되면 다시 계산한다.
 */
export function useCurrentInterior(): {
  space: string;
  interior: HouseInterior | null;
  indoors: boolean;
  mine: boolean;
  adventure: boolean;
  hide: boolean;
  cave: boolean;
  deepMine: boolean;
} {
  const space = useNetworkStore((s) => s.selfSpace);
  const home = useHomeStore((s) => s.interior);
  // 남의 집에 놀러 갔을 때의 실내 (4-7단계) — 내 집 배치와 따로 등록된다
  const guest = useGuestHomeStore((s) => s.interior);
  return useMemo(() => {
    const interior = getHouseInterior(space);
    // 개인 집 배치가 아직 오지 않았어도 마을은 숨긴다 (집 안 좌표에 마을이 그려지지 않게)
    // 업데이트 3-A: 광산도 마을을 숨기는 공간 (실내 대신 동굴을 그린다)
    const mine = isMineSpace(space);
    // 업데이트 8-3A: 모험의 숲도 마을을 숨기는 공간 (숲을 따로 그린다)
    const adventure = isAdventureSpace(space);
    // 업데이트 20-C: 숨바꼭질 숲도 마을을 숨기는 공간
    const hide = isHideSeekSpace(space);
    // 업데이트 23-C: 수정 동굴도 마을을 숨기는 공간
    const cave = isCaveSpace(space);
    // 업데이트 24-B: 깊은 광산도 마을을 숨기는 공간
    const deepMine = isDeepMineSpace(space);
    return { space, interior, indoors: interior !== null || isHomeSpace(space) || mine || adventure || hide || cave || deepMine, mine, adventure, hide, cave, deepMine };
    // home·guest 는 쓰지 않지만 의존값에 둔다: 개인 집 실내가 등록·교체되면 다시 찾는다 (공간 id 로 찾으므로 남의 집에서 내 집 배치가 나오지 않는다)
  }, [space, home, guest]);
}
