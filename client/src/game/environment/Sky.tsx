import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { createRng } from '@little-forest/shared';
import { palette } from '../theme/palette';
import { sceneLook } from './dayNight';
import { StaticMerge } from '../world/StaticMerge';

const MOON_POS = [-110, 42, -175] as const;
const MOON_DIR = new THREE.Vector3(...MOON_POS).normalize();
const _sunDir = new THREE.Vector3();

/**
 * 지평선은 따뜻한 복숭아색, 위로 갈수록 파스텔 하늘색이 되는 하늘 돔.
 * 업데이트 16: 해(밤에는 달) 쪽 하늘에 빛이 부드럽게 번지고(노을 땐 주황빛으로 크게),
 * 지평선 바로 위에는 얇고 밝은 띠가 생긴다.
 */
export function SkyDome() {
  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: {
          topColor: { value: new THREE.Color(palette.skyTop) },
          bottomColor: { value: new THREE.Color(palette.skyHorizon) },
          glowColor: { value: new THREE.Color(palette.sun) },
          glowStrength: { value: 0 },
          sunDir: { value: new THREE.Vector3(0, 1, 0) },
        },
        vertexShader: /* glsl */ `
          varying vec3 vDir;
          void main() {
            vDir = normalize(position);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform vec3 topColor;
          uniform vec3 bottomColor;
          uniform vec3 glowColor;
          uniform float glowStrength;
          uniform vec3 sunDir;
          varying vec3 vDir;
          void main() {
            vec3 dir = normalize(vDir);
            float h = clamp(dir.y * 1.6 + 0.08, 0.0, 1.0);
            vec3 col = mix(bottomColor, topColor, smoothstep(0.0, 1.0, h));
            // 해 쪽으로 번지는 빛: 넓게 퍼지는 빛 + 가운데의 작은 빛무리. 지평선 가까울수록 더 넓게
            float d = max(dot(dir, sunDir), 0.0);
            float lowSky = 1.0 - smoothstep(0.0, 0.55, dir.y);
            float wide = pow(d, 6.0) * (0.45 + 0.55 * lowSky);
            float core = pow(d, 64.0);
            col = mix(col, glowColor, clamp((wide * 0.85 + core * 0.6) * glowStrength, 0.0, 1.0));
            // 지평선 바로 위의 밝은 띠
            float band = exp(-abs(dir.y - 0.02) * 22.0);
            col += glowColor * band * 0.12 * glowStrength;
            // 해 바로 둘레는 밝기 1 을 넘겨 빛 번짐(블룸)에서 부드럽게 번지게 (효과가 꺼진 기기에선 그냥 밝은 색)
            col += glowColor * core * 0.9 * glowStrength;
            gl_FragColor = vec4(col, 1.0);
            #include <colorspace_fragment>
          }
        `,
      }),
    [],
  );

  // 업데이트 7-A: 하늘색은 시간대를 따른다
  useFrame(() => {
    const u = material.uniforms;
    u.topColor.value.copy(sceneLook.skyTop);
    u.bottomColor.value.copy(sceneLook.skyHorizon);
    u.glowColor.value.copy(sceneLook.sunGlow);
    u.glowStrength.value = sceneLook.sunGlowStrength;
    // 하늘에 보이는 해 위치는 조금 낮게 (지평선 가까이에서 번져야 예쁘다). 밤에는 달 쪽이 밝다
    _sunDir.set(sceneLook.sunPos.x, sceneLook.sunPos.y * 0.45, sceneLook.sunPos.z).normalize();
    u.sunDir.value.copy(_sunDir).lerp(MOON_DIR, sceneLook.stars).normalize();
  });

  return (
    <mesh material={material} frustumCulled={false} renderOrder={-1}>
      <sphereGeometry args={[300, 32, 16]} />
    </mesh>
  );
}

interface CloudData {
  x: number;
  y: number;
  z: number;
  speed: number;
  puffs: { x: number; y: number; z: number; r: number }[];
}

