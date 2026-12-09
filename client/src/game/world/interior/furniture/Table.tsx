import type { FurniturePiece } from '@little-forest/shared';
import { palette } from '../../../theme/palette';
import { Ball, Cylinder, Legs, RoundBox } from './parts';
import { DeskLamp } from './Lamp';
import type { InteriorTheme } from './themes';

const TOP = 0.06;

/** 탁자 (커피 테이블·식탁): 네모는 다리 네 개, 둥근 것은 가운데 기둥 하나 */
export function Table({ piece, theme }: { piece: FurniturePiece; theme: InteriorTheme }) {
  const { width: w, depth: d, height: h } = piece;
  if (piece.shape === 'round') {
    const r = Math.max(w, d) / 2;
    return (
      <group>
        <Cylinder top={r} height={TOP} segments={18} position={[0, h - TOP / 2, 0]} color={theme.woodLight} />
        <Cylinder top={r - 0.04} height={0.03} segments={18} position={[0, h - TOP - 0.015, 0]} color={theme.wood} shadow={false} />
        <Cylinder top={0.06} bottom={0.08} height={h - TOP} segments={8} position={[0, (h - TOP) / 2, 0]} color={theme.wood} />
        <Cylinder top={r * 0.45} bottom={r * 0.5} height={0.05} segments={14} position={[0, 0.025, 0]} color={theme.woodDark} />
      </group>
    );
  }
  return (
    <group>
      <RoundBox size={[w, TOP, d]} position={[0, h - TOP / 2, 0]} radius={0.025} color={theme.woodLight} />
      <Legs width={w} depth={d} height={h - TOP} inset={0.08} radius={0.035} color={theme.wood} />
      {/* 낮은 탁자는 아래 선반 */}
      {h < 0.5 && <RoundBox size={[w - 0.16, 0.03, d - 0.16]} position={[0, 0.1, 0]} radius={0.01} color={theme.wood} shadow={false} />}
    </group>
  );
}

/** 침대 옆 협탁: 서랍 두 칸 */
export function Nightstand({ piece, theme }: { piece: FurniturePiece; theme: InteriorTheme }) {
  const { width: w, depth: d, height: h } = piece;
  return (
    <group>
      <RoundBox size={[w, h, d]} position={[0, h / 2, 0]} radius={0.04} color={theme.wood} />
      {[0.3, 0.68].map((t) => (
        <group key={t} position={[0, h * t, d / 2 + 0.01]}>
          <RoundBox size={[w - 0.1, h * 0.3, 0.03]} radius={0.012} color={theme.woodLight} shadow={false} />
          <Ball radius={0.025} position={[0, 0, 0.03]} color={theme.woodDark} shadow={false} />
        </group>
      ))}
    </group>
  );
}

/** 작은 원목 책상: 상판 + 다리 + 한쪽 서랍장 + 책·스탠드·작은 장식품 */
export function Desk({ piece, theme }: { piece: FurniturePiece; theme: InteriorTheme }) {
  const { width: w, depth: d, height: h } = piece;
  const drawerW = w * 0.32;
  return (
    <group>
      <RoundBox size={[w, TOP, d]} position={[0, h - TOP / 2, 0]} radius={0.025} color={theme.woodLight} />
      <Legs width={w} depth={d} height={h - TOP} inset={0.06} radius={0.03} color={theme.wood} />
      {/* 서랍장 (오른쪽) */}
      <RoundBox size={[drawerW, h * 0.4, d - 0.08]} position={[w / 2 - drawerW / 2 - 0.04, h - TOP - h * 0.2, 0]} radius={0.02} color={theme.wood} />
      <Ball radius={0.025} position={[w / 2 - drawerW / 2 - 0.04, h - TOP - h * 0.2, d / 2 - 0.02]} color={theme.woodDark} shadow={false} />
      {/* 책 몇 권 (눕혀 쌓은 것) */}
      {theme.books.slice(0, 3).map((c, i) => (
        <RoundBox key={c} size={[0.26 - i * 0.03, 0.05, 0.19]} position={[-w / 2 + 0.22, h + 0.025 + i * 0.05, -0.02]} rotation={[0, i * 0.2 - 0.1, 0]} radius={0.01} color={c} shadow={false} />
      ))}
      {/* 스탠드 */}
      <group position={[w / 2 - 0.18, h, -d / 2 + 0.16]}>
        <DeskLamp theme={theme} />
      </group>
      {/* 작은 장식품: 머그컵 */}
      <group position={[0.05, h, 0.06]}>
        <Cylinder top={0.045} bottom={0.04} height={0.09} segments={8} position={[0, 0.045, 0]} color={theme.accent} shadow={false} />
        <Cylinder top={0.035} height={0.01} segments={8} position={[0, 0.088, 0]} color={palette.woodDark} shadow={false} />
      </group>
    </group>
  );
}
