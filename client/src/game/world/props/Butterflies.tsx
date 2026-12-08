import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { createRng, PLACES } from '@little-forest/shared';
import { palette, pick } from '../../theme/palette';

const field = PLACES.find((p) => p.id === 'flowerField')!;

/** 꽃밭 위를 팔랑팔랑 나는 나비 (장식) */
export function Butterflies({ count = 6 }: { count?: number }) {
  const data = useMemo(() => {
    const rng = createRng(77);
    return Array.from({ length: count }, (_, i) => ({
      phase: rng() * 10,
      speed: 0.35 + rng() * 0.3,
      radius: 1.5 + rng() * 2.5,
      color: pick(palette.flower, i + 1),
    }));
  }, [count]);

  const groups = useRef<(THREE.Group | null)[]>([]);
  const wingGeometry = useMemo(() => new THREE.CircleGeometry(0.14, 5), []);

  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    data.forEach((b, i) => {
      const g = groups.current[i];
      if (!g) return;
      const u = t * b.speed + b.phase;
      const x = field.x + Math.cos(u) * b.radius + Math.sin(u * 2.3) * 0.6;
      const z = field.z + Math.sin(u * 1.3) * b.radius * 0.8;
      const y = 0.9 + Math.sin(u * 3.1) * 0.3;
      g.rotation.y = Math.atan2(x - g.position.x, z - g.position.z);
      g.position.set(x, y, z);
      const flap = Math.sin(t * 18 + b.phase) * 0.9;
      const [left, right] = g.children;
      if (left && right) {
        left.rotation.z = flap;
        right.rotation.z = -flap;
      }
    });
  });

  return (
    <group>
      {data.map((b, i) => (
        <group key={i} ref={(el) => void (groups.current[i] = el)}>
          {[-1, 1].map((side) => (
            <group key={side}>
              <mesh geometry={wingGeometry} position-x={side * 0.12} rotation-x={-Math.PI / 2}>
                <meshStandardMaterial color={b.color} side={THREE.DoubleSide} roughness={0.8} />
              </mesh>
            </group>
          ))}
        </group>
      ))}
    </group>
  );
}
