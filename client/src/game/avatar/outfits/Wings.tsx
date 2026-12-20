import { useFrame } from '@react-three/fiber';
import { useRef } from 'react';
import type * as THREE from 'three';
import { Cloth } from './Cloth';

/**
 * 업데이트 23-A: 등에 붙는 날개 한 쌍 (천사옷 = 깃털 날개, 악마날개 = 박쥐 날개).
 * 몸통 묶음 안, 원점 = 등 가운데(OutfitAnchor.back). 천천히 파닥인다 (useFrame + ref, React 상태 없음).
 * 등에 멘 칼(SwordOnBack)과 겹치지 않게 양옆으로 벌려 둔다.
 */
export function Wings({ kind, main, sub, scale = 1 }: { kind: 'angel' | 'devil'; main: string; sub: string; scale?: number }) {
  const left = useRef<THREE.Group>(null);
  const right = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    const flap = Math.sin(t * (kind === 'angel' ? 2.2 : 3)) * 0.18;
    if (left.current) left.current.rotation.y = -0.45 - flap;
    if (right.current) right.current.rotation.y = 0.45 + flap;
  });
  return (
    <group scale={scale}>
      {[-1, 1].map((side) => (
        <group key={side} ref={side < 0 ? left : right} position={[side * 0.1, 0, 0]}>
          {kind === 'angel' ? <AngelWing side={side} main={main} sub={sub} /> : <DevilWing side={side} main={main} sub={sub} />}
        </group>
      ))}
    </group>
  );
}

/** 깃털 날개: 둥근 깃 세 겹 (위가 크고 아래로 작아진다) */
function AngelWing({ side, main, sub }: { side: number; main: string; sub: string }) {
  return (
    <group>
      {[0, 1, 2].map((i) => (
        <mesh key={i} position={[side * (0.13 + i * 0.05), 0.08 - i * 0.07, -0.02 - i * 0.01]} rotation-z={side * (0.5 + i * 0.25)} scale={[1, 0.45, 0.22]} castShadow>
          <sphereGeometry args={[0.15 - i * 0.025, 14, 10]} />
          <Cloth color={i === 0 ? sub : main} roughness={0.85} />
        </mesh>
      ))}
    </group>
  );
}

/** 박쥐 날개: 뼈대 두 줄 + 얇은 막 세 장 */
function DevilWing({ side, main, sub }: { side: number; main: string; sub: string }) {
  return (
    <group>
      <mesh position={[side * 0.14, 0.12, -0.02]} rotation-z={side * -1.0}>
        <capsuleGeometry args={[0.018, 0.26, 4, 8]} />
        <Cloth color={sub} />
      </mesh>
      {[0, 1, 2].map((i) => (
        <mesh key={i} position={[side * (0.12 + i * 0.07), 0.04 - i * 0.025, -0.02]} rotation-z={side * (0.15 + i * 0.3)} scale={[1, 1, 0.12]}>
          <coneGeometry args={[0.07, 0.24, 3]} />
          <Cloth color={main} roughness={0.55} />
        </mesh>
      ))}
    </group>
  );
}
