import { useEffect, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { palette } from '../theme/palette';
import { sceneLook } from './dayNight';
import { applyShadowSize, FULL_SHADOW, useQualityStore } from '../quality/qualityLevels';
import { localPose } from '../interaction/interactables';
import { shadowWindowCenter } from './shadowWindow';

/** 그림자 지도가 덮는 범위 (가운데에서 ±36m). 예전 섬 전체 크기 그대로라 그림자 선명도는 같다 */
const SHADOW_EXTENT = 36;

const _pos = new THREE.Vector3();
const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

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
      followShadow(sun.current);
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

/**
 * 업데이트 12: 섬이 넓어져(반지름 42) 그림자 범위(±36m)로 섬 전체를 덮을 수 없게 됐다.
 * 범위를 넓히면 그림자가 흐려지므로, 대신 그림자 범위를 내 캐릭터 쪽으로 옮긴다 (섬 가운데에서 최대 12m).
 * 빛은 그대로 (0,0,0)을 비추고, 그림자 카메라의 상하좌우 범위만 빛 방향 좌표로 옮긴다.
 * 옮기는 양은 그림자 지도 한 칸 크기에 맞춰 반올림한다 → 걸을 때 그림자 가장자리가 지글거리지 않는다.
 */
function followShadow(light: THREE.DirectionalLight): void {
  const cam = light.shadow.camera;
  const c = shadowWindowCenter(localPose.x, localPose.z);
  // 그림자 카메라 = 빛 위치에서 (0,0,0)을 바라보는 카메라 (three.js 의 lookAt 과 같은 축)
  _z.copy(light.position).normalize(); // 카메라 뒤쪽(+z) = 빛 쪽
  _x.crossVectors(UP, _z);
  if (_x.lengthSq() < 1e-6) _x.set(1, 0, 0);
  _x.normalize();
  _y.crossVectors(_z, _x);
  _pos.set(c.x, 0, c.z);
  const texel = (SHADOW_EXTENT * 2) / Math.max(1, light.shadow.mapSize.x);
  const lx = Math.round(_pos.dot(_x) / texel) * texel;
  const ly = Math.round(_pos.dot(_y) / texel) * texel;
  if (cam.left === lx - SHADOW_EXTENT && cam.bottom === ly - SHADOW_EXTENT) return;
  cam.left = lx - SHADOW_EXTENT;
  cam.right = lx + SHADOW_EXTENT;
  cam.bottom = ly - SHADOW_EXTENT;
  cam.top = ly + SHADOW_EXTENT;
  cam.updateProjectionMatrix();
}
