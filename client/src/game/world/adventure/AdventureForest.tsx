import { memo, useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { ADVENTURE, ADVENTURE_BOSS_ARENA_RADIUS, ADVENTURE_BOSS_HOME, ADVENTURE_PORTAL, ADVENTURE_FIELD, ADVENTURE_PROPS, ADVENTURE_ZONES, adventureZoneAt, type AdventureProp } from '@little-forest/shared';
import { palette } from '../../theme/palette';
import { LowPolyMaterial } from '../../theme/materials';
import { StaticMerge } from '../StaticMerge';
import { localPose } from '../../interaction/interactables';
import { Portal } from '../cave/Portal';

/**
 * 모험의 숲 (업데이트 8-3A). 크기·나무·바위·출구 자리는 shared/world/adventure.ts 가 정하고(서버 충돌과 같은 값),
 * 여기서는 그리기만 한다. 움직이지 않는 것은 모두 StaticMerge 로 합친다.
 * - 입구 쪽 풀밭은 밝고, 깊은 숲으로 갈수록 바닥·잎이 짙어지고 안개가 짙어진다 (내 위치의 구역을 보고 천천히 바꾼다)
 * - 울타리 바깥은 빽빽한 나무 벽 (장식, 충돌은 울타리가 막는다)
 * 숲 로컬 좌표: 출구 = +z 쪽 끝, 안쪽 = -z.
 */
const { width: W, depth: D } = ADVENTURE_FIELD;

function seeded(i: number): number {
  const s = Math.sin(i * 127.1 + 74.7) * 43758.5453;
  return s - Math.floor(s);
}

export const AdventureForest = memo(function AdventureForest() {
  return (
    <group position={[ADVENTURE.origin.x, 0, ADVENTURE.origin.z]}>
      <ForestLighting />
      <StaticMerge>
        <Ground />
        <Fence />
        <OuterTrees />
        <ExitArch />
        {ADVENTURE_PROPS.map((p, i) => (
          <Prop key={p.id} p={p} seed={i} />
        ))}
        <MeadowFlowers />
        <BossClearing />
      </StaticMerge>
      {/* 업데이트 23-C: 수정 동굴로 가는 포탈 (깊은 숲 끝 왼쪽) */}
      <Portal x={ADVENTURE_PORTAL.x} z={ADVENTURE_PORTAL.z} rotY={0} />
    </group>
  );
});

/** 숲 빛 + 안개: 풀밭은 밝은 햇빛, 깊은 숲은 어둡고 안개가 짙다 */
const FOG = {
  meadow: { color: new THREE.Color(palette.advFogMeadow), density: 0.012, light: 1.0 },
  forest: { color: new THREE.Color('#cfe3cc'), density: 0.02, light: 0.82 },
  deep: { color: new THREE.Color(palette.advFogDeep), density: 0.04, light: 0.58 },
} as const;

function ForestLighting() {
  const scene = useThree((s) => s.scene);
  const fog = useMemo(() => new THREE.FogExp2(palette.advFogMeadow, FOG.meadow.density), []);
  const hemi = useRef<THREE.HemisphereLight>(null);
  const sun = useRef<THREE.DirectionalLight>(null);
  const level = useRef(1);
  // 마을 안개(THREE.Fog)와 다른 종류(FogExp2)라 시간대 조명이 색을 덮어쓰지 않는다.
  // 나갈 때는 내가 넣은 안개일 때만 지운다 (마을 안개가 먼저 붙었으면 그대로 둔다)
  useLayoutEffect(() => {
    scene.fog = fog;
    return () => {
      if (scene.fog === fog) scene.fog = null;
    };
  }, [scene, fog]);
  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.1);
    const target = FOG[adventureZoneAt(localPose.x, localPose.z)];
    const k = 1 - Math.exp(-1.5 * dt);
    fog.color.lerp(target.color, k);
    fog.density += (target.density - fog.density) * k;
    level.current += (target.light - level.current) * k;
    if (hemi.current) hemi.current.intensity = 1.25 * level.current;
    if (sun.current) sun.current.intensity = 1.6 * level.current;
  });
  return (
    <>
      <hemisphereLight ref={hemi} args={['#f4f8e8', '#5e7a52', 1.25]} />
      <directionalLight ref={sun} position={[12, 24, 18]} intensity={1.6} color={palette.sun} />
      <ambientLight intensity={0.25} color="#e8f0dc" />
    </>
  );
}

