import { useEffect, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import type * as THREE from 'three';
import { palette } from '../theme/palette';
import { sceneLook } from './dayNight';
import { applyShadowSize, FULL_SHADOW, useQualityStore } from '../quality/qualityLevels';

const SHADOW_EXTENT = 36; // 섬 전체를 덮는 그림자 범위

/** 햇살(밤에는 달빛) + 하늘빛 반사광. 업데이트 7-A: 색·세기·방향은 시간대(sceneLook)를 따른다 */
export function Lighting() {
  const hemi = useRef<THREE.HemisphereLight>(null);
  const ambient = useRef<THREE.AmbientLight>(null);
  const sun = useRef<THREE.DirectionalLight>(null);
  // 업데이트 11: 느린 기기면 그림자 지도를 줄이거나 끈다 (AdaptiveQuality 가 정함)
  const shadow = useQualityStore((s) => s.shadow);
  useEffect(() => {
    if (sun.current) applyShadowSize(sun.current, shadow, FULL_SHADOW);
  }, [shadow]);
  useFrame(() => {
    const l = sceneLook;
    if (hemi.current) {
      hemi.current.color.copy(l.hemiSky);
      hemi.current.groundColor.copy(l.hemiGround);
      hemi.current.intensity = l.hemiIntensity;
    }
    if (ambient.current) ambient.current.intensity = l.ambientIntensity;
    if (sun.current) {
      sun.current.color.copy(l.sunColor);
      sun.current.intensity = l.sunIntensity;
      sun.current.position.copy(l.sunPos);
    }
  });
  return (
    <>
      <hemisphereLight ref={hemi} args={[palette.hemiSky, palette.hemiGround, 1.25]} />
      <ambientLight ref={ambient} intensity={0.2} />
      <directionalLight
        ref={sun}
        position={[24, 34, 16]}
        color={palette.sun}
        intensity={2.3}
        castShadow
        shadow-mapSize={[FULL_SHADOW, FULL_SHADOW]}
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
