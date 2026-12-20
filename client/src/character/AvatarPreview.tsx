import { useEffect, useRef } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { AvatarAppearance, OutfitState } from '@little-forest/shared';
import { Avatar } from '../game/avatar/Avatar';
import type { AvatarMotion } from '../game/avatar/types';
import { palette } from '../game/theme/palette';
import { LowPolyMaterial } from '../game/theme/materials';

interface AvatarPreviewProps {
  /** 업데이트 22-A: 옷 가게·옷 입기 창의 미리보기는 outfit 을 함께 넘긴다 */
  appearance: AvatarAppearance & { outfit?: OutfitState };
  walking: boolean;
}

/** 캐릭터 만들기 화면의 3D 미리보기: 잔디 받침 위에서 천천히 도는 캐릭터. 드래그하면 직접 돌려 볼 수 있다. */
export function AvatarPreview({ appearance, walking }: AvatarPreviewProps) {
  return (
    <Canvas
      shadows={{ type: THREE.PCFShadowMap }}
      dpr={[1, 2]}
      camera={{ fov: 30, position: [0, 1.7, 6.2] }}
      gl={{ antialias: true, toneMapping: THREE.NeutralToneMapping }}
      onCreated={({ camera }) => camera.lookAt(0, 1.0, 0)}
    >
      <hemisphereLight args={[palette.hemiSky, palette.hemiGround, 1.3]} />
      <directionalLight position={[3, 6, 4]} intensity={2.2} color={palette.sun} castShadow shadow-mapSize={[1024, 1024]} shadow-normalBias={0.03} />
      <Turntable appearance={appearance} walking={walking} />
    </Canvas>
  );
}

function Turntable({ appearance, walking }: AvatarPreviewProps) {
  const group = useRef<THREE.Group>(null);
  const motion = useRef<AvatarMotion>({ speed: 0 });
  const drag = useRef({ active: false, lastX: 0, velocity: 0.4 });

  useEffect(() => {
    motion.current.speed = walking ? 3.5 : 0;
  }, [walking]);

  useFrame((_, dt) => {
    const g = group.current;
    if (!g) return;
    const d = drag.current;
    if (!d.active) d.velocity += (0.4 - d.velocity) * Math.min(1, dt * 2);
    g.rotation.y += d.velocity * Math.min(dt, 0.1);
  });

  return (
    <group
      onPointerDown={(e) => {
        drag.current.active = true;
        drag.current.lastX = e.clientX;
        (e.target as Element).setPointerCapture?.(e.pointerId);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d.active || !group.current) return;
        group.current.rotation.y += (e.clientX - d.lastX) * 0.012;
        d.velocity = 0;
        d.lastX = e.clientX;
      }}
      onPointerUp={() => (drag.current.active = false)}
      onPointerLeave={() => (drag.current.active = false)}
    >
      <group ref={group}>
        <Avatar appearance={appearance} motionRef={motion} showName={false} />
      </group>
      {/* 잔디 받침 */}
      <mesh position-y={-0.12} receiveShadow>
        <cylinderGeometry args={[1.25, 1.35, 0.24, 18]} />
        <LowPolyMaterial color={palette.grass} />
      </mesh>
      {[0, 1, 2, 3, 4, 5].map((i) => {
        const a = (i / 6) * Math.PI * 2 + 0.3;
        return (
          <mesh key={i} position={[Math.cos(a) * 1.05, 0.06, Math.sin(a) * 1.05]}>
            <icosahedronGeometry args={[0.07, 0]} />
            <LowPolyMaterial color={palette.flower[i]} />
          </mesh>
        );
      })}
    </group>
  );
}
