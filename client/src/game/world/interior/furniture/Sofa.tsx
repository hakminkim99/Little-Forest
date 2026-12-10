import type { FurniturePiece } from '@little-forest/shared';
import { Legs, RoundBox } from './parts';
import type { InteriorTheme } from './themes';

/** 2인용 작은 소파: 몸통 + 방석 두 개 + 등받이 + 팔걸이 + 쿠션. 등받이 = 로컬 -z */
export function Sofa({ piece, theme }: { piece: FurniturePiece; theme: InteriorTheme }) {
  const { width: w, depth: d, height: h } = piece;
  const arm = theme.rounded ? 0.22 : 0.18;
  const seatW = (w - arm * 2) / 2 - 0.02;
  return (
    <group>
      <Legs width={w} depth={d} height={0.06} inset={0.1} radius={0.035} color={theme.woodDark} />
      {/* 몸통 */}
      <RoundBox size={[w, 0.3, d]} position={[0, 0.21, 0]} radius={0.06} color={theme.sofa} />
      {/* 방석 */}
      {[-1, 1].map((side) => (
        <RoundBox key={side} size={[seatW, 0.13, d - 0.24]} position={[(side * (seatW + 0.02)) / 2, 0.42, 0.09]} radius={0.06} color={theme.sofaSeat} />
      ))}
      {/* 등받이 */}
      <RoundBox size={[w - arm, h - 0.3, 0.22]} position={[0, 0.3 + (h - 0.3) / 2, -d / 2 + 0.12]} radius={0.08} color={theme.sofa} />
      {/* 팔걸이 */}
      {[-1, 1].map((side) => (
        <RoundBox key={side} size={[arm, 0.56, d]} position={[side * (w / 2 - arm / 2), 0.32, 0]} radius={theme.rounded ? 0.1 : 0.07} color={theme.sofa} />
      ))}
      {/* 쿠션 두 개 */}
      {[-1, 1].map((side) => (
        <RoundBox
          key={side}
          size={[0.32, 0.3, 0.12]}
          position={[side * (w / 2 - arm - 0.22), 0.62, -d / 2 + 0.3]}
          rotation={[-0.25, side * 0.25, side * 0.08]}
          radius={0.06}
          color={theme.cushion}
        />
      ))}
    </group>
  );
}
