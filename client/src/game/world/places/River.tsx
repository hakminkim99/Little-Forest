import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { RIVER } from '@little-forest/shared';
import { createRibbonGeometry } from '../geometry/ribbon';
import { palette } from '../../theme/palette';
import { LowPolyMaterial } from '../../theme/materials';
import { injectWaterSparkle, WATER_CACHE_KEY } from '../../environment/waterSparkle';

const waterKey = () => WATER_CACHE_KEY;

/** 연못에서 흘러나와 섬 가장자리의 작은 폭포를 지나 바다로 가는 개울 */
export function River() {
  const geo = useMemo(
    () => ({
      bank: createRibbonGeometry(RIVER.points, RIVER.width + 1.1),
      water: createRibbonGeometry(RIVER.points, RIVER.width),
      mouth: createRibbonGeometry(RIVER.mouth, RIVER.width * 0.9),
    }),
    [],
  );

  // 폭포 위치·방향: 강 마지막 구간의 방향
  const pts = RIVER.points;
  const end = pts[pts.length - 1];
  const before = pts[pts.length - 2];
  const fallRotY = Math.atan2(end.x - before.x, end.z - before.z);

  const waterMat = useRef<THREE.MeshStandardMaterial>(null);
  useFrame(({ clock }) => {
    if (waterMat.current) waterMat.current.emissiveIntensity = 0.08 + Math.sin(clock.elapsedTime * 1.5) * 0.04;
  });

  return (
    <group>
      <mesh geometry={geo.bank} position-y={0.01} receiveShadow>
        <LowPolyMaterial color={palette.bank} roughness={1} />
      </mesh>
      <mesh geometry={geo.water} position-y={0.035} receiveShadow>
        <meshStandardMaterial
          ref={waterMat}
          color={palette.water}
          emissive={palette.water}
          emissiveIntensity={0.08}
          roughness={0.35}
          metalness={0}
          onBeforeCompile={injectWaterSparkle}
          customProgramCacheKey={waterKey}
        />
      </mesh>
      {/* 섬 가장자리 폭포 */}
      <mesh position={[end.x, -0.32, end.z]} rotation-y={fallRotY}>
        <boxGeometry args={[RIVER.width * 0.9, 0.72, 0.25]} />
        <meshStandardMaterial color={palette.water} emissive={palette.foam} emissiveIntensity={0.2} transparent opacity={0.85} />
      </mesh>
      {/* 해변을 지나 바다로 */}
      <mesh geometry={geo.mouth} position-y={-0.585} receiveShadow>
        <meshStandardMaterial color={palette.water} flatShading roughness={0.4} metalness={0} onBeforeCompile={injectWaterSparkle} customProgramCacheKey={waterKey} />
      </mesh>
    </group>
  );
}
