import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { BALCONY, BALCONY_ROOM } from '@little-forest/shared';
import { sceneLook } from '../../environment/dayNight';
import { seasonState, seasonUniforms, type SeasonTintKind } from '../../environment/seasonLook';
import { glowMaterial, radialGlowTexture, registerNightFade } from '../../environment/nightGlow';
import { useQualityStore } from '../../quality/qualityLevels';
import {
  PATH_PATH,
  SCENIC_GROUND_Y,
  SCENIC_LOW_Y,
  SEA_Z,
  STREAM_PATH,
  buildSceneryLayout,
  groundHeight,
  nearHouse,
  sceneryLight,
  seasonTinted,
} from './balconyViewModel';

/**
 * 업데이트 23-A: 발코니가 있는 개인 집의 바깥 풍경 — "언덕 위 2층 집".
 * 집 아래로 돌 기초와 발코니 기둥, 들판(꽃·나무·개울·오솔길), 비탈 아래 마을 지붕, 그 너머 바다와 언덕.
 * - 방 로컬 그룹 안에서 쓴다 (HouseInterior 가 origin 으로 옮겨 준다).
 * - 실내 조명이 밖을 비추지 않게 조명 영향 없는 재질(MeshBasic)에 매 프레임 하늘빛(sceneLook)을 곱한다 → 숲의 시계·날씨를 따른다.
 * - 계절 색은 마을과 같은 seasonUniforms(풀·잎·소나무). 겨울엔 꽃을 숨긴다. 여름 밤엔 반딧불이.
 * - 매 프레임 재질 색만 바꾸고 React 상태는 쓰지 않는다.
 */

interface SceneryMat {
  material: THREE.MeshBasicMaterial;
  base: THREE.Color;
  season?: SeasonTintKind;
}

const COLORS = {
  grass: '#8fcf6a',
  hill: '#6fae5a',
  dirt: '#c9a777',
  sand: '#ecd9a8',
  sea: '#4aa7d8',
  stream: '#7cc6ec',
  stone: '#9a948c',
  stoneDark: '#7d776f',
  wood: '#8a6243',
  trunk: '#7a5236',
  leaf: '#5fae4e',
  pine: '#3f8f52',
  wall: '#f4ead8',
  roofs: ['#e0735a', '#5d8fd0', '#e6b04a', '#8c6bb8'],
} as const;

const FLOWER_COLORS = ['#ff9fbe', '#ffe066', '#ffffff', '#c7a5ff'];

/** 풍경 재질 모음 (이 풍경이 있는 동안만) */
function useSceneryMaterials() {
  return useMemo(() => {
    const list: SceneryMat[] = [];
    const make = (hex: string, season?: SeasonTintKind, extra?: THREE.MeshBasicMaterialParameters) => {
      const material = new THREE.MeshBasicMaterial({ color: hex, ...extra });
      list.push({ material, base: new THREE.Color(hex), season });
      return material;
    };
    const m = {
      grass: make(COLORS.grass, 'grass'),
      hill: make(COLORS.hill, 'grass'),
      dirt: make(COLORS.dirt),
      sand: make(COLORS.sand),
      sea: make(COLORS.sea),
      stream: make(COLORS.stream),
      stone: make(COLORS.stone),
      stoneDark: make(COLORS.stoneDark),
      wood: make(COLORS.wood),
      trunk: make(COLORS.trunk),
      leaf: make(COLORS.leaf, 'leaf'),
      pine: make(COLORS.pine, 'pine'),
      wall: make(COLORS.wall),
      roofs: COLORS.roofs.map((c) => make(c)),
      // 꽃은 인스턴스 색을 쓰므로 재질은 흰색(빛만 곱한다)
      flower: make('#ffffff'),
    };
    return { list, m };
  }, []);
}

