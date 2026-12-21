import { memo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import type * as THREE from 'three';
import { palette } from '../../theme/palette';

/**
 * 업데이트 23-C: 포탈 — 천천히 도는 빛 고리 두 개 + 가운데 옅은 빛. 부딪히지 않는다 (안에 서서 E).
 * 모험의 숲 깊은 곳(수정 동굴 가는 길)과 동굴 출구에 같은 모양으로 쓴다. 업데이트 24-B: 광산 1층·깊은 광산 출구에도 (colors 만 다르게). 위치는 부모 그룹의 로컬 좌표.
 * 돌리는 것은 useFrame 안에서 ref 로만 (React 상태 없음).
 */
/** 포탈 색 (업데이트 24-B: 광산 포탈은 따뜻한 주황·보라) */
export interface PortalColors {
  portal: string;
  portalCore: string;
  portalRing: string;
  /** 받침 돌 두 개 [왼쪽, 오른쪽] */
  stones: readonly string[];
}

const CAVE_PORTAL_COLORS: PortalColors = {
  portal: palette.cave.portal,
  portalCore: palette.cave.portalCore,
  portalRing: palette.cave.portalRing,
  stones: [palette.cave.crystal[0], palette.cave.crystal[1]],
};

export const Portal = memo(function Portal({ x, z, rotY, colors = CAVE_PORTAL_COLORS }: { x: number; z: number; rotY: number; colors?: PortalColors }) {
  const outer = useRef<THREE.Mesh>(null);
  const inner = useRef<THREE.Mesh>(null);
  useFrame((_, dt) => {
    if (outer.current) outer.current.rotation.z += dt * 0.6;
    if (inner.current) inner.current.rotation.z -= dt * 0.9;
  });
  return (
    <group position={[x, 0, z]} rotation-y={rotY}>
      {/* 바닥 빛 원 */}
      <mesh position-y={0.02} rotation-x={-Math.PI / 2}>
        <circleGeometry args={[1.1, 24]} />
        <meshBasicMaterial color={colors.portal} transparent opacity={0.45} depthWrite={false} />
      </mesh>
      <group position-y={1.35}>
        <mesh ref={outer}>
          <torusGeometry args={[1.05, 0.09, 6, 28]} />
          <meshBasicMaterial color={colors.portalRing} />
        </mesh>
        <mesh ref={inner} scale={0.78}>
          <torusGeometry args={[1.05, 0.06, 6, 24]} />
          <meshBasicMaterial color={colors.portal} />
        </mesh>
        <mesh>
          <circleGeometry args={[0.85, 24]} />
          <meshBasicMaterial color={colors.portalCore} transparent opacity={0.35} depthWrite={false} side={2} />
        </mesh>
      </group>
      {/* 받침 돌 두 개 */}
      {[-1, 1].map((s) => (
        <mesh key={s} position={[s * 1.15, 0.2, 0]} castShadow>
          <dodecahedronGeometry args={[0.32, 0]} />
          <meshBasicMaterial color={colors.stones[s > 0 ? 1 : 0]} />
        </mesh>
      ))}
    </group>
  );
});
