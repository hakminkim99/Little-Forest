import { Canvas } from '@react-three/fiber';
import * as THREE from 'three';
import { palette } from './theme/palette';
import { Lighting } from './environment/Lighting';
import { Clouds, SkyDome } from './environment/Sky';
import { World } from './world/World';
import { PlacedDecorations } from './world/props/PlacedDecorations';
import { CameraRig } from './camera/CameraRig';
import { LocalPlayer } from './player/LocalPlayer';
import { RemotePlayers } from './player/RemotePlayers';
import { Villagers } from './villagers/Villagers';
import { ColliderDebug } from './debug/ColliderDebug';
import { PerfProbe } from './debug/PerfProbe';
import { AdaptiveQuality } from './quality/AdaptiveQuality';
import { SceneReady } from './SceneReady';
import { useUiStore } from '../store/uiStore';
import type { AvatarAppearance } from '@little-forest/shared';

/**
 * 3D 장면 조립. 부모 요소 크기를 그대로 채우며, 창 크기가 바뀌면 R3F 가 자동으로 캔버스·카메라 비율을 맞춘다.
 * 다른 플레이어(<RemotePlayers />)는 게임 서버에서 받은 상태로 그린다.
 */
export function GameCanvas({ appearance }: { appearance: AvatarAppearance }) {
  const showColliders = useUiStore((s) => s.showColliders);

  return (
    <Canvas
      shadows={{ type: THREE.PCFShadowMap }}
      dpr={Math.min(window.devicePixelRatio || 1, 2)}
      camera={{ fov: 45, near: 0.1, far: 500, position: [10, 20, 30] }}
      gl={{ antialias: true, toneMapping: THREE.NeutralToneMapping }}
      onCreated={({ gl }) => gl.setClearColor(palette.skyHorizon)}
    >
      <fog attach="fog" args={[palette.fog, 70, 170]} />
      <SkyDome />
      <Clouds />
      <Lighting />
      <World />
      <PlacedDecorations />
      {/* 순서 중요: 캐릭터가 먼저 움직이고 카메라가 같은 프레임에 따라간다 */}
      <LocalPlayer appearance={appearance} />
      <RemotePlayers />
      <Villagers />
      <CameraRig />
      {showColliders && <ColliderDebug />}
      <AdaptiveQuality />
      <SceneReady />
      {import.meta.env.DEV && <PerfProbe />}
    </Canvas>
  );
}