/** 꺾은선을 따라 땅 위에 깔리는 띠 (개울·오솔길) */
function ribbonGeometry(points: [number, number][], width: number, lift: number): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points.map(([x, z]) => new THREE.Vector3(x, 0, z)));
  const n = 80;
  const pos: number[] = [];
  const idx: number[] = [];
  const p = new THREE.Vector3();
  const tan = new THREE.Vector3();
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    curve.getPointAt(t, p);
    curve.getTangentAt(t, tan);
    const nx = -tan.z;
    const nz = tan.x;
    const len = Math.hypot(nx, nz) || 1;
    // 개울은 아래로 갈수록 조금 넓어진다
    const w = (width * (0.8 + t * 0.6)) / 2;
    for (const s of [-1, 1]) {
      const x = p.x + (nx / len) * w * s;
      const z = p.z + (nz / len) * w * s;
      pos.push(x, groundHeight(x, z) + lift, z);
    }
    if (i < n) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** 땅: 언덕 위 평지 → 비탈 → 마을. 집에서 먼 곳은 살짝 울퉁불퉁 (낮은 다각형 느낌) */
function groundGeometry(): THREE.BufferGeometry {
  const width = 220;
  const near = 110;
  const far = SEA_Z - 2;
  const g = new THREE.PlaneGeometry(width, near - far, 44, 60);
  g.rotateX(-Math.PI / 2);
  g.translate(0, 0, (near + far) / 2);
  const pos = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const far2 = Math.hypot(x, z);
    const bump = nearHouse(x, z, 6) ? 0 : Math.sin(x * 0.21 + z * 0.13) * Math.cos(z * 0.17 - x * 0.07) * Math.min(1, far2 / 40) * 0.5;
    pos.setY(i, groundHeight(x, z) + bump);
  }
  g.computeVertexNormals();
  return g;
}

function Trees({ layout, m }: { layout: ReturnType<typeof buildSceneryLayout>; m: ReturnType<typeof useSceneryMaterials>['m'] }) {
  const roundRef = useRef<THREE.InstancedMesh>(null);
  const pineRef = useRef<THREE.InstancedMesh>(null);
  const trunkRef = useRef<THREE.InstancedMesh>(null);
  const round = layout.trees.filter((t) => t.kind === 'round');
  const pine = layout.trees.filter((t) => t.kind === 'pine');
  useLayoutEffect(() => {
    const o = new THREE.Object3D();
    const c = new THREE.Color();
    const place = (mesh: THREE.InstancedMesh | null, list: typeof round, y: number, sy: number) => {
      if (!mesh) return;
      list.forEach((t, i) => {
        o.position.set(t.x, t.y + y * t.scale, t.z);
        o.scale.set(t.scale, t.scale * sy, t.scale);
        o.rotation.set(0, t.x * 1.7, 0);
        o.updateMatrix();
        mesh.setMatrixAt(i, o.matrix);
        mesh.setColorAt(i, c.setScalar(t.shade));
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    };
    place(roundRef.current, round, 2.2, 0.9);
    place(pineRef.current, pine, 2.4, 1);
    place(trunkRef.current, layout.trees, 0.6, 1);
  }, [layout, round, pine]);
  return (
    <group>
      <instancedMesh ref={roundRef} args={[undefined, undefined, round.length]} material={m.leaf} frustumCulled={false}>
        <icosahedronGeometry args={[1.5, 0]} />
      </instancedMesh>
      <instancedMesh ref={pineRef} args={[undefined, undefined, pine.length]} material={m.pine} frustumCulled={false}>
        <coneGeometry args={[1.3, 3.4, 6]} />
      </instancedMesh>
      <instancedMesh ref={trunkRef} args={[undefined, undefined, layout.trees.length]} material={m.trunk} frustumCulled={false}>
        <cylinderGeometry args={[0.18, 0.26, 1.2, 5]} />
      </instancedMesh>
    </group>
  );
}

function Flowers({ layout, m }: { layout: ReturnType<typeof buildSceneryLayout>; m: ReturnType<typeof useSceneryMaterials>['m'] }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const o = new THREE.Object3D();
    const c = new THREE.Color();
    layout.flowers.forEach((f, i) => {
      o.position.set(f.x, f.y, f.z);
      o.scale.setScalar(0.8 + ((i * 37) % 10) / 20);
      o.updateMatrix();
      mesh.setMatrixAt(i, o.matrix);
      mesh.setColorAt(i, c.set(FLOWER_COLORS[f.color % FLOWER_COLORS.length]));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }, [layout]);
  // 겨울엔 꽃이 없다 (눈 덮인 들판)
  useFrame(() => {
    if (ref.current) ref.current.visible = seasonState.season !== 'winter';
  });
  if (layout.flowers.length === 0) return null;
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, layout.flowers.length]} material={m.flower} frustumCulled={false}>
      <icosahedronGeometry args={[0.13, 0]} />
    </instancedMesh>
  );
}

