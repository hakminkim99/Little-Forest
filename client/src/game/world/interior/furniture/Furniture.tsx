import { memo, useMemo, useRef, type ReactNode } from 'react';
import type * as THREE from 'three';
import { INTERIOR_ROOM, type FurniturePiece, type HouseInterior, type InteriorWall } from '@little-forest/shared';
import { StaticMerge } from '../../StaticMerge';
import { useWallFade } from '../wallFade';
import { Bed } from './Bed';
import { Bookshelf } from './Bookshelf';
import { Chair } from './Chair';
import { Rug, WallClock, WallShelf } from './Decor';
import { KitchenShelf } from './KitchenShelf';
import { FloorLamp, TableLamp } from './Lamp';
import { Plant, SmallPlant, Vase } from './Plant';
import { Sofa } from './Sofa';
import { Desk, Nightstand, Table } from './Table';
import { Wardrobe } from './Wardrobe';
import { Placed } from './parts';
import { interiorTheme, type InteriorTheme } from './themes';

/** 이보다 키가 크면 붙어 있는 벽과 함께 반투명해진다 (벽 너머 캐릭터를 가리지 않게) */
const TALL = 1.2;
const WALLS: readonly InteriorWall[] = ['back', 'front', 'left', 'right'];

/** 가구 하나 → 모델 (크기·모양은 모두 piece 에서: 충돌체와 같은 값) */
export function FurnitureModel({ piece, theme, rugIndex }: { piece: FurniturePiece; theme: InteriorTheme; rugIndex: number }): ReactNode {
  switch (piece.kind) {
    case 'bed':
      return <Bed piece={piece} theme={theme} />;
    case 'nightstand':
      return <Nightstand piece={piece} theme={theme} />;
    case 'wardrobe':
      return <Wardrobe piece={piece} theme={theme} />;
    case 'sofa':
      return <Sofa piece={piece} theme={theme} />;
    case 'coffeeTable':
    case 'diningTable':
      return <Table piece={piece} theme={theme} />;
    case 'bookshelf':
      return <Bookshelf piece={piece} theme={theme} />;
    case 'desk':
      return <Desk piece={piece} theme={theme} />;
    case 'chair':
      return <Chair piece={piece} theme={theme} />;
    case 'kitchenShelf':
      return <KitchenShelf piece={piece} theme={theme} />;
    case 'plant':
      return <Plant piece={piece} theme={theme} />;
    case 'smallPlant':
      return <SmallPlant theme={theme} />;
    case 'vase':
      return <Vase theme={theme} />;
    case 'tableLamp':
      return <TableLamp theme={theme} />;
    case 'floorLamp':
      return <FloorLamp height={piece.height} theme={theme} />;
    case 'rug':
      return <Rug piece={piece} colors={theme.rugs[rugIndex % theme.rugs.length]} />;
    case 'wallClock':
      return <WallClock piece={piece} theme={theme} />;
    case 'wallShelf':
      return <WallShelf piece={piece} theme={theme} />;
  }
}

/** 가구가 붙어 있는 가장 가까운 벽 */
function nearestWall(p: FurniturePiece): InteriorWall {
  const { width: W, depth: D } = INTERIOR_ROOM;
  const d: Record<InteriorWall, number> = { back: p.z + D / 2, front: D / 2 - p.z, left: p.x + W / 2, right: W / 2 - p.x };
  return WALLS.reduce((a, b) => (d[b] < d[a] ? b : a));
}

interface Entry {
  piece: FurniturePiece;
  rugIndex: number;
}

/**
 * 집 안 가구 전체 (방 로컬 좌표, 부모 그룹 = 방 원점).
 * - 움직이지 않으므로 재질별로 합쳐 그린다(StaticMerge) → 가구가 많아도 그리기 호출이 적다
 * - 키 큰 가구·벽걸이는 붙은 벽과 함께 반투명해지도록 벽별 묶음으로 따로 합친다
 * - interior 가 바뀔 때만 다시 그린다 (memo)
 * - hiddenId: 내 집 꾸미기에서 옮기는 중인 가구는 빼고 그린다 (미리 보기와 겹쳐 보이지 않게 — 부르는 쪽이 key 로 다시 합친다)
 */
export const FurnitureSet = memo(function FurnitureSet({ interior, hiddenId = null }: { interior: HouseInterior; hiddenId?: string | null }) {
  // 개인 집은 템플릿 색(styleId), 공용 집은 집 id 색
  const theme = interiorTheme(interior.styleId ?? interior.id);
  const { free, byWall } = useMemo(() => {
    const free: Entry[] = [];
    const byWall: Record<InteriorWall, Entry[]> = { back: [], front: [], left: [], right: [] };
    let rugs = 0;
    for (const piece of interior.furniture) {
      if (piece.id === hiddenId) continue;
      const entry = { piece, rugIndex: piece.kind === 'rug' ? rugs++ : 0 };
      const onWall = piece.kind === 'wallClock' || piece.kind === 'wallShelf';
      if (onWall || (piece.y === 0 && piece.height >= TALL)) byWall[nearestWall(piece)].push(entry);
      else free.push(entry);
    }
    return { free, byWall };
  }, [interior, hiddenId]);

  const render = (entries: Entry[]) =>
    entries.map(({ piece, rugIndex }) => (
      <Placed key={piece.id} x={piece.x} y={piece.y} z={piece.z} rotY={piece.rotY}>
        <FurnitureModel piece={piece} theme={theme} rugIndex={rugIndex} />
      </Placed>
    ));

  return (
    <>
      <StaticMerge>{render(free)}</StaticMerge>
      {WALLS.map((side) =>
        byWall[side].length > 0 ? (
          <FadeGroup key={side} side={side}>
            <StaticMerge>{render(byWall[side])}</StaticMerge>
          </FadeGroup>
        ) : null,
      )}
    </>
  );
});

function FadeGroup({ side, children }: { side: InteriorWall; children: ReactNode }) {
  const group = useRef<THREE.Group>(null);
  useWallFade(group, side);
  return <group ref={group}>{children}</group>;
}
