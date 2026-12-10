import type { FurniturePiece } from '@little-forest/shared';
import { ArchTop, Ball, RoundBox } from './parts';
import type { InteriorTheme } from './themes';

/** 옷장: 몸통 + 문 두 짝 + 손잡이 + 짧은 다리. 문 = 로컬 +z */
export function Wardrobe({ piece, theme }: { piece: FurniturePiece; theme: InteriorTheme }) {
  const { width: w, depth: d, height: h } = piece;
  const foot = 0.08;
  // 복숭아색 집은 위가 둥근 아치 (아치까지 합쳐 키 = h)
  const arch = theme.rounded ? w * 0.22 : 0;
  const bodyH = h - foot - arch;
  return (
    <group>
      {[-1, 1].map((sx) =>
        [-1, 1].map((sz) => (
          <RoundBox key={`${sx}${sz}`} size={[0.08, foot, 0.08]} position={[sx * (w / 2 - 0.08), foot / 2, sz * (d / 2 - 0.08)]} radius={0.02} color={theme.woodDark} shadow={false} />
        )),
      )}
      <RoundBox size={[w, bodyH, d]} position={[0, foot + bodyH / 2, 0]} radius={0.05} color={theme.wardrobe} />
      {theme.rounded ? (
        // 납작한 아치: 반원을 높이 arch 만큼으로 눌러 쓴다
        <group position={[0, foot + bodyH - 0.01, 0]} scale={[1, arch / (w / 2 - 0.02), 1]}>
          <ArchTop radius={w / 2 - 0.02} thickness={d - 0.04} position={[0, 0, 0]} color={theme.wardrobe} />
        </group>
      ) : (
        <RoundBox size={[w + 0.06, 0.07, d + 0.04]} position={[0, h - 0.035, 0]} radius={0.025} color={theme.woodLight} />
      )}
      {/* 문 두 짝 + 손잡이 */}
      {[-1, 1].map((side) => (
        <group key={side} position={[(side * w) / 4, foot + bodyH / 2, d / 2 + 0.005]}>
          <RoundBox size={[w / 2 - 0.08, bodyH - 0.18, 0.03]} radius={0.02} color={theme.wardrobeDoor} shadow={false} />
          <Ball radius={0.03} position={[-side * (w / 4 - 0.1), 0, 0.03]} color={theme.woodDark} shadow={false} />
        </group>
      ))}
    </group>
  );
}
