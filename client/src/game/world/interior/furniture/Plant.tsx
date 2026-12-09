import type { FurniturePiece } from '@little-forest/shared';
import { palette } from '../../../theme/palette';
import { Ball, Cylinder } from './parts';
import type { InteriorTheme } from './themes';

/** 바닥에 놓는 큰 화분: 둥근 잎 뭉치 (복숭아색 집은 꽃이 핀다) */
export function Plant({ piece, theme }: { piece: FurniturePiece; theme: InteriorTheme }) {
  const { width: w, height: h } = piece;
  const r = w / 2;
  const potH = h * 0.36;
  return (
    <group>
      <Cylinder top={r * 0.82} bottom={r * 0.62} height={potH} segments={10} position={[0, potH / 2, 0]} color={theme.pot} />
      <Cylinder top={r * 0.86} height={0.05} segments={10} position={[0, potH, 0]} color={theme.pot} shadow={false} />
      <Cylinder top={r * 0.72} height={0.02} segments={10} position={[0, potH + 0.02, 0]} color={palette.soil} shadow={false} />
      <Ball radius={r * 0.85} position={[0, potH + r * 0.85, 0]} color={theme.leaf[0]} />
      <Ball radius={r * 0.6} position={[r * 0.35, potH + r * 1.6, 0.05]} color={theme.leaf[1]} />
      <Ball radius={r * 0.55} position={[-r * 0.3, potH + r * 1.5, -0.08]} color={theme.leaf[2]} />
      {theme.rounded &&
        theme.flower.map((c, i) => {
          const a = i * 2.1 + 0.4;
          return <Ball key={c} radius={0.05} position={[Math.cos(a) * r * 0.6, potH + r * 1.3 + i * 0.08, Math.sin(a) * r * 0.6]} color={c} shadow={false} />;
        })}
    </group>
  );
}

/** 탁자·책장 위 작은 화분 */
export function SmallPlant({ theme }: { theme: InteriorTheme }) {
  return (
    <group>
      <Cylinder top={0.075} bottom={0.06} height={0.1} segments={8} position={[0, 0.05, 0]} color={theme.pot} shadow={false} />
      <Ball radius={0.09} position={[0, 0.17, 0]} color={theme.leaf[0]} shadow={false} />
      <Ball radius={0.06} position={[0.05, 0.24, 0.02]} color={theme.leaf[1]} shadow={false} />
    </group>
  );
}

/** 꽃이 꽂힌 화병 */
export function Vase({ theme }: { theme: InteriorTheme }) {
  const stems = [
    [-0.05, 0.3, 0.02],
    [0.04, 0.34, -0.02],
    [0.0, 0.38, 0.04],
  ] as const;
  return (
    <group>
      <Cylinder top={0.045} bottom={0.075} height={0.2} segments={10} position={[0, 0.1, 0]} color="#fff6ea" />
      <Cylinder top={0.05} height={0.03} segments={10} position={[0, 0.2, 0]} color={theme.accent} shadow={false} />
      {stems.map(([x, y, z], i) => (
        <group key={i}>
          <Cylinder top={0.008} height={y - 0.18} segments={4} position={[x / 2, 0.18 + (y - 0.18) / 2, z / 2]} color={palette.stem} shadow={false} />
          <Ball radius={0.045} position={[x, y, z]} color={theme.flower[i % theme.flower.length]} shadow={false} />
          <Ball radius={0.018} position={[x, y + 0.01, z + 0.035]} color={palette.flowerCenter} shadow={false} />
        </group>
      ))}
    </group>
  );
}
