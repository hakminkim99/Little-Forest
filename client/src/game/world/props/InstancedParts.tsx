import { useCallback, useLayoutEffect, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { injectSeasonTint, weatherState, type SeasonTintKind } from '../../environment/seasonLook';

export interface PartInstance {
  x: number;
  y?: number;
  z: number;
  rotX?: number;
  rotY?: number;
  rotZ?: number;
  scale?: number | readonly [number, number, number];
  color?: THREE.ColorRepresentation;
}

interface InstancedPartsProps {
  geometry: THREE.BufferGeometry;
  items: readonly PartInstance[];
  /** 인스턴스별 color 가 없을 때 쓰는 색 */
  color?: THREE.ColorRepresentation;
  castShadow?: boolean;
  receiveShadow?: boolean;
  emissive?: THREE.ColorRepresentation;
  emissiveIntensity?: number;
  /** 바람에 살랑이는 정도 (0 = 안 흔들림). 모양의 위쪽일수록 더 흔들린다 */
  sway?: number;
  /** 업데이트 10: 계절에 따라 색이 바뀌는 부분 (나뭇잎·소나무·풀) */
  season?: SeasonTintKind;
}

/** 모든 흔들리는 풀·나무가 같이 쓰는 시간 값 (SwayClock 이 매 프레임 갱신) */
const swayTime = { value: 0 };
/** 업데이트 16: 바람 세기 (맑은 날 1, 비 오는 날엔 더 세게) */
const windStrength = { value: 1 };

/** 장면에 하나만 두면 된다 */
export function SwayClock() {
  useFrame(({ clock }, dt) => {
    swayTime.value = clock.elapsedTime;
    const want = 1 + weatherState.rain * 0.8 + weatherState.snow * 0.3;
    windStrength.value += (want - windStrength.value) * Math.min(1, dt * 0.5);
  });
  return null;
}

/**
 * 업데이트 16: 바람에 흔들리는 풀·나무.
 * 각자 살랑이는 움직임에 더해, 큰 바람 물결이 섬을 가로질러 천천히 지나가며 풀밭이 한쪽으로 함께 눕는다.
 * 계산은 모두 그래픽 카드(정점 셰이더)에서 해서 CPU 비용이 없다. 흔들림은 세상 좌표로 더해서 모든 풀이 같은 쪽으로 눕는다.
 */
const WIND_VERTEX = /* glsl */ `
  vec4 mvPosition = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
    mvPosition = instanceMatrix * mvPosition;
    vec3 swayOrigin = instanceMatrix[3].xyz;
    float swayScale = length(instanceMatrix[1].xyz);
  #else
    vec3 swayOrigin = vec3(0.0);
    float swayScale = 1.0;
  #endif
  // 바람 물결 (북서쪽에서 남동쪽으로 지나간다)
  float gust = 0.5 + 0.5 * sin(swayOrigin.x * 0.11 + swayOrigin.z * 0.08 - uSwayTime * 0.85);
  gust *= gust;
  float swayPhase = uSwayTime * 1.3 + swayOrigin.x * 0.7 + swayOrigin.z * 0.5;
  float swayK = uSway * uWind * max(position.y + 0.5, 0.0) * swayScale * (0.55 + 1.25 * gust);
  mvPosition.x += (sin(swayPhase) + gust * 0.9) * swayK;
  mvPosition.z += (cos(swayPhase * 0.8) * 0.6 + gust * 0.6) * swayK;
  mvPosition = modelViewMatrix * mvPosition;
  gl_Position = projectionMatrix * mvPosition;
`;

/**
 * 같은 모양을 여러 개 그릴 때 쓰는 인스턴싱 메시 (나무 100그루도 그리기 호출 1번).
 * 나무처럼 여러 부분으로 된 물체는 부분마다 InstancedParts 하나씩 쓴다.
 */
export function InstancedParts({
  geometry,
  items,
  color = '#ffffff',
  castShadow = true,
  receiveShadow = true,
  emissive,
  emissiveIntensity,
  sway = 0,
  season,
}: InstancedPartsProps) {
  const ref = useRef<THREE.InstancedMesh>(null);
  // 정점 셰이더에서 인스턴스 위치마다 박자를 다르게 해서 살랑살랑 (CPU 비용 없음)
  const onBeforeCompile = useCallback(
    (shader: THREE.WebGLProgramParametersWithUniforms) => {
      if (season) injectSeasonTint(shader, season);
      if (!sway) return;
      shader.uniforms.uSwayTime = swayTime;
      shader.uniforms.uSway = { value: sway };
      shader.uniforms.uWind = windStrength;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uSwayTime;\nuniform float uSway;\nuniform float uWind;')
        .replace('#include <project_vertex>', WIND_VERTEX);
    },
    [sway, season],
  );

  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();
    const quaternion = new THREE.Quaternion();
    const euler = new THREE.Euler();
    const scale = new THREE.Vector3();
    const tint = new THREE.Color();
    items.forEach((it, i) => {
      position.set(it.x, it.y ?? 0, it.z);
      quaternion.setFromEuler(euler.set(it.rotX ?? 0, it.rotY ?? 0, it.rotZ ?? 0));
      if (Array.isArray(it.scale)) scale.set(it.scale[0], it.scale[1], it.scale[2]);
      else scale.setScalar((it.scale as number | undefined) ?? 1);
      mesh.setMatrixAt(i, matrix.compose(position, quaternion, scale));
      mesh.setColorAt(i, tint.set(it.color ?? color));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [items, color]);

  if (items.length === 0) return null;
  return (
    <instancedMesh
      key={items.length}
      ref={ref}
      args={[geometry, undefined, items.length]}
      castShadow={castShadow}
      receiveShadow={receiveShadow}
    >
      <meshStandardMaterial
        color="#ffffff"
        flatShading
        roughness={0.9}
        metalness={0}
        emissive={emissive ?? '#000000'}
        emissiveIntensity={emissiveIntensity ?? 0}
        onBeforeCompile={sway || season ? onBeforeCompile : undefined}
        customProgramCacheKey={sway || season ? () => `wind-${sway}-${season ?? ''}` : undefined}
      />
    </instancedMesh>
  );
}
