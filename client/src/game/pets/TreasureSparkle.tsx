import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { groundHeightAt } from '@little-forest/shared';
import { useNetworkStore } from '../../net/networkStore';
import { liveTreasure, usePetTreasureStore } from '../../pets/petTreasureStore';
import { palette } from '../theme/palette';

/**
 * 업데이트 19-B: 내 반려동물이 찾은 보물 자리 — 땅 위에서 반짝이는 표시 (마을 야외에서만, 60초 뒤 조용히 사라진다).
 * 흔들림·깜빡임은 useFrame 에서 (React 상태가 아님). 줍는 것은 E 대상(interactables)이 맡는다.
 */
export function TreasureSparkle() {
  const spot = usePetTreasureStore((s) => s.spot);
  const space = useNetworkStore((s) => s.selfSpace);
  const group = useRef<THREE.Group>(null);
  const star = useRef<THREE.Mesh>(null);
  const ring = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    const g = group.current;
    if (!g) return;
    const live = liveTreasure(usePetTreasureStore.getState().spot, Date.now());
    g.visible = !!live && space === '';
    if (!live) return;
    const t = clock.elapsedTime;
    // 사라질 때가 가까워지면 깜빡깜빡
    const left = live.expiresAt - Date.now();
    if (left < 8000) g.visible = Math.sin(t * 14) > -0.3;
    g.position.set(live.x, groundHeightAt(live.x, live.z), live.z);
    if (star.current) {
      star.current.position.y = 0.45 + Math.sin(t * 2.4) * 0.08;
      star.current.rotation.y = t * 1.8;
      star.current.scale.setScalar(1 + Math.sin(t * 5) * 0.12);
    }
    if (ring.current) ring.current.scale.setScalar(1 + ((t * 0.9) % 1) * 0.8);
  });
  if (!spot) return null;
  return (
    <group ref={group} visible={false}>
      <mesh ref={star}>
        <octahedronGeometry args={[0.16, 0]} />
        <meshStandardMaterial color={palette.treasureSparkle} emissive={palette.treasureGlow} emissiveIntensity={1.4} />
      </mesh>
      <mesh ref={ring} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.03, 0]}>
        <ringGeometry args={[0.22, 0.3, 24]} />
        <meshBasicMaterial color={palette.treasureGlow} transparent opacity={0.55} depthWrite={false} />
      </mesh>
      <pointLight color={palette.treasureGlow} intensity={0.6} distance={3} position={[0, 0.5, 0]} />
    </group>
  );
}
