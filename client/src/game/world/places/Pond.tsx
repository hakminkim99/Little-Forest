import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { createRng, POND } from '@little-forest/shared';
import { palette, pick } from '../../theme/palette';
import { LowPolyMaterial } from '../../theme/materials';
import { injectWaterSparkle, WATER_CACHE_KEY } from '../../environment/waterSparkle';

const waterKey = () => WATER_CACHE_KEY;

/** 각도(도)가 이 범위면 돌을 놓지 않는다: 강이 빠져나가는 쪽, 길이 들어오는 쪽 */
const OPENINGS_DEG = [
  [15, 55],
  [-55, -20],
];

/** 작은 연못: 모래 둔치, 물, 테두리 돌, 연잎, 부들 */
export function Pond() {
  const deco = useMemo(() => {
    const rng = createRng(31);
    const stones: { x: number; z: number; s: number; r: number; c: number }[] = [];
    for (let i = 0; i < 26; i++) {
      const deg = (i / 26) * 360 - 180;
      if (OPENINGS_DEG.some(([a, b]) => deg > a && deg < b)) continue;
      const a = (deg * Math.PI) / 180;
      const rad = POND.waterRadius + 0.25 + rng() * 0.25;
      stones.push({ x: Math.cos(a) * rad, z: Math.sin(a) * rad, s: 0.25 + rng() * 0.22, r: rng() * 6, c: i });
    }
    const lilies = Array.from({ length: 6 }, (_, i) => {
      const a = rng() * Math.PI * 2;
      const rad = 1 + rng() * (POND.waterRadius - 2);
      return { x: Math.cos(a) * rad, z: Math.sin(a) * rad, s: 0.35 + rng() * 0.2, flower: i % 2 === 0, phase: rng() * 6 };
    });
    const reeds = Array.from({ length: 9 }, () => {
      const a = Math.PI * (0.85 + rng() * 0.35); // 서쪽 가장자리
      const rad = POND.waterRadius - 0.3 + rng() * 0.6;
      return { x: Math.cos(a) * rad, z: Math.sin(a) * rad, h: 0.9 + rng() * 0.6, tilt: (rng() - 0.5) * 0.25 };
    });
    return { stones, lilies, reeds };
  }, []);

  const lilyGroup = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    lilyGroup.current?.children.forEach((child, i) => {
      const l = deco.lilies[i];
      child.position.y = 0.06 + Math.sin(clock.elapsedTime * 1.2 + l.phase) * 0.012;
      child.rotation.y = l.phase + Math.sin(clock.elapsedTime * 0.3 + l.phase) * 0.15;
    });
  });

  return (
    <group position={[POND.x, 0, POND.z]}>
      <mesh rotation-x={-Math.PI / 2} position-y={0.011} receiveShadow>
        <circleGeometry args={[POND.bankRadius, 28]} />
        <LowPolyMaterial color={palette.bank} roughness={1} />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} position-y={0.04} receiveShadow>
        <circleGeometry args={[POND.waterRadius, 28]} />
        {/* 업데이트 16: 반짝이는 물결 (셰이더를 바꾼 재질이라 StaticMerge 가 합치지 않고 그대로 둔다) */}
        <meshStandardMaterial color={palette.water} emissive={palette.water} emissiveIntensity={0.08} roughness={0.35} onBeforeCompile={injectWaterSparkle} customProgramCacheKey={waterKey} />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} position-y={0.042}>
        <circleGeometry args={[POND.waterRadius * 0.6, 24]} />
        <meshStandardMaterial color={palette.waterDeep} transparent opacity={0.6} roughness={0.35} />
      </mesh>

      {deco.stones.map((s, i) => (
        <mesh key={i} position={[s.x, 0.08, s.z]} rotation={[s.r, s.r * 2, 0]} scale={[s.s * 1.3, s.s * 0.8, s.s]} castShadow receiveShadow>
          <dodecahedronGeometry args={[1, 0]} />
          <LowPolyMaterial color={pick(palette.rock, s.c)} />
        </mesh>
      ))}

      <group ref={lilyGroup} userData={{ dynamic: true }}>
        {deco.lilies.map((l, i) => (
          <group key={i} position={[l.x, 0.06, l.z]}>
            <mesh scale={[l.s, 1, l.s]} receiveShadow>
              <cylinderGeometry args={[1, 1, 0.03, 9, 1, false, 0.4, Math.PI * 2 - 0.5]} />
              <LowPolyMaterial color={palette.lily} />
            </mesh>
            {l.flower && (
              <mesh position={[0.05, 0.08, 0.05]} castShadow>
                <coneGeometry args={[0.12, 0.16, 6]} />
                <LowPolyMaterial color={palette.flower[0]} />
              </mesh>
            )}
          </group>
        ))}
      </group>

      {deco.reeds.map((r, i) => (
        <group key={i} position={[r.x, 0, r.z]} rotation-z={r.tilt}>
          <mesh position-y={r.h / 2} castShadow>
            <cylinderGeometry args={[0.025, 0.035, r.h, 4]} />
            <LowPolyMaterial color={palette.stem} />
          </mesh>
          <mesh position-y={r.h - 0.05} castShadow>
            <capsuleGeometry args={[0.06, 0.18, 2, 6]} />
            <LowPolyMaterial color={palette.woodDark} />
          </mesh>
        </group>
      ))}
    </group>
  );
}
