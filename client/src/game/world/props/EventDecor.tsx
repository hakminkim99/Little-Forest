import { memo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { PLAZA } from '@little-forest/shared';
import { useEventStore } from '../../event/eventStore';

/**
 * 업데이트 21-B: 마을 이벤트가 열려 있는 동안 광장 가장자리에 나타나는 장식 (깃발·꽃).
 * 서버가 보낸 열린 이벤트(eventStore)로 켜고 끈다. 걷는 길을 막지 않는 가는 기둥이고 충돌체는 없다.
 * 기본 도형만 쓴다 (외부 에셋 없음). 바람에 살랑이는 움직임은 ref 로 직접 바꾼다 (React 상태 아님).
 */
const SPOTS = Array.from({ length: 6 }, (_, i) => {
  const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
  const r = PLAZA.radius + 0.5;
  return { x: PLAZA.x + Math.cos(a) * r, z: PLAZA.z + Math.sin(a) * r, a };
});

export function EventDecor() {
  const id = useEventStore((s) => s.event?.id ?? '');
  if (id === 'weekend_fishing') return <group>{SPOTS.map((s, i) => <FishingBanner key={i} x={s.x} z={s.z} color={FLAG_COLORS[i % FLAG_COLORS.length]!} />)}</group>;
  if (id === 'flower_festival') return <group>{SPOTS.map((s, i) => <FlowerBush key={i} x={s.x} z={s.z} color={PETALS[i % PETALS.length]!} />)}</group>;
  return null;
}

const FLAG_COLORS = ['#8ec5f0', '#ffd36e', '#ff9eb5', '#9fd88a'];
const PETALS = ['#ff9eb5', '#ffd36e', '#b9a3ec', '#ffb08a'];

const FishingBanner = memo(function FishingBanner({ x, z, color }: { x: number; z: number; color: string }) {
  const flag = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    if (flag.current) flag.current.rotation.y = Math.sin(clock.elapsedTime * 2 + x) * 0.25;
  });
  return (
    <group position={[x, 0, z]}>
      <mesh position={[0, 1.1, 0]} castShadow>
        <cylinderGeometry args={[0.04, 0.05, 2.2, 6]} />
        <meshStandardMaterial color="#c99d74" />
      </mesh>
      <mesh ref={flag} position={[0.35, 1.85, 0]}>
        <planeGeometry args={[0.7, 0.4]} />
        <meshStandardMaterial color={color} side={THREE.DoubleSide} roughness={0.7} />
      </mesh>
      <mesh position={[0, 2.22, 0]}>
        <sphereGeometry args={[0.07, 8, 6]} />
        <meshStandardMaterial color="#ffffff" />
      </mesh>
    </group>
  );
});

const FlowerBush = memo(function FlowerBush({ x, z, color }: { x: number; z: number; color: string }) {
  return (
    <group position={[x, 0, z]}>
      <mesh position={[0, 0.25, 0]} castShadow>
        <sphereGeometry args={[0.42, 10, 8]} />
        <meshStandardMaterial color="#6fb35d" roughness={0.9} />
      </mesh>
      {[0, 1, 2, 3, 4].map((i) => {
        const a = (i / 5) * Math.PI * 2;
        return (
          <mesh key={i} position={[Math.cos(a) * 0.3, 0.42 + (i % 2) * 0.08, Math.sin(a) * 0.3]}>
            <sphereGeometry args={[0.1, 8, 6]} />
            <meshStandardMaterial color={color} roughness={0.6} />
          </mesh>
        );
      })}
    </group>
  );
});
