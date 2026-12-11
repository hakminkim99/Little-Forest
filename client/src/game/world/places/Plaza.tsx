import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import type * as THREE from 'three';
import { PLAZA } from '@little-forest/shared';
import { palette } from '../../theme/palette';
import { LowPolyMaterial } from '../../theme/materials';

const TILE_WEDGES = 12;

/**
 * 중앙 광장: 원형 돌바닥 + 부채꼴 타일 + 분수. 벤치·가로등은 Decor 에서 그린다.
 * 캐릭터는 지면(y=0)에 서므로 바닥 윗면을 길(0.018)과 비슷하게 아주 얇게 올린다 — 더 높으면 발이 바닥에 묻힌다.
 */
const FLOOR_TOP = 0.022;
const TILE_TOP = 0.03;
const SLAB = 0.12;
export function Plaza() {
  const spout = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    if (!spout.current) return;
    const t = clock.elapsedTime;
    spout.current.scale.set(1, 1 + Math.sin(t * 3) * 0.12, 1);
  });

  const wedge = (Math.PI * 2) / TILE_WEDGES;

  return (
    <group position={[PLAZA.x, 0, PLAZA.z]}>
      <mesh position-y={FLOOR_TOP - SLAB / 2} receiveShadow>
        <cylinderGeometry args={[PLAZA.radius, PLAZA.radius + 0.15, SLAB, 40]} />
        <LowPolyMaterial color={palette.stone} />
      </mesh>
      {Array.from({ length: TILE_WEDGES }, (_, i) => (
        <mesh key={i} position-y={TILE_TOP - SLAB / 2} receiveShadow>
          <cylinderGeometry args={[4.4, 4.4, SLAB, 4, 1, false, i * wedge, wedge]} />
          <LowPolyMaterial color={i % 2 === 0 ? palette.stoneAlt : palette.stone} />
        </mesh>
      ))}

      {/* 분수 */}
      <mesh position-y={0.285} castShadow receiveShadow>
        <cylinderGeometry args={[PLAZA.fountainRadius, PLAZA.fountainRadius + 0.1, 0.57, 16]} />
        <LowPolyMaterial color={palette.stoneDark} />
      </mesh>
      <mesh position-y={0.55}>
        <cylinderGeometry args={[PLAZA.fountainRadius - 0.18, PLAZA.fountainRadius - 0.18, 0.04, 16]} />
        <meshStandardMaterial color={palette.water} emissive={palette.water} emissiveIntensity={0.15} roughness={0.3} />
      </mesh>
      <mesh position-y={1.0} castShadow>
        <cylinderGeometry args={[0.2, 0.3, 1.0, 8]} />
        <LowPolyMaterial color={palette.stone} />
      </mesh>
      <mesh position-y={1.5} castShadow>
        <cylinderGeometry args={[0.7, 0.35, 0.28, 12]} />
        <LowPolyMaterial color={palette.stone} />
      </mesh>
      <mesh position-y={1.65}>
        <cylinderGeometry args={[0.6, 0.6, 0.03, 12]} />
        <meshStandardMaterial color={palette.water} emissive={palette.water} emissiveIntensity={0.15} roughness={0.3} />
      </mesh>
      <mesh ref={spout} position-y={1.85} userData={{ dynamic: true }}>
        <icosahedronGeometry args={[0.18, 1]} />
        <meshStandardMaterial color={palette.water} emissive={palette.foam} emissiveIntensity={0.3} transparent opacity={0.85} />
      </mesh>
    </group>
  );
}