/** 바닥: 구역별 색 + 출구에서 안쪽으로 이어지는 흙길 + 울타리 바깥 짙은 숲 바닥 */
function Ground() {
  return (
    <group>
      <mesh position={[0, -0.08, 0]} receiveShadow>
        <boxGeometry args={[W + 40, 0.1, D + 40]} />
        <LowPolyMaterial color={palette.advGround.deep} />
      </mesh>
      {ADVENTURE_ZONES.map((z) => (
        <mesh key={z.id} position={[0, -0.03, (z.minZ + z.maxZ) / 2]} receiveShadow>
          <boxGeometry args={[W, 0.06, z.maxZ - z.minZ]} />
          <LowPolyMaterial color={palette.advGround[z.id]} />
        </mesh>
      ))}
      {/* 흙길: 출구에서 풀밭 안쪽까지 */}
      <mesh position={[0, 0.005, D / 2 - 6]} receiveShadow>
        <boxGeometry args={[2.2, 0.02, 12]} />
        <LowPolyMaterial color={palette.advPath} />
      </mesh>
      {/* 풀밭 여기저기 밝은 풀 얼룩 */}
      {Array.from({ length: 18 }, (_, i) => (
        <mesh key={i} position={[(seeded(i) - 0.5) * (W - 3), 0.004, 11 + seeded(i + 40) * 19]} rotation-y={seeded(i + 80) * Math.PI} receiveShadow>
          <cylinderGeometry args={[0.8 + seeded(i + 9) * 1.2, 0.8 + seeded(i + 9) * 1.2, 0.02, 7]} />
          <LowPolyMaterial color={palette.grassLight} />
        </mesh>
      ))}
    </group>
  );
}

/** 테두리 나무 울타리 (출구 자리만 비운다) */
function Fence() {
  const posts = useMemo(() => {
    const out: { x: number; z: number; rot: number; len: number }[] = [];
    const step = 2;
    for (let x = -W / 2; x <= W / 2 + 1e-6; x += step) {
      out.push({ x, z: -D / 2, rot: 0, len: step });
      if (Math.abs(x) > 1.6) out.push({ x, z: D / 2, rot: 0, len: step });
    }
    for (let z = -D / 2 + step; z < D / 2; z += step) {
      out.push({ x: -W / 2, z, rot: Math.PI / 2, len: step });
      out.push({ x: W / 2, z, rot: Math.PI / 2, len: step });
    }
    return out;
  }, []);
  return (
    <group>
      {posts.map((p, i) => (
        <group key={i} position={[p.x, 0, p.z]}>
          <mesh position-y={0.5} castShadow>
            <boxGeometry args={[0.18, 1.0, 0.18]} />
            <LowPolyMaterial color={palette.woodDark} />
          </mesh>
        </group>
      ))}
      {/* 가로대 (네 변) */}
      {[
        { x: 0, z: -D / 2, w: W, d: 0.1 },
        { x: -(W / 2 + 1.6) / 2, z: D / 2, w: W / 2 - 1.6, d: 0.1 },
        { x: (W / 2 + 1.6) / 2, z: D / 2, w: W / 2 - 1.6, d: 0.1 },
        { x: -W / 2, z: 0, w: 0.1, d: D },
        { x: W / 2, z: 0, w: 0.1, d: D },
      ].map((r, i) =>
        [0.45, 0.8].map((y) => (
          <mesh key={`${i}-${y}`} position={[r.x, y, r.z]} castShadow>
            <boxGeometry args={[r.w, 0.09, r.d]} />
            <LowPolyMaterial color={palette.wood} />
          </mesh>
        )),
      )}
    </group>
  );
}