/** 천천히 흘러가는 뭉게구름 */
export function Clouds({ count = 10 }: { count?: number }) {
  const clouds = useMemo<CloudData[]>(() => {
    const rng = createRng(99);
    return Array.from({ length: count }, () => ({
      x: -70 + rng() * 140,
      y: 20 + rng() * 10,
      z: -60 + rng() * 100,
      speed: 0.4 + rng() * 0.5,
      puffs: Array.from({ length: 3 + Math.floor(rng() * 3) }, (_, i) => ({
        x: i * 2.1 - 2 + rng() * 0.6,
        y: rng() * 0.8,
        z: rng() * 1.4 - 0.7,
        r: 1.6 + rng() * 1.3,
      })),
    }));
  }, [count]);

  const groups = useRef<(THREE.Group | null)[]>([]);
  // 업데이트 7-A: 모든 구름이 재질 하나를 같이 쓴다 → 시간대에 맞춰 한 번에 색을 바꾼다 (밤에는 어두운 구름)
  const material = useMemo(
    () => new THREE.MeshStandardMaterial({ color: palette.cloud, emissive: palette.cloud, emissiveIntensity: 0.25, roughness: 0.9, metalness: 0, flatShading: true }),
    [],
  );
  useEffect(() => () => material.dispose(), [material]);
  useFrame((_, dt) => {
    material.color.copy(sceneLook.cloudColor);
    material.emissive.copy(sceneLook.cloudColor);
    material.emissiveIntensity = sceneLook.cloudGlow;
    clouds.forEach((c, i) => {
      const g = groups.current[i];
      if (!g) return;
      g.position.x += c.speed * Math.min(dt, 0.1);
      if (g.position.x > 80) g.position.x = -80;
    });
  });

  return (
    <group>
      {clouds.map((c, i) => (
        <group key={i} ref={(el) => void (groups.current[i] = el)} position={[c.x, c.y, c.z]}>
          {/* 구름 하나의 뭉게뭉게 조각들은 하나로 합쳐 그린다 (구름 전체는 그대로 흘러감) */}
          <StaticMerge>
            {c.puffs.map((p, j) => (
              <mesh key={j} position={[p.x, p.y, p.z]} scale={[1, 0.7, 1]} material={material}>
                <icosahedronGeometry args={[p.r, 1]} />
              </mesh>
            ))}
          </StaticMerge>
        </group>
      ))}
    </group>
  );
}

const STAR_COUNT = 260;
const STAR_RADIUS = 280;

/**
 * 업데이트 7-A: 밤하늘의 별 (두 묶음이 번갈아 살짝 반짝인다). 낮에는 보이지 않는다.
 * 하늘 돔(반지름 300) 바로 안쪽, 지평선 위쪽에만 뿌린다 (카메라가 위를 많이 못 보므로 낮은 하늘에 더 많이).
 */
export function Stars() {
  const sets = useMemo(() => {
    const rng = createRng(7);
    return [0, 1].map(() => {
      const pos = new Float32Array((STAR_COUNT / 2) * 3);
      for (let i = 0; i < STAR_COUNT / 2; i++) {
        const a = rng() * Math.PI * 2;
        // 지평선보다 위, 카메라에 잘 보이는 낮은 하늘에 더 많이
        const y = 0.03 + Math.pow(rng(), 1.8) * 0.97;
        const r = Math.sqrt(1 - y * y);
        pos.set([Math.cos(a) * r * STAR_RADIUS, y * STAR_RADIUS, Math.sin(a) * r * STAR_RADIUS], i * 3);
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      const material = new THREE.PointsMaterial({ color: '#fff8e6', size: 2.2, sizeAttenuation: false, transparent: true, opacity: 0, depthWrite: false, fog: false });
      return { geometry, material };
    });
  }, []);
  useEffect(
    () => () =>
      sets.forEach((s) => {
        s.geometry.dispose();
        s.material.dispose();
      }),
    [sets],
  );
  const group = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    const k = sceneLook.stars;
    if (group.current) group.current.visible = k > 0.01;
    const t = clock.elapsedTime;
    sets.forEach((s, i) => {
      s.material.opacity = k * (0.75 + 0.25 * Math.sin(t * (1.3 + i * 0.7) + i * 2));
    });
  });
  return (
    <group ref={group} visible={false}>
      {sets.map((s, i) => (
        <points key={i} geometry={s.geometry} material={s.material} frustumCulled={false} renderOrder={0} />
      ))}
    </group>
  );
}

/** 업데이트 7-A: 밤에 뜨는 달 (카메라에 보이도록 지평선 가까이, 은은한 빛무리와 함께) */
export function Moon() {
  const group = useRef<THREE.Group>(null);
  const moon = useRef<THREE.MeshBasicMaterial>(null);
  const halo = useRef<THREE.MeshBasicMaterial>(null);
  useFrame(() => {
    const k = sceneLook.stars;
    if (group.current) group.current.visible = k > 0.01;
    if (moon.current) moon.current.opacity = k;
    if (halo.current) halo.current.opacity = k * 0.18;
  });
  return (
    <group ref={group} position={[...MOON_POS]} visible={false}>
      <mesh renderOrder={0}>
        <sphereGeometry args={[8, 20, 14]} />
        <meshBasicMaterial ref={moon} color="#fff3d2" transparent opacity={0} fog={false} depthWrite={false} />
      </mesh>
      <mesh renderOrder={0}>
        <sphereGeometry args={[15, 20, 14]} />
        <meshBasicMaterial ref={halo} color="#cfd8ff" transparent opacity={0} fog={false} depthWrite={false} />
      </mesh>
    </group>
  );
}
