import type { FurniturePiece } from '@little-forest/shared';
import { ArchTop, RoundBox } from './parts';
import type { InteriorTheme } from './themes';

/**
 * 싱글 침대: 원목 틀 + 매트리스 + 이불(발치 쪽) + 베개 + 머리판.
 * 머리판 = 로컬 -z 쪽, 바닥 크기 = piece.width × piece.depth (충돌체와 같음).
 */
export function Bed({ piece, theme }: { piece: FurniturePiece; theme: InteriorTheme }) {
  const { width: w, depth: d, height: h } = piece;
  const blanketDepth = d * 0.6;
  const blanketZ = d / 2 - blanketDepth / 2 - 0.03;
  const headH = theme.rounded ? h - w * 0.3 : h;
  return (
    <group>
      {/* 원목 틀 */}
      <RoundBox size={[w, 0.26, d]} position={[0, 0.15, 0]} radius={0.05} color={theme.wood} />
      {/* 매트리스 */}
      <RoundBox size={[w - 0.08, 0.16, d - 0.14]} position={[0, 0.35, 0.02]} radius={0.06} color={theme.mattress} />
      {/* 이불과 접힌 끝 */}
      <RoundBox size={[w - 0.02, 0.1, blanketDepth]} position={[0, 0.43, blanketZ]} radius={0.05} color={theme.blanket} />
      <RoundBox size={[w, 0.12, 0.16]} position={[0, 0.45, blanketZ - blanketDepth / 2 + 0.07]} radius={0.05} color={theme.blanketFold} />
      {/* 베개 */}
      <RoundBox size={[w * 0.62, 0.13, 0.34]} position={[0, 0.5, -d / 2 + 0.32]} rotation={[0.18, 0, 0]} radius={0.06} color={theme.pillow} />
      {/* 머리판 (복숭아색 집은 위가 둥근 아치) */}
      <RoundBox size={[w, headH, 0.1]} position={[0, headH / 2, -d / 2 + 0.05]} radius={0.04} color={theme.woodLight} />
      {theme.rounded && <ArchTop radius={w * 0.3} thickness={0.1} position={[0, headH, -d / 2 + 0.05]} color={theme.woodLight} />}
      {/* 발치 판 */}
      <RoundBox size={[w, 0.5, 0.08]} position={[0, 0.25, d / 2 - 0.04]} radius={0.03} color={theme.woodLight} />
    </group>
  );
}
