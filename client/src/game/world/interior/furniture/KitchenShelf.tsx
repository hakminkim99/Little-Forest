import type { FurniturePiece } from '@little-forest/shared';
import { palette } from '../../../theme/palette';
import { Ball, Cylinder, RoundBox } from './parts';
import { SmallPlant } from './Plant';
import type { InteriorTheme } from './themes';

const COUNTER_H = 0.86;

/** 간단한 주방 선반: 아래 찬장(문) + 원목 상판 + 위쪽 열린 선반 두 칸 + 병·그릇·주전자·작은 화분. 앞 = 로컬 +z */
export function KitchenShelf({ piece, theme }: { piece: FurniturePiece; theme: InteriorTheme }) {
  const { width: w, depth: d, height: h } = piece;
  const doors = w > 1.4 ? 3 : 2;
  const doorW = (w - 0.1) / doors;
  const upperD = d * 0.55;
  const upperZ = -d / 2 + upperD / 2;
  const shelfYs = [COUNTER_H + (h - COUNTER_H) * 0.45, h - 0.03];
  return (
    <group>
      {/* 아래 찬장 */}
      <RoundBox size={[w, COUNTER_H - 0.05, d]} position={[0, (COUNTER_H - 0.05) / 2, 0]} radius={0.04} color={theme.counter} />
      {Array.from({ length: doors }, (_, i) => (
        <group key={i} position={[-w / 2 + 0.05 + doorW * (i + 0.5), (COUNTER_H - 0.05) / 2 + 0.02, d / 2 + 0.005]}>
          <RoundBox size={[doorW - 0.06, COUNTER_H - 0.22, 0.03]} radius={0.02} color={theme.counterDoor} shadow={false} />
          <Ball radius={0.025} position={[0, 0.2, 0.03]} color={theme.woodDark} shadow={false} />
        </group>
      ))}
      <RoundBox size={[w + 0.04, 0.05, d + 0.04]} position={[0, COUNTER_H - 0.025, 0]} radius={0.02} color={theme.woodLight} />
      {/* 위쪽 열린 선반: 뒤판 + 양옆 + 선반 두 칸 */}
      <RoundBox size={[w, h - COUNTER_H, 0.03]} position={[0, COUNTER_H + (h - COUNTER_H) / 2, -d / 2 + 0.015]} radius={0.01} color={theme.counter} shadow={false} />
      {[-1, 1].map((side) => (
        <RoundBox key={side} size={[0.04, h - COUNTER_H, upperD]} position={[side * (w / 2 - 0.02), COUNTER_H + (h - COUNTER_H) / 2, upperZ]} radius={0.012} color={theme.wood} />
      ))}
      {shelfYs.map((y) => (
        <RoundBox key={y} size={[w - 0.04, 0.035, upperD]} position={[0, y, upperZ]} radius={0.01} color={theme.wood} shadow={false} />
      ))}
      {/* 선반 위: 병 세 개 / 접시 */}
      {[theme.accent, theme.counterDoor, '#fff6ea'].map((c, i) => (
        <group key={c} position={[-w / 2 + 0.2 + i * 0.16, shelfYs[0] + 0.02, upperZ]}>
          <Cylinder top={0.045} height={0.14} segments={8} position={[0, 0.07, 0]} color={c} shadow={false} />
          <Cylinder top={0.03} height={0.03} segments={8} position={[0, 0.155, 0]} color={theme.woodDark} shadow={false} />
        </group>
      ))}
      {[0, 1].map((i) => (
        <Cylinder key={i} top={0.1} height={0.02} segments={12} position={[w / 2 - 0.22, shelfYs[0] + 0.03 + i * 0.025, upperZ]} color="#ffffff" shadow={false} />
      ))}
      {/* 상판 위: 주전자 + 도마 + 작은 화분 */}
      <group position={[-w / 2 + 0.28, COUNTER_H, 0.04]}>
        <Ball radius={0.1} detail={1} position={[0, 0.09, 0]} scale={[1, 0.85, 1]} color={theme.accent} />
        <Cylinder top={0.04} height={0.03} segments={8} position={[0, 0.17, 0]} color={palette.woodDark} shadow={false} />
        <Cylinder top={0.015} bottom={0.025} height={0.12} segments={5} position={[0.1, 0.1, 0]} rotation={[0, 0, -0.9]} color={theme.accent} shadow={false} />
      </group>
      <RoundBox size={[0.34, 0.025, 0.22]} position={[0.05, COUNTER_H + 0.012, 0.04]} rotation={[0, 0.15, 0]} radius={0.01} color={theme.woodLight} shadow={false} />
      <group position={[w / 2 - 0.2, COUNTER_H, 0.02]}>
        <SmallPlant theme={theme} />
      </group>
    </group>
  );
}
