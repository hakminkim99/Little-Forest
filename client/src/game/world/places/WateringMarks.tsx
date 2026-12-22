import { useEffect, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import type * as THREE from 'three';
import { justWatered } from '../../homeFarm/wateringCanModel';

/** 업데이트 26-A: 밭 칸에 그리는 물 표시 (마을 텃밭·발코니가 같이 쓴다) */

const SPLASH_MS = 1400;
const DROPS = 7;

/** 물을 받은 칸 위로 물방울이 잠깐 떨어진다. 칸 상태만 보고 그리므로 누가 줬든 모두에게 보인다 */
export function WaterSplash({ count }: { count: number | null }) {
  const before = useRef(count);
  const [splash, setSplash] = useState(0);
  useEffect(() => {
    const watered = justWatered(before.current, count);
    before.current = count;
    if (watered) setSplash((n) => n + 1);
  }, [count]);
  useEffect(() => {
    if (!splash) return;
    const id = setTimeout(() => setSplash(0), SPLASH_MS);
    return () => clearTimeout(id);
  }, [splash]);
  return splash ? <Drops key={splash} /> : null;
}

function Drops() {
  const group = useRef<THREE.Group>(null);
  const start = useRef<number | null>(null);
  useFrame(({ clock }) => {
    const g = group.current;
    if (!g) return;
    start.current ??= clock.elapsedTime;
    const t = clock.elapsedTime - start.current;
    g.children.forEach((c, i) => {
      const p = (t * 1.7 + i / DROPS) % 1;
      const a = i * 2.4;
      c.position.set(Math.cos(a) * 0.26, 1.05 - p * 0.95, Math.sin(a) * 0.24);
      c.scale.setScalar(1 - p * 0.4);
    });
  });
  return (
    <group ref={group}>
      {Array.from({ length: DROPS }, (_, i) => (
        <mesh key={i} position={[0, 1.05, 0]}>
          <sphereGeometry args={[0.045, 6, 5]} />
          <meshStandardMaterial color="#8fd0f0" transparent opacity={0.85} />
        </mesh>
      ))}
    </group>
  );
}

const EDGE = 0.05;

/** 지금 물을 주면 이 칸에도 같이 준다는 연한 하늘색 테두리 */
export function NeighborFrame({ width, depth, y }: { width: number; depth: number; y: number }) {
  return (
    <group position-y={y}>
      {[-1, 1].map((d) => (
        <mesh key={`x${d}`} position={[0, 0, (d * depth) / 2]}>
          <boxGeometry args={[width + EDGE, 0.03, EDGE]} />
          <meshBasicMaterial color="#9fdcf7" transparent opacity={0.8} />
        </mesh>
      ))}
      {[-1, 1].map((d) => (
        <mesh key={`z${d}`} position={[(d * width) / 2, 0, 0]}>
          <boxGeometry args={[EDGE, 0.03, depth - EDGE]} />
          <meshBasicMaterial color="#9fdcf7" transparent opacity={0.8} />
        </mesh>
      ))}
    </group>
  );
}
