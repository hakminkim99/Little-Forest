import { memo, useMemo } from 'react';
import { MINE_ENTRANCE } from '@little-forest/shared';
import { palette } from '../../theme/palette';
import { LowPolyMaterial } from '../../theme/materials';
import { StaticMerge } from '../StaticMerge';

/**
 * 마을의 광산 입구 (업데이트 3-A): 바위 언덕에 난 어두운 굴 + 나무 기둥 문틀 + 굴에서 나오는 짧은 레일.
 * 위치·방향·언덕 크기는 shared(MINE_ENTRANCE)가 정한다 → 언덕 충돌체와 그림이 같은 자리. 정면(+z) = 광장 쪽. 업데이트 14부터 섬 서쪽 광산 길 끝.
 */
const { depth: D } = MINE_ENTRANCE;
const HOLE_W = 1.7;
const HOLE_H = 1.9;

function seeded(i: number): number {
  const s = Math.sin(i * 91.7 + 17.3) * 43758.5453;
  return s - Math.floor(s);
}

export const MineEntrance = memo(function MineEntrance() {
  // 언덕을 이루는 바위들 (언덕 상자 안에 들어오게)
  const rocks = useMemo(
    () => [
      { x: 0, y: 1.25, z: -0.25, s: [2.0, 1.45, 1.15] },
      { x: -1.45, y: 0.8, z: 0.05, s: [0.95, 0.95, 0.95] },
      { x: 1.5, y: 0.75, z: 0.0, s: [0.9, 0.9, 0.9] },
      { x: -0.9, y: 2.1, z: -0.4, s: [0.85, 0.7, 0.75] },
      { x: 0.9, y: 2.05, z: -0.35, s: [0.8, 0.7, 0.7] },
      { x: 0.1, y: 2.55, z: -0.5, s: [0.65, 0.5, 0.6] },
      { x: -1.85, y: 0.35, z: 0.55, s: [0.45, 0.4, 0.45] },
      { x: 1.9, y: 0.35, z: 0.6, s: [0.42, 0.38, 0.42] },
    ],
    [],
  );
  return (
    <group position={[MINE_ENTRANCE.x, 0, MINE_ENTRANCE.z]} rotation-y={MINE_ENTRANCE.rotY}>
      <StaticMerge>
        {rocks.map((r, i) => (
          <mesh key={i} position={[r.x, r.y, r.z]} rotation-y={seeded(i) * Math.PI} scale={r.s as [number, number, number]} castShadow receiveShadow>
            <dodecahedronGeometry args={[1, 0]} />
            <LowPolyMaterial color={palette.rock[i % palette.rock.length]} />
          </mesh>
        ))}
        {/* 굴 (어두운 입구) */}
        <mesh position={[0, HOLE_H / 2, D / 2 - 0.02]}>
          <boxGeometry args={[HOLE_W, HOLE_H, 0.1]} />
          <meshBasicMaterial color={palette.mineHole} />
        </mesh>
        {/* 나무 문틀 */}
        {[-1, 1].map((side) => (
          <mesh key={side} position={[side * (HOLE_W / 2 + 0.12), (HOLE_H + 0.2) / 2, D / 2 + 0.08]} castShadow>
            <boxGeometry args={[0.22, HOLE_H + 0.2, 0.22]} />
            <LowPolyMaterial color={palette.woodDark} />
          </mesh>
        ))}
        <mesh position={[0, HOLE_H + 0.18, D / 2 + 0.08]} castShadow>
          <boxGeometry args={[HOLE_W + 0.75, 0.24, 0.26]} />
          <LowPolyMaterial color={palette.wood} />
        </mesh>
        {/* 문틀 위 작은 노란 간판 */}
        <mesh position={[0, HOLE_H + 0.52, D / 2 + 0.12]} castShadow>
          <boxGeometry args={[0.9, 0.36, 0.06]} />
          <LowPolyMaterial color="#f2c46b" />
        </mesh>
        {/* 굴에서 나오는 짧은 레일 */}
        <group position={[0, 0, D / 2 + 0.55]}>
          {[-0.3, 0.3].map((x) => (
            <mesh key={x} position={[x, 0.05, 0]}>
              <boxGeometry args={[0.06, 0.05, 1.2]} />
              <LowPolyMaterial color={palette.mineRail} roughness={0.5} />
            </mesh>
          ))}
          {[-0.45, 0, 0.45].map((z) => (
            <mesh key={z} position={[0, 0.02, z]} receiveShadow>
              <boxGeometry args={[0.9, 0.04, 0.16]} />
              <LowPolyMaterial color={palette.woodDark} />
            </mesh>
          ))}
        </group>
      </StaticMerge>
      {/* 굴 안에서 새어 나오는 따뜻한 불빛 (작은 랜턴) */}
      <mesh position={[HOLE_W / 2 + 0.12, HOLE_H - 0.25, D / 2 + 0.28]}>
        <boxGeometry args={[0.2, 0.24, 0.2]} />
        <meshStandardMaterial color={palette.mineLantern} emissive={palette.mineLantern} emissiveIntensity={1.2} flatShading />
      </mesh>
    </group>
  );
});
