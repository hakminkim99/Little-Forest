import type { OutfitDef } from '@little-forest/shared';
import { useFrame } from '@react-three/fiber';
import { useRef } from 'react';
import type * as THREE from 'three';
import { Cloth } from './Cloth';

/**
 * 업데이트 23-A: 바지 칸. 몸통 묶음 안, 원점 = 꼬리 옷 자리(OutfitAnchor.tail, 엉덩이 뒤).
 * 악마꼬리: 가는 꼬리가 아래→위로 휘고 끝에 하트 모양 끝. 살랑살랑 흔들린다 (useFrame + ref).
 */
export function Bottom({ def }: { def: OutfitDef }) {
  switch (def.id) {
    case 'devil_tail':
      return <DevilTail main={def.colors.main} tip={def.colors.accent} />;
    default:
      return null;
  }
}

const SEGMENTS = 5;

function DevilTail({ main, tip }: { main: string; tip: string }) {
  const swing = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    if (swing.current) swing.current.rotation.y = Math.sin(clock.elapsedTime * 2.6) * 0.35;
  });
  // 마디마다 조금씩 뒤로·위로 휘는 곡선
  const pts = Array.from({ length: SEGMENTS }, (_, i) => {
    const t = i / (SEGMENTS - 1);
    return [0, -0.02 + t * t * 0.32, -t * 0.22] as const;
  });
  return (
    <group ref={swing}>
      {pts.map(([x, y, z], i) => (
        <mesh key={i} position={[x, y, z]} castShadow>
          <sphereGeometry args={[0.026 - i * 0.002, 10, 8]} />
          <Cloth color={main} />
        </mesh>
      ))}
      {pts.slice(1).map(([, y, z], i) => {
        const [, py, pz] = pts[i];
        const dy = y - py;
        const dz = z - pz;
        return (
          <mesh key={`s${i}`} position={[0, (y + py) / 2, (z + pz) / 2]} rotation-x={Math.atan2(-dz, dy)}>
            <cylinderGeometry args={[0.022, 0.024, Math.hypot(dy, dz), 8]} />
            <Cloth color={main} />
          </mesh>
        );
      })}
      {/* 하트 끝: 둥근 공 두 개 + 아래로 뾰족 */}
      <group position={[0, pts[SEGMENTS - 1][1] + 0.05, pts[SEGMENTS - 1][2] - 0.02]}>
        {[-1, 1].map((s) => (
          <mesh key={s} position={[s * 0.028, 0.02, 0]} scale={[1, 1, 0.55]}>
            <sphereGeometry args={[0.038, 12, 10]} />
            <Cloth color={tip} roughness={0.5} />
          </mesh>
        ))}
        <mesh position={[0, -0.025, 0]} rotation-z={Math.PI} scale={[1, 1, 0.55]}>
          <coneGeometry args={[0.062, 0.08, 4]} />
          <Cloth color={tip} roughness={0.5} />
        </mesh>
      </group>
    </group>
  );
}