/** 울타리 바깥의 빽빽한 나무 (장식). 숲이 끝없이 이어지는 느낌 */
function OuterTrees() {
  const trees = useMemo(() => {
    const out: { x: number; z: number; s: number; deep: boolean }[] = [];
    let i = 0;
    const ring = (x: number, z: number) => {
      out.push({ x: x + (seeded(i) - 0.5) * 1.2, z: z + (seeded(i + 500) - 0.5) * 1.2, s: 0.9 + seeded(i + 900) * 0.6, deep: z < -10 });
      i++;
    };
    for (let x = -W / 2 - 2; x <= W / 2 + 2; x += 2.6) {
      ring(x, -D / 2 - 2.2);
      ring(x, -D / 2 - 5);
      if (Math.abs(x) > 4) ring(x, D / 2 + 2.4);
    }
    for (let z = -D / 2; z <= D / 2; z += 2.6) {
      ring(-W / 2 - 2.2, z);
      ring(W / 2 + 2.2, z);
      ring(-W / 2 - 5, z);
      ring(W / 2 + 5, z);
    }
    return out;
  }, []);
  return (
    <group>
      {trees.map((t, i) => (
        <PineTree key={i} x={t.x} z={t.z} scale={t.s * 1.3} seed={i} deep={t.deep} />
      ))}
    </group>
  );
}

/** 출구: 마을 쪽 아치와 같은 모양의 작은 나무 문틀 */
function ExitArch() {
  const z = D / 2 + 0.1;
  return (
    <group position={[0, 0, z]}>
      {[-1, 1].map((side) => (
        <mesh key={side} position={[side * 1.3, 1.2, 0]} castShadow>
          <cylinderGeometry args={[0.18, 0.22, 2.4, 7]} />
          <LowPolyMaterial color={palette.trunk} />
        </mesh>
      ))}
      <mesh position={[0, 2.45, 0]} castShadow>
        <boxGeometry args={[3.1, 0.22, 0.3]} />
        <LowPolyMaterial color={palette.woodDark} />
      </mesh>
      {[-0.8, 0, 0.8].map((x, i) => (
        <mesh key={x} position={[x, 2.7, 0]} castShadow>
          <icosahedronGeometry args={[0.3, 0]} />
          <LowPolyMaterial color={palette.leaf[i % palette.leaf.length]} />
        </mesh>
      ))}
    </group>
  );
}

function Prop({ p, seed }: { p: AdventureProp; seed: number }) {
  const deep = p.z < -10;
  if (p.kind === 'pine') return <PineTree x={p.x} z={p.z} scale={p.scale} seed={seed} deep={deep} />;
  if (p.kind === 'tree') return <RoundTree x={p.x} z={p.z} scale={p.scale} seed={seed} deep={deep} />;
  if (p.kind === 'rock') {
    return (
      <mesh position={[p.x, p.r * 0.55, p.z]} rotation-y={p.rotY} scale={[p.r * 1.1, p.r * 0.85, p.r]} castShadow receiveShadow>
        <dodecahedronGeometry args={[1, 0]} />
        <LowPolyMaterial color={palette.rock[seed % palette.rock.length]} />
      </mesh>
    );
  }
  return (
    <mesh position={[p.x, p.r * 0.7, p.z]} rotation-y={p.rotY} scale={p.r * 1.25} castShadow>
      <icosahedronGeometry args={[1, 0]} />
      <LowPolyMaterial color={deep ? palette.advDeepLeaf[seed % palette.advDeepLeaf.length] : palette.bush[seed % palette.bush.length]} />
    </mesh>
  );
}

function PineTree({ x, z, scale, seed, deep }: { x: number; z: number; scale: number; seed: number; deep: boolean }) {
  const leaves = deep ? palette.advDeepLeaf : palette.pine;
  const c = leaves[seed % leaves.length];
  return (
    <group position={[x, 0, z]} scale={scale}>
      <mesh position-y={0.45} castShadow>
        <cylinderGeometry args={[0.16, 0.2, 0.9, 6]} />
        <LowPolyMaterial color={palette.trunk} />
      </mesh>
      <mesh position-y={1.5} castShadow>
        <coneGeometry args={[0.95, 1.5, 7]} />
        <LowPolyMaterial color={c} />
      </mesh>
      <mesh position-y={2.35} castShadow>
        <coneGeometry args={[0.68, 1.2, 7]} />
        <LowPolyMaterial color={c} />
      </mesh>
    </group>
  );
}

