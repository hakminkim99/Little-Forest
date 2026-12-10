import type { FurniturePiece } from '@little-forest/shared';
import { palette } from '../../../theme/palette';
import { LowPolyMaterial } from '../../../theme/materials';
import { Ball, Cylinder, RoundBox } from './parts';
import { SmallPlant } from './Plant';
import type { InteriorTheme } from './themes';

/** 바닥 러그 (네모 / 동그라미, 바깥·안쪽 두 색). 바닥 널빤지 바로 위에 깔린다 */
export function Rug({ piece, colors }: { piece: FurniturePiece; colors: readonly [string, string] }) {
  const { width: w, depth: d } = piece;
  if (piece.shape === 'round') {
    const r = Math.max(w, d) / 2;
    return (
      <group>
        <mesh position={[0, 0.012, 0]} receiveShadow>
          <cylinderGeometry args={[r, r, 0.02, 24]} />
          <LowPolyMaterial color={colors[0]} />
        </mesh>
        <mesh position={[0, 0.02, 0]} receiveShadow>
          <cylinderGeometry args={[r * 0.74, r * 0.74, 0.02, 24]} />
          <LowPolyMaterial color={colors[1]} />
        </mesh>
      </group>
    );
  }
  return (
    <group>
      <mesh position={[0, 0.012, 0]} receiveShadow>
        <boxGeometry args={[w, 0.02, d]} />
        <LowPolyMaterial color={colors[0]} />
      </mesh>
      <mesh position={[0, 0.02, 0]} receiveShadow>
        <boxGeometry args={[w - 0.24, 0.02, d - 0.24]} />
        <LowPolyMaterial color={colors[1]} />
      </mesh>
    </group>
  );
}

/** 벽시계 (벽 안쪽 면에 붙어 앞(+z)으로 튀어나온다). 가운데 = 원점 */
export function WallClock({ piece, theme }: { piece: FurniturePiece; theme: InteriorTheme }) {
  const r = piece.width / 2;
  const t = piece.depth;
  return (
    <group>
      <Cylinder top={r} height={t * 0.6} segments={16} position={[0, 0, t * 0.3]} rotation={[Math.PI / 2, 0, 0]} color={theme.accent} shadow={false} />
      <Cylinder top={r * 0.82} height={0.02} segments={16} position={[0, 0, t * 0.6 + 0.01]} rotation={[Math.PI / 2, 0, 0]} color="#fffaf2" shadow={false} />
      {/* 시곗바늘 (10시 10분) */}
      <RoundBox size={[0.025, r * 0.5, 0.01]} position={[-r * 0.16, r * 0.14, t * 0.6 + 0.03]} rotation={[0, 0, 0.95]} radius={0.004} color={palette.woodDark} shadow={false} />
      <RoundBox size={[0.02, r * 0.66, 0.01]} position={[r * 0.2, r * 0.22, t * 0.6 + 0.035]} rotation={[0, 0, -0.95]} radius={0.004} color={palette.woodDark} shadow={false} />
      <Ball radius={0.025} position={[0, 0, t * 0.6 + 0.04]} color={palette.woodDark} shadow={false} />
    </group>
  );
}

/** 벽 선반: 판 + 받침 두 개 + 작은 화분·액자. 원점 = 벽 안쪽 면, 선반 윗면 높이 */
export function WallShelf({ piece, theme }: { piece: FurniturePiece; theme: InteriorTheme }) {
  const { width: w, depth: d } = piece;
  return (
    <group>
      <RoundBox size={[w, 0.04, d]} position={[0, -0.02, d / 2]} radius={0.012} color={theme.wood} />
      {[-1, 1].map((s) => (
        <RoundBox key={s} size={[0.04, 0.14, d * 0.8]} position={[s * (w / 2 - 0.12), -0.1, d * 0.4]} radius={0.01} color={theme.woodDark} shadow={false} />
      ))}
      <group position={[-w / 2 + 0.17, 0, d / 2]}>
        <SmallPlant theme={theme} />
      </group>
      <RoundBox size={[0.2, 0.24, 0.03]} position={[0.05, 0.12, 0.05]} rotation={[-0.12, 0, 0]} radius={0.01} color={palette.woodDark} shadow={false} />
      <RoundBox size={[0.15, 0.18, 0.02]} position={[0.05, 0.125, 0.068]} rotation={[-0.12, 0, 0]} radius={0.005} color={theme.flower[0]} shadow={false} />
      <Ball radius={0.06} position={[w / 2 - 0.15, 0.06, d / 2]} color={theme.accent} shadow={false} />
    </group>
  );
}
