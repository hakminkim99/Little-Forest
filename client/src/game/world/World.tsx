import { memo } from 'react';
import { BUILDINGS } from '@little-forest/shared';
import { Terrain } from './Terrain';
import { Paths } from './Paths';
import { Plaza } from './places/Plaza';
import { Pond } from './places/Pond';
import { River } from './places/River';
import { Bridge } from './places/Bridge';
import { SteppingStones } from './places/SteppingStones';
import { House, type HouseStyle } from './places/House';
import { Shop } from './places/Shop';
import { Garden } from './places/Garden';
import { Nature } from './props/Nature';
import { Decor } from './props/Decor';
import { NoticeBoardNotes } from './props/NoticeBoardNotes';
import { Butterflies } from './props/Butterflies';
import { Fireflies } from './props/Fireflies';
import { StaticMerge } from './StaticMerge';

/** 건물 id → 색 조합. 새 집을 추가하면 여기에 색을 정해 준다. (집 안도 같은 색을 쓴다) */
export const HOUSE_STYLES: Record<string, HouseStyle> = {
  'house-sky': { wall: '#fff6e6', roof: '#8ec5f0', door: '#c48b66', trim: '#ffffff', window: '#fff1c4', flowerBox: '#c99d74' },
  'house-peach': { wall: '#fff0e4', roof: '#ffab92', door: '#9fc98a', trim: '#ffffff', window: '#fff1c4', flowerBox: '#c99d74' },
  'villager-house': { wall: '#f6ecff', roof: '#b9a3ec', door: '#e7a574', trim: '#fffaf2', window: '#fff1c4', flowerBox: '#a57b57' },
  // 개인 집 'cozy-basic' 템플릿 (개인 집 시스템 3단계): 연두빛 벽 · 꿀빛 원목 문 — 공용 두 집과 다른 색
  // 업데이트 25-C: 포근이네 상점 안 (따뜻한 노랑 벽 · 초록 문)
  shop: { wall: '#fff3d4', roof: '#9fd38c', door: '#7fb46e', trim: '#fffaf0', window: '#fff1c4', flowerBox: '#c99d74' },
  'home-cozy-basic': { wall: '#f3f6e4', roof: '#a8cf8e', door: '#b9875c', trim: '#fffdf4', window: '#fff1c4', flowerBox: '#b98d62' },
};

/**
 * 마을 전체. 배치 데이터는 모두 shared/world 에서 오고, 여기서는 그리기만 한다.
 * 정적인 월드라서 memo 로 감싸 상위 상태가 바뀌어도 다시 그리지 않는다.
 */
export const World = memo(function World() {
  return (
    <group>
      <Terrain />
      <River />
      {/* 움직이지 않는 것은 재질별로 합쳐서 그리기 호출을 줄인다 (분수 물줄기·연잎처럼 움직이는 부분은 제외) */}
      <StaticMerge>
        <Paths />
        <Plaza />
        <Pond />
        <Bridge />
        <SteppingStones />
        {BUILDINGS.map((b) =>
          b.kind === 'shop' ? <Shop key={b.id} building={b} /> : <House key={b.id} building={b} style={HOUSE_STYLES[b.id]} />,
        )}
        <Decor />
      </StaticMerge>
      {/* 업데이트 18: 게시판에 붙은 쪽지 (쪽지 수에 따라 바뀐다) */}
      <NoticeBoardNotes />
      <Garden />
      <Nature />
      <Butterflies />
      {/* 업데이트 16: 밤의 반딧불이 */}
      <Fireflies />
    </group>
  );
});
