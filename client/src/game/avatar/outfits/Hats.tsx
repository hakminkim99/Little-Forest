import type { OutfitDef } from '@little-forest/shared';
import { useFrame } from '@react-three/fiber';
import { useRef } from 'react';
import type * as THREE from 'three';
import { Cloth } from './Cloth';

/**
 * 업데이트 22-A: 모자 (도형 2~4개). 원점 = 머리 꼭대기에 닿는 자리, 위쪽 +y.
 * 크기·기울기는 부르는 쪽(OutfitParts)이 종에 맞춰 준다.
 */
export function Hat({ def }: { def: OutfitDef }) {
  const { main, sub, accent } = def.colors;
  switch (def.id) {
    case 'straw_hat':
      return (
        <group>
          <mesh position-y={0.01} castShadow>
            <cylinderGeometry args={[0.44, 0.46, 0.03, 28]} />
            <Cloth color={main} />
          </mesh>
          <mesh position-y={0.1}>
            <cylinderGeometry args={[0.22, 0.26, 0.17, 22]} />
            <Cloth color={sub} />
          </mesh>
          <mesh position-y={0.05}>
            <cylinderGeometry args={[0.265, 0.265, 0.05, 22]} />
            <Cloth color={accent} />
          </mesh>
        </group>
      );
    case 'flower_crown':
      return (
        <group position-y={0.02}>
          <mesh rotation-x={Math.PI / 2}>
            <torusGeometry args={[0.3, 0.035, 8, 28]} />
            <Cloth color={main} />
          </mesh>
          {[-0.9, 0, 0.9].map((a, i) => (
            <mesh key={a} position={[Math.sin(a) * 0.3, 0.03, Math.cos(a) * 0.3]} scale={[1, 0.7, 1]}>
              <sphereGeometry args={[i === 1 ? 0.08 : 0.065, 12, 10]} />
              <Cloth color={i === 1 ? accent : sub} />
            </mesh>
          ))}
        </group>
      );
    case 'knit_hat':
      return (
        <group position-y={-0.08}>
          <mesh castShadow>
            <sphereGeometry args={[0.37, 24, 14, 0, Math.PI * 2, 0, Math.PI / 2]} />
            <Cloth color={main} roughness={0.9} />
          </mesh>
          <mesh rotation-x={Math.PI / 2} position-y={0.02}>
            <torusGeometry args={[0.36, 0.05, 8, 26]} />
            <Cloth color={sub} roughness={0.9} />
          </mesh>
          <mesh position-y={0.4}>
            <sphereGeometry args={[0.09, 12, 10]} />
            <Cloth color={accent} roughness={0.95} />
          </mesh>
        </group>
      );
    case 'acorn_cap':
      return (
        <group position-y={-0.06}>
          <mesh scale={[1, 0.62, 1]} castShadow>
            <sphereGeometry args={[0.38, 24, 14, 0, Math.PI * 2, 0, Math.PI / 2]} />
            <Cloth color={main} roughness={0.85} />
          </mesh>
          <mesh rotation-x={Math.PI / 2} position-y={0.02}>
            <torusGeometry args={[0.37, 0.04, 8, 26]} />
            <Cloth color={sub} roughness={0.85} />
          </mesh>
          <mesh position-y={0.28}>
            <cylinderGeometry args={[0.025, 0.035, 0.12, 8]} />
            <Cloth color={accent} />
          </mesh>
        </group>
      );
    case 'wizard_hat':
      return (
        <group>
          <mesh position-y={0.01} castShadow>
            <cylinderGeometry args={[0.44, 0.46, 0.03, 28]} />
            <Cloth color={sub} />
          </mesh>
          <mesh position-y={0.32} rotation-z={0.12} castShadow>
            <coneGeometry args={[0.27, 0.62, 20]} />
            <Cloth color={main} />
          </mesh>
          <mesh position={[0.1, 0.3, 0.2]} rotation-z={0.4}>
            <octahedronGeometry args={[0.06]} />
            <meshStandardMaterial color={accent} emissive={accent} emissiveIntensity={0.35} roughness={0.4} />
          </mesh>
        </group>
      );
    case 'angel_halo':
      return <AngelHalo main={main} sub={sub} />;
    case 'santa_hat':
      return <SantaHat main={main} sub={sub} accent={accent} />;
    default:
      return null;
  }
}

/** 업데이트 23-A: 천사링 — 머리 위에 뜬 금빛 고리. 은은하게 빛나며 둥실 (useFrame + ref) */
function AngelHalo({ main, sub }: { main: string; sub: string }) {
  const ring = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    if (ring.current) ring.current.position.y = 0.2 + Math.sin(clock.elapsedTime * 2) * 0.025;
  });
  return (
    <group ref={ring} position-y={0.2}>
      <mesh rotation-x={Math.PI / 2}>
        <torusGeometry args={[0.24, 0.035, 10, 32]} />
        <meshStandardMaterial color={main} emissive={sub} emissiveIntensity={0.85} roughness={0.3} metalness={0.2} toneMapped={false} />
      </mesh>
    </group>
  );
}

/** 업데이트 23-A: 산타모자 — 흰 털 테 + 뒤로 처진 빨간 고깔 + 끝 방울 (방울이 살짝 흔들린다) */
function SantaHat({ main, sub, accent }: { main: string; sub: string; accent: string }) {
  const tip = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    if (tip.current) tip.current.rotation.z = -0.25 + Math.sin(clock.elapsedTime * 2.4) * 0.12;
  });
  return (
    <group position-y={-0.05}>
      <mesh castShadow>
        <sphereGeometry args={[0.36, 24, 14, 0, Math.PI * 2, 0, Math.PI / 2]} />
        <Cloth color={main} />
      </mesh>
      <mesh rotation-x={Math.PI / 2} position-y={0.02}>
        <torusGeometry args={[0.36, 0.065, 10, 28]} />
        <Cloth color={sub} roughness={0.95} />
      </mesh>
      {/* 고깔: 위에서 뒤쪽 옆으로 처진다 */}
      <group position-y={0.3} rotation-x={-0.35}>
        <group ref={tip} rotation-z={-0.25}>
          <mesh position-y={0.14} castShadow>
            <coneGeometry args={[0.2, 0.36, 18]} />
            <Cloth color={main} />
          </mesh>
          <mesh position-y={0.34}>
            <sphereGeometry args={[0.075, 14, 10]} />
            <Cloth color={accent} roughness={0.95} />
          </mesh>
        </group>
      </group>
    </group>
  );
}