function VillageBelow({ layout, m }: { layout: ReturnType<typeof buildSceneryLayout>; m: ReturnType<typeof useSceneryMaterials>['m'] }) {
  const lit = glowMaterial('#ffe6a8', 0.05, '#ffcf6b', 1.6);
  return (
    <group>
      {layout.houses.map((h, i) => (
        <group key={i} position={[h.x, h.y, h.z]} rotation-y={h.rotY} scale={h.size}>
          <mesh position-y={0.5} material={m.wall}>
            <boxGeometry args={[1.2, 1, 1]} />
          </mesh>
          <mesh position-y={1.35} rotation-y={Math.PI / 4} material={m.roofs[h.roof % m.roofs.length]}>
            <coneGeometry args={[0.98, 0.75, 4]} />
          </mesh>
          {/* 창문 불빛 (밤에 켜진다) — 비탈 위 집 쪽(+z)과 옆 */}
          {[-0.28, 0.28].map((x) => (
            <mesh key={x} position={[x, 0.55, 0.505]} material={lit}>
              <boxGeometry args={[0.2, 0.22, 0.02]} />
            </mesh>
          ))}
          <mesh position={[0.605, 0.55, 0]} material={lit}>
            <boxGeometry args={[0.02, 0.22, 0.2]} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

/** 여름·봄 밤 들판의 반딧불이 */
function Fireflies({ layout }: { layout: ReturnType<typeof buildSceneryLayout> }) {
  const ref = useRef<THREE.Points>(null);
  const { geometry, material, base } = useMemo(() => {
    const base = new Float32Array(layout.fireflies.flatMap((f) => [f.x, f.y, f.z]));
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(base.slice(), 3));
    const material = registerNightFade(
      new THREE.PointsMaterial({ color: '#fff3a0', size: 0.5, map: radialGlowTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }),
      0.95,
    );
    return { geometry, material, base };
  }, [layout]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  useFrame(({ clock }) => {
    const p = ref.current;
    if (!p) return;
    p.visible = seasonState.season === 'summer' || seasonState.season === 'spring';
    if (!p.visible || material.opacity < 0.01) return;
    const t = clock.elapsedTime;
    const arr = (geometry.attributes.position as THREE.BufferAttribute).array as Float32Array;
    for (let i = 0; i < arr.length; i += 3) {
      const k = i * 0.37;
      arr[i] = base[i] + Math.sin(t * 0.5 + k) * 0.8;
      arr[i + 1] = base[i + 1] + Math.sin(t * 0.9 + k * 2) * 0.35;
      arr[i + 2] = base[i + 2] + Math.cos(t * 0.4 + k) * 0.8;
    }
    geometry.attributes.position.needsUpdate = true;
  });
  if (layout.fireflies.length === 0) return null;
  return <points ref={ref} geometry={geometry} material={material} frustumCulled={false} />;
}

/** 집 아래 돌 기초 + 발코니 기둥 (방 바닥 y = 0 에서 들판까지) */
function HouseBase({ m }: { m: ReturnType<typeof useSceneryMaterials>['m'] }) {
  const w = BALCONY_ROOM.width + BALCONY_ROOM.wallThickness * 2 + 0.4;
  const d = BALCONY_ROOM.depth + BALCONY_ROOM.wallThickness * 2 + 0.4;
  const h = -SCENIC_GROUND_Y;
  const backZ = -BALCONY_ROOM.depth / 2;
  const outerZ = backZ - BALCONY.depth + 0.2;
  return (
    <group>
      <mesh position={[0, -h / 2 - 0.06, 0]} material={m.stone}>
        <boxGeometry args={[w, h, d]} />
      </mesh>
      {/* 돌 줄눈 느낌의 띠 두 줄 */}
      {[-0.9, -2.0].map((y) => (
        <mesh key={y} position={[0, y, 0]} material={m.stoneDark}>
          <boxGeometry args={[w + 0.04, 0.08, d + 0.04]} />
        </mesh>
      ))}
      {/* 발코니 아래 기둥 + 가로대 */}
      {[-BALCONY_ROOM.width / 2 + 0.3, 0, BALCONY_ROOM.width / 2 - 0.3].map((x) => (
        <mesh key={x} position={[x, -h / 2, outerZ]} material={m.wood}>
          <boxGeometry args={[0.28, h, 0.28]} />
        </mesh>
      ))}
      <mesh position={[0, -0.25, outerZ]} material={m.wood}>
        <boxGeometry args={[BALCONY_ROOM.width, 0.3, 0.3]} />
      </mesh>
      {/* 발코니 바닥 아래면 (아래에서 올려다볼 때 비어 보이지 않게) */}
      <mesh position={[0, -0.12, backZ - BALCONY.depth / 2]} material={m.wood}>
        <boxGeometry args={[BALCONY_ROOM.width, 0.16, BALCONY.depth]} />
      </mesh>
    </group>
  );
}

export function BalconyView() {
  const fx = useQualityStore((s) => s.fx);
  const lite = fx === 0;
  const { list, m } = useSceneryMaterials();
  const layout = useMemo(() => buildSceneryLayout(lite), [lite]);
  const ground = useMemo(groundGeometry, []);
  const stream = useMemo(() => ribbonGeometry(STREAM_PATH, 1.6, 0.06), []);
  const path = useMemo(() => ribbonGeometry(PATH_PATH, 1.1, 0.04), []);

  useEffect(
    () => () => {
      for (const s of list) s.material.dispose();
      ground.dispose();
      stream.dispose();
      path.dispose();
    },
    [list, ground, stream, path],
  );

  // 매 프레임: 하늘빛(시간대·날씨) × 계절 색
  const light = useMemo(() => ({ r: 1, g: 1, b: 1 }), []);
  const tinted = useMemo(() => ({ r: 1, g: 1, b: 1 }), []);
  useFrame(() => {
    sceneryLight(sceneLook, light);
    for (const s of list) {
      const c = s.season ? seasonTinted(s.base, seasonUniforms[s.season].value, tinted) : s.base;
      s.material.color.setRGB(c.r * light.r, c.g * light.g, c.b * light.b);
    }
  });

  return (
    <group>
      <HouseBase m={m} />
      <mesh geometry={ground} material={m.grass} />
      <mesh geometry={stream} material={m.stream} />
      <mesh geometry={path} material={m.dirt} />
      {/* 바닷가 모래 + 바다 */}
      <mesh position={[0, SCENIC_LOW_Y + 0.03, SEA_Z + 2]} rotation-x={-Math.PI / 2} material={m.sand}>
        <planeGeometry args={[240, 7]} />
      </mesh>
      <mesh position={[0, SCENIC_LOW_Y - 0.25, SEA_Z - 120]} rotation-x={-Math.PI / 2} material={m.sea}>
        <planeGeometry args={[600, 240]} />
      </mesh>
      {/* 둘레 언덕 (멀리 안개 속으로) */}
      {(
        [
          [-62, SCENIC_GROUND_Y - 2, 18, 26],
          [64, SCENIC_GROUND_Y - 2, 8, 28],
          [8, SCENIC_GROUND_Y - 3, 78, 34],
          [-70, SCENIC_LOW_Y - 2, -36, 24],
          [74, SCENIC_LOW_Y - 2, -44, 26],
        ] as const
      ).map(([x, y, z, r]) => (
        <mesh key={`${x}:${z}`} position={[x, y, z]} scale={[1, 0.42, 1]} material={m.hill}>
          <icosahedronGeometry args={[r, 1]} />
        </mesh>
      ))}
      <Trees layout={layout} m={m} />
      <Flowers layout={layout} m={m} />
      <VillageBelow layout={layout} m={m} />
      <Fireflies layout={layout} />
    </group>
  );
}
