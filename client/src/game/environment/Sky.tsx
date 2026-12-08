import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { createRng } from '@little-forest/shared';
import { palette } from '../theme/palette';
import { LowPolyMaterial } from '../theme/materials';
import { StaticMerge } from '../world/StaticMerge';

/** 지평선은 따뜻한 복숭아색, 위로 갈수록 파스텔 하늘색이 되는 하늘 돔 */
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
          varying vec3 vDir;
          void main() {
            float h = clamp(vDir.y * 1.6 + 0.08, 0.0, 1.0);
            gl_FragColor = vec4(mix(bottomColor, topColor, smoothstep(0.0, 1.0, h)), 1.0);
            #include <colorspace_fragment>
          }
        `,
      }),
    [],
  );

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
  useFrame((_, dt) => {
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
              <mesh key={j} position={[p.x, p.y, p.z]} scale={[1, 0.7, 1]}>
                <icosahedronGeometry args={[p.r, 1]} />
                <LowPolyMaterial color={palette.cloud} emissive={palette.cloud} emissiveIntensity={0.25} />
              </mesh>
            ))}
          </StaticMerge>
        </group>
      ))}
    </group>
  );
}
