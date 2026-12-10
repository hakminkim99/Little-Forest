import type { FurniturePiece } from '@little-forest/shared';
import { palette } from '../../../theme/palette';
import { Ball, RoundBox } from './parts';
import { SmallPlant } from './Plant';
import type { InteriorTheme } from './themes';

/** 칸마다 꽂힌 책 (폭·높이를 조금씩 다르게, 항상 같은 모양) */
const BOOK_ROWS: readonly (readonly [number, number])[][] = [
  [
    [0.07, 0.3],
    [0.06, 0.34],
    [0.08, 0.28],
    [0.06, 0.32],
  ],
  [
    [0.06, 0.28],
    [0.07, 0.33],
    [0.06, 0.3],
  ],
  [
    [0.08, 0.31],
    [0.06, 0.27],
  ],
];

/** 작은 책장: 세 칸 + 책 몇 권 + 맨 위 장식 (하늘색 집 = 작은 화분, 복숭아색 집 = 곰 인형) */
export function Bookshelf({ piece, theme }: { piece: FurniturePiece; theme: InteriorTheme }) {
  const { width: w, depth: d, height: h } = piece;
  const inner = w - 0.1;
  const shelves = [0.06, h * 0.36, h * 0.68, h - 0.03];
  return (
    <group>
      {/* 양옆 판과 뒤판 */}
      {[-1, 1].map((side) => (
        <RoundBox key={side} size={[0.05, h, d]} position={[side * (w / 2 - 0.025), h / 2, 0]} radius={0.015} color={theme.wood} />
      ))}
      <RoundBox size={[inner, h, 0.03]} position={[0, h / 2, -d / 2 + 0.015]} radius={0.01} color={theme.woodLight} shadow={false} />
      {shelves.map((y) => (
        <RoundBox key={y} size={[inner, 0.04, d - 0.02]} position={[0, y, 0]} radius={0.012} color={theme.wood} shadow={false} />
      ))}
      {/* 책 */}
      {BOOK_ROWS.map((row, r) => {
        let x = -inner / 2 + 0.06;
        return row.map(([bw, bh], i) => {
          const cx = x + bw / 2;
          x += bw + 0.012;
          const color = theme.books[(r * 2 + i) % theme.books.length];
          return <RoundBox key={`${r}-${i}`} size={[bw, bh, d * 0.7]} position={[cx, shelves[r] + 0.02 + bh / 2, 0.02]} radius={0.012} color={color} shadow={false} />;
        });
      })}
      {/* 칸마다 작은 소품 하나 */}
      <Ball radius={0.06} position={[inner / 2 - 0.12, shelves[0] + 0.08, 0.02]} color={theme.accent} shadow={false} />
      <RoundBox size={[0.14, 0.16, 0.04]} position={[inner / 2 - 0.13, shelves[1] + 0.1, -0.02]} rotation={[-0.15, 0, 0]} radius={0.01} color={palette.woodDark} shadow={false} />
      {/* 맨 위 */}
      <group position={[0, h - 0.01, 0]}>{theme.shelfTop === 'bear' ? <Bear /> : <SmallPlant theme={theme} />}</group>
    </group>
  );
}

/** 책장 위 작은 곰 인형 */
function Bear() {
  const fur = '#d9a679';
  return (
    <group position={[0.12, 0, 0.02]}>
      <Ball radius={0.09} detail={1} position={[0, 0.08, 0]} scale={[1, 0.9, 0.9]} color={fur} shadow={false} />
      <Ball radius={0.075} detail={1} position={[0, 0.2, 0.01]} color={fur} shadow={false} />
      {[-1, 1].map((s) => (
        <Ball key={s} radius={0.03} position={[s * 0.055, 0.265, 0]} color={fur} shadow={false} />
      ))}
      <Ball radius={0.03} position={[0, 0.185, 0.065]} color="#fff1e2" shadow={false} />
      <Ball radius={0.02} position={[0, 0.1, 0.08]} color="#ffb3c7" shadow={false} />
    </group>
  );
}
