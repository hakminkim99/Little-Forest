import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { createRng, WORLD } from '@little-forest/shared';
import { palette } from '../theme/palette';
import { LowPolyMaterial } from '../theme/materials';
import { injectSeasonTint } from '../environment/seasonLook';
import { injectWaterSparkle, WATER_CACHE_KEY } from '../environment/waterSparkle';

/** 업데이트 10: 잔디 윗면도 계절 색 (겨울엔 하얗게) */
const grassSeason = (shader: THREE.WebGLProgramParametersWithUniforms) => injectSeasonTint(shader, 'grass');

/** 섬 윗면: 동심원 격자에 잔디색을 조금씩 섞어 칠한 로우폴리 원판 (높이 y = 0) */
function createIslandTopGeometry(radius: number, rings = 14, segments = 72): THREE.BufferGeometry {
  const rng = createRng(7);
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const base = new THREE.Color(palette.grass);
  const light = new THREE.Color(palette.grassLight);
  const dark = new THREE.Color(palette.grassDark);
  const tmp = new THREE.Color();

  const addVertex = (x: number, z: number) => {
    positions.push(x, 0, z);
    const n = rng();
    tmp.copy(base).lerp(n < 0.5 ? light : dark, Math.abs(n - 0.5) * 1.3);
    colors.push(tmp.r, tmp.g, tmp.b);
  };

  addVertex(0, 0);
  for (let r = 1; r <= rings; r++) {
    const rad = (radius * r) / rings;
    for (let s = 0; s < segments; s++) {
      const a = (s / segments) * Math.PI * 2;
      addVertex(Math.cos(a) * rad, Math.sin(a) * rad);
    }
  }
  // 위에서 봤을 때 법선이 +y 가 되도록 감는 순서를 맞춘다
  for (let s = 0; s < segments; s++) indices.push(0, 1 + ((s + 1) % segments), 1 + s);
  for (let r = 1; r < rings; r++) {
    const inner = 1 + (r - 1) * segments;
    const outer = 1 + r * segments;
    for (let s = 0; s < segments; s++) {
      const s1 = (s + 1) % segments;
      indices.push(inner + s, outer + s1, outer + s);
      indices.push(inner + s, inner + s1, outer + s1);
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

/** 섬(잔디 + 흙 절벽) · 해변 · 바다 */
export function Terrain() {
  // 업데이트 12: 섬이 넓어져(30 → 42) 고리·조각 수를 조금 늘린다 (조각 크기는 예전과 비슷하게)
  const topGeometry = useMemo(() => createIslandTopGeometry(WORLD.GRASS_RADIUS, 18, 84), []);

  return (
    <group>
      {/* 잔디 윗면 */}
      <mesh geometry={topGeometry} receiveShadow>
        <meshStandardMaterial vertexColors flatShading roughness={1} metalness={0} onBeforeCompile={grassSeason} customProgramCacheKey={() => 'season-grass'} />
      </mesh>
      {/* 흙 절벽 */}
      <mesh position={[0, -0.7, 0]} receiveShadow>
        <cylinderGeometry args={[WORLD.GRASS_RADIUS, WORLD.GRASS_RADIUS + 0.9, 1.4, 84, 1, true]} />
        <LowPolyMaterial color={palette.cliff} />
      </mesh>
      {/* 모래 해변 */}
      <mesh position={[0, -0.9, 0]} receiveShadow>
        <cylinderGeometry args={[WORLD.BEACH_RADIUS, WORLD.BEACH_RADIUS + 2.5, 0.6, 84]} />
        <LowPolyMaterial color={palette.sand} roughness={1} />
      </mesh>
      <Ocean />
    </group>
  );
}

const waterKey = () => WATER_CACHE_KEY;

function Ocean() {
  const foam = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    if (!foam.current) return;
    const t = clock.elapsedTime;
    foam.current.scale.setScalar(1 + Math.sin(t * 0.8) * 0.012);
    (foam.current.material as THREE.MeshStandardMaterial).opacity = 0.55 + Math.sin(t * 0.8) * 0.15;
  });

  return (
    <group>
      <mesh rotation-x={-Math.PI / 2} position={[0, -0.85, 0]} receiveShadow>
        <circleGeometry args={[260, 64]} />
        {/* 업데이트 16: 반짝이는 물결 */}
        <meshStandardMaterial color={palette.sea} flatShading roughness={0.6} metalness={0} onBeforeCompile={injectWaterSparkle} customProgramCacheKey={waterKey} />
      </mesh>
      {/* 해변 가까운 얕은 바다 */}
      <mesh rotation-x={-Math.PI / 2} position={[0, -0.83, 0]}>
        <ringGeometry args={[WORLD.BEACH_RADIUS + 0.8, WORLD.BEACH_RADIUS + 9, 72]} />
        <meshStandardMaterial color={palette.seaShallow} flatShading transparent opacity={0.7} roughness={0.6} metalness={0} onBeforeCompile={injectWaterSparkle} customProgramCacheKey={waterKey} />
      </mesh>
      {/* 해변의 하얀 물거품 */}
      <mesh ref={foam} rotation-x={-Math.PI / 2} position={[0, -0.82, 0]}>
        <ringGeometry args={[WORLD.BEACH_RADIUS + 1.0, WORLD.BEACH_RADIUS + 1.7, 72]} />
        <meshStandardMaterial color={palette.foam} transparent opacity={0.6} roughness={1} />
      </mesh>
    </group>
  );
}
