import { useEffect, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { createRng, PLACES, POND, RIVER } from '@little-forest/shared';
import { sceneLook } from '../../environment/dayNight';
import { seasonState, weatherState } from '../../environment/seasonLook';
import { fireflyAmount } from '../../environment/critterMood';
import { critterCount, useQualityStore } from '../../quality/qualityLevels';

/**
 * 업데이트 16: 밤에 연못·개울·숲·들꽃 언덕 둘레를 떠다니는 반딧불이.
 * - 점(Points) 하나로 모두 그린다 (그리기 호출 1번). 떠다니기·깜빡임은 그래픽 카드에서 계산해 CPU 비용이 없다.
 * - 화질 효과 세기에 따라 수가 줄고(fx 1), 가장 가벼운 단계(fx 0)에서는 나오지 않는다.
 * - 해가 지면 천천히 나타나고, 비·눈·겨울에는 쉰다 (critterMood.ts).
 */
const MAX = 72;

const place = (id: string) => PLACES.find((p) => p.id === id)!;

/** 반딧불이가 모이는 곳: [x, z, 퍼지는 반지름, 비율] */
function swarmSpots(): [number, number, number, number][] {
  const river = RIVER.points;
  const mid = river[Math.floor(river.length / 2)];
  const forest = place('forestTrail');
  const meadow = place('meadow');
  const pine = place('pineHill');
  const flowers = place('flowerField');
  return [
    [POND.x, POND.z, POND.waterRadius + 2.5, 0.26],
    [mid.x, mid.z, 4, 0.14],
    [forest.x, forest.z, 8, 0.2],
    [meadow.x, meadow.z, 6, 0.14],
    [pine.x, pine.z, 6, 0.12],
    [flowers.x, flowers.z, 4.5, 0.14],
  ];
}

export function Fireflies() {
  const fx = useQualityStore((s) => s.fx);
  const count = critterCount(MAX, fx);

  const { geometry, material } = useMemo(() => {
    const rng = createRng(1616);
    const base = new Float32Array(MAX * 3);
    const phase = new Float32Array(MAX);
    const spots = swarmSpots();
    let i = 0;
    // 섞어서 배치해야 수를 줄여도(drawRange 앞쪽만 그림) 모든 장소에 골고루 남는다
    while (i < MAX) {
      let r = rng();
      const spot = spots.find((s) => (r -= s[3]) < 0) ?? spots[0];
      const a = rng() * Math.PI * 2;
      const d = Math.sqrt(rng()) * spot[2];
      base.set([spot[0] + Math.cos(a) * d, 0.5 + rng() * 1.6, spot[1] + Math.sin(a) * d], i * 3);
      phase[i] = rng() * 100;
      i++;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(base, 3));
    geometry.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1, 0), 60);
    const material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uAmount: { value: 0 },
        uPixel: { value: 1 },
        uColor: { value: new THREE.Color('#d9ff7a') },
      },
      vertexShader: /* glsl */ `
        attribute float aPhase;
        uniform float uTime;
        uniform float uPixel;
        varying float vBlink;
        void main() {
          float t = uTime * 0.6 + aPhase;
          vec3 p = position + vec3(sin(t * 0.7) * 1.3 + sin(t * 1.9) * 0.3, sin(t * 1.1) * 0.35, cos(t * 0.55) * 1.3 + cos(t * 1.7) * 0.3);
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          // 천천히 켜졌다 꺼지는 깜빡임
          float b = 0.5 + 0.5 * sin(uTime * 1.6 + aPhase * 3.7);
          vBlink = 0.15 + 0.85 * b * b * b;
          // 빛무리 지름 약 0.3m (가까우면 크게, 멀면 작게)
          gl_PointSize = clamp(uPixel * 340.0 / -mv.z, 2.0, 48.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uAmount;
        uniform vec3 uColor;
        varying float vBlink;
        void main() {
          float d = length(gl_PointCoord - 0.5) * 2.0;
          float a = smoothstep(1.0, 0.0, d);
          a = a * a;
          float core = smoothstep(0.35, 0.0, d);
          // 1 보다 밝게 내보내 빛 번짐(블룸)에서 동그랗게 번지게
          vec3 c = uColor * (0.6 + core * 2.2);
          gl_FragColor = vec4(c * a * vBlink * uAmount, 1.0);
        }
      `,
    });
    return { geometry, material };
  }, []);

  useEffect(
    () => () => {
      geometry.dispose();
      material.dispose();
    },
    [geometry, material],
  );

  useEffect(() => geometry.setDrawRange(0, count), [geometry, count]);

  useFrame(({ clock, gl, size }, dt) => {
    const want = fireflyAmount(sceneLook.glow, weatherState.rain, weatherState.snow, seasonState.season);
    const u = material.uniforms;
    u.uAmount.value += (want - u.uAmount.value) * Math.min(1, dt * 0.8);
    u.uTime.value = clock.elapsedTime;
    // 화면 높이에 맞춘 점 크기 (해상도를 낮춰도 같은 크기로 보이게)
    u.uPixel.value = (size.height * gl.getPixelRatio()) / 720;
  });

  return <points geometry={geometry} material={material} visible={count > 0} renderOrder={2} frustumCulled={false} />;
}