function RoundTree({ x, z, scale, seed, deep }: { x: number; z: number; scale: number; seed: number; deep: boolean }) {
  const leaves = deep ? palette.advDeepLeaf : palette.leaf;
  return (
    <group position={[x, 0, z]} scale={scale}>
      <mesh position-y={0.6} castShadow>
        <cylinderGeometry args={[0.18, 0.24, 1.2, 6]} />
        <LowPolyMaterial color={palette.trunk} />
      </mesh>
      <mesh position-y={1.75} castShadow>
        <icosahedronGeometry args={[1.0, 0]} />
        <LowPolyMaterial color={leaves[seed % leaves.length]} />
      </mesh>
      <mesh position={[0.45, 2.25, 0.1]} castShadow>
        <icosahedronGeometry args={[0.55, 0]} />
        <LowPolyMaterial color={leaves[(seed + 1) % leaves.length]} />
      </mesh>
    </group>
  );
}

/** 풀밭의 작은 꽃 (밟고 지나가도 되는 장식) */
function MeadowFlowers() {
  const flowers = useMemo(
    () =>
      Array.from({ length: 60 }, (_, i) => ({
        x: (seeded(i + 300) - 0.5) * (W - 3),
        z: 11 + seeded(i + 600) * 19,
        c: palette.flower[i % palette.flower.length],
      })).filter((f) => Math.abs(f.x) > 1.3 || f.z < D / 2 - 12),
    [],
  );
  return (
    <group>
      {flowers.map((f, i) => (
        <mesh key={i} position={[f.x, 0.12, f.z]}>
          <icosahedronGeometry args={[0.1, 0]} />
          <LowPolyMaterial color={f.c} />
        </mesh>
      ))}
    </group>
  );
}

/**
 * 업데이트 17: 숲지기 고목왕의 공터 (깊은 숲 끝 오른쪽). 둘레에 이끼 낀 돌을 동그랗게 놓고,
 * 사이사이 노랗게 빛나는 작은 버섯을 둔다 (깊은 숲 안개 속에서도 "여기가 보스 자리"라는 게 보이게). 충돌 없음 (장식).
 */
function BossClearing() {
  const { x, z } = ADVENTURE_BOSS_HOME;
  const r = ADVENTURE_BOSS_ARENA_RADIUS;
  const stones = 14;
  return (
    <group position={[x, 0, z]}>
      {/* 바닥: 살짝 밝은 둥근 풀밭 */}
      <mesh position-y={0.015} rotation-x={-Math.PI / 2} receiveShadow>
        <circleGeometry args={[r - 0.2, 28]} />
        <LowPolyMaterial color={palette.advGround.forest} />
      </mesh>
      {Array.from({ length: stones }, (_, i) => {
        const a = (i / stones) * Math.PI * 2;
        const s = 0.22 + seeded(i + 900) * 0.12;
        return (
          <group key={i} position={[Math.sin(a) * r, 0, Math.cos(a) * r]}>
            <mesh position-y={s * 0.6} rotation-y={a} scale={[s * 1.2, s, s]} castShadow>
              <dodecahedronGeometry args={[1, 0]} />
              <LowPolyMaterial color={palette.monster.arenaStone} />
            </mesh>
            <mesh position-y={s * 1.3} scale={[s * 1.1, s * 0.35, s]}>
              <icosahedronGeometry args={[1, 0]} />
              <LowPolyMaterial color={palette.monster.oakBeard} />
            </mesh>
          </group>
        );
      })}
      {Array.from({ length: stones }, (_, i) => {
        const a = ((i + 0.5) / stones) * Math.PI * 2;
        return (
          <group key={`m${i}`} position={[Math.sin(a) * (r - 0.15), 0, Math.cos(a) * (r - 0.15)]}>
            <mesh position-y={0.07}>
              <cylinderGeometry args={[0.03, 0.04, 0.14, 5]} />
              <meshBasicMaterial color={palette.monster.shroomStem} />
            </mesh>
            <mesh position-y={0.15} scale={[1, 0.6, 1]}>
              <sphereGeometry args={[0.09, 6, 4, 0, Math.PI * 2, 0, Math.PI / 2]} />
              <meshBasicMaterial color={palette.monster.arenaGlow} />
            </mesh>
          </group>
        );
      })}
    </group>
  );
}
