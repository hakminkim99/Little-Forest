import { palette } from '../theme/palette';

const SHADOW_EXTENT = 36; // 섬 전체를 덮는 그림자 범위

/** 따뜻한 오후 햇살 + 하늘빛 반사광 */
export function Lighting() {
  return (
    <>
      <hemisphereLight args={[palette.hemiSky, palette.hemiGround, 1.25]} />
      <ambientLight intensity={0.2} />
      <directionalLight
        position={[24, 34, 16]}
        color={palette.sun}
        intensity={2.3}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-SHADOW_EXTENT}
        shadow-camera-right={SHADOW_EXTENT}
        shadow-camera-top={SHADOW_EXTENT}
        shadow-camera-bottom={-SHADOW_EXTENT}
        shadow-camera-near={1}
        shadow-camera-far={110}
        shadow-bias={-0.0004}
        shadow-normalBias={0.04}
        shadow-radius={4}
      />
    </>
  );
}
