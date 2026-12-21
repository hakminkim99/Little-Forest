import { memo, useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import type * as THREE from 'three';
import { MINE, MINE_PILLARS, MINE_PORTAL, MINE_ROOM } from '@little-forest/shared';
import { palette } from '../../theme/palette';
import { LowPolyMaterial } from '../../theme/materials';
import { StaticMerge } from '../StaticMerge';
import { OreRocks } from './OreRocks';
import { MineEffects } from './MineEffects';
import { setCaveAmbience } from '../../../sound/soundscape';
import { Portal } from '../cave/Portal';

/**
 * 광산 동굴 (업데이트 3-A). 크기·바위 기둥·출구 위치는 shared/world/mine.ts 가 정하고(서버 충돌과 같은 값), 여기서는 그리기만 한다.
 * - 천장은 그리지 않고, 벽은 낮은 바위 둔덕으로 → 위에서 내려다보는 카메라가 캐릭터를 가리지 않는다
 * - 어두운 동굴 조명: 은은한 전체 빛 + 랜턴 불빛 몇 개 (성능을 위해 그림자 없음)
 * - 입구(출구) 쪽에는 나무 문틀과 바깥 햇빛, 레일이 안쪽으로 조금 이어진다
 * 동굴 로컬 좌표: 출구 = +z 쪽 끝, 안쪽 = -z.
 * 업데이트 24-B: 가장 깊은 곳에 깊은 광산 포탈. 바닥·벽·기둥·랜턴은 깊은 광산(DeepMineCave)도 같이 쓴다 (크기만 넘긴다).
 */
const { width: W, depth: D, wallThickness: T } = MINE_ROOM;
/** 벽 둔덕 바위 높이 (카메라가 넘겨 볼 수 있게 낮게) */
const RIM_H = 1.5;
/** 랜턴 자리 (로컬 좌표, 벽 가까이) */
const LANTERNS: readonly [number, number][] = [
  [-6.75, 3.5],
  [6.75, 3],
  [-6.75, -4],
  [6.75, -9],
  [-6.75, -14],
];
/** 나무 버팀목 자리 (로컬 z, 양쪽 벽) */
const SUPPORTS_Z = [6.5, -6, -11.5] as const;

/** 같은 입력이면 같은 값 (동굴 모양이 매번 같게) */
function seeded(i: number): number {
  const s = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

export const MineCave = memo(function MineCave() {
  // 3-C: 광산 안에 있는 동안 새소리 대신 물방울 소리
  useEffect(() => {
    setCaveAmbience(true);
    return () => setCaveAmbience(false);
  }, []);
  return (
    <group position={[MINE.origin.x, 0, MINE.origin.z]}>
      <CaveLighting lanterns={LANTERNS} depth={D} />
      <StaticMerge>
        <MineFloor width={W} depth={D} wall={T} />
        <MineRockRim width={W} depth={D} />
        {MINE_PILLARS.map((p, i) => (
          <MinePillar key={i} x={p.x} z={p.z} r={p.r} seed={i} />
        ))}
        {SUPPORTS_Z.map((z) => [-1, 1].map((side) => <Support key={`${z}${side}`} x={side * (W / 2 - 0.15)} z={z} />))}
        <Rails />
        <ExitFrame />
        {LANTERNS.map(([x, z]) => (
          <MineLanternPost key={`${x}${z}`} x={x} z={z} />
        ))}
      </StaticMerge>
      {/* 업데이트 24-B: 깊은 광산으로 가는 포탈 (따뜻한 주황·보라) */}
      <Portal x={MINE_PORTAL.x} z={MINE_PORTAL.z} rotY={0} colors={palette.minePortal} />
      {/* 3-B: 광석 바위 (캐면 돌무더기로 바뀌므로 합치지 않는다) */}
      <group position={[-MINE.origin.x, 0, -MINE.origin.z]}>
        <OreRocks />
        {/* 3-C: 곡괭이질 조각·바위가 부서지는 연출 */}
        <MineEffects />
      </group>
    </group>
  );
});

/** 어두운 동굴 조명. 랜턴마다 따뜻한 점광원 (그림자 없음), 출구 쪽은 바깥 햇빛. 3-C: 랜턴 불빛이 은은하게 일렁인다 */
const LANTERN_INTENSITY = 14;
export function CaveLighting({ lanterns, depth, exitColor = '#fff2d6' }: { lanterns: readonly (readonly [number, number])[]; depth: number; exitColor?: string }) {
  const lights = useRef<(THREE.PointLight | null)[]>([]);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    lights.current.forEach((l, i) => {
      if (l) l.intensity = LANTERN_INTENSITY * (1 + Math.sin(t * 7.3 + i * 1.7) * 0.05 + Math.sin(t * 13.1 + i * 2.9) * 0.04);
    });
  });
  return (
    <>
      <hemisphereLight args={['#d9d1e6', '#4a3f38', 1.0]} />
      <ambientLight intensity={0.35} color="#e3d6c6" />
      {lanterns.map(([x, z], i) => (
        <pointLight
          key={`${x}${z}`}
          ref={(l) => void (lights.current[i] = l)}
          position={[x * 0.8, 2.0, z]}
          color={palette.mineLantern}
          intensity={LANTERN_INTENSITY}
          distance={10}
          decay={2}
        />
      ))}
      {/* 출구로 들어오는 바깥 빛 */}
      <pointLight position={[0, 2.4, depth / 2 - 1]} color={exitColor} intensity={10} distance={10} decay={2} />
    </>
  );
}

/** 바닥: 어두운 흙돌 + 얼룩덜룩한 돌판, 동굴 바깥은 아주 어두운 바위 */
export function MineFloor({ width: W, depth: D, wall: T }: { width: number; depth: number; wall: number }) {
  const patches = useMemo(
    () =>
      Array.from({ length: Math.round((34 * W * D) / (14 * 30)) }, (_, i) => ({
        x: (seeded(i) - 0.5) * (W - 1.5),
        z: (seeded(i + 50) - 0.5) * (D - 1.5),
        s: 0.6 + seeded(i + 100) * 1.1,
        rot: seeded(i + 150) * Math.PI,
      })),
    [W, D],
  );
  return (
    <group>
      <mesh position={[0, -0.06, 0]} receiveShadow>
        <boxGeometry args={[W + 30, 0.1, D + 30]} />
        <LowPolyMaterial color={palette.mineHole} />
      </mesh>
      <mesh position={[0, -0.02, 0]} receiveShadow>
        <boxGeometry args={[W + T * 2, 0.04, D + T * 2]} />
        <LowPolyMaterial color={palette.mineFloor} />
      </mesh>
      {patches.map((p, i) => (
        <mesh key={i} position={[p.x, 0.005, p.z]} rotation-y={p.rot} receiveShadow>
          <cylinderGeometry args={[p.s, p.s, 0.02, 6]} />
          <LowPolyMaterial color={palette.mineFloorAlt} />
        </mesh>
      ))}
    </group>
  );
}

/** 벽: 동굴 가장자리를 따라 울퉁불퉁한 바위를 줄지어 놓는다 (출구 자리는 비움) */
export function MineRockRim({ width: W, depth: D }: { width: number; depth: number }) {
  const rocks = useMemo(() => {
    const out: { x: number; z: number; r: number; h: number; c: number; rot: number }[] = [];
    let i = 0;
    const push = (x: number, z: number) => {
      const r = 0.75 + seeded(i) * 0.45;
      out.push({ x, z, r, h: RIM_H * (0.75 + seeded(i + 7) * 0.5), c: i % palette.mineRock.length, rot: seeded(i + 3) * Math.PI });
      i++;
    };
    for (let z = -D / 2; z <= D / 2; z += 1.1) {
      push(-W / 2 - 0.35, z);
      push(W / 2 + 0.35, z);
    }
    for (let x = -W / 2; x <= W / 2; x += 1.1) {
      push(x, -D / 2 - 0.35);
      if (Math.abs(x) > 1.6) push(x, D / 2 + 0.35);
    }
    return out;
  }, [W, D]);
  return (
    <group>
      {rocks.map((r, i) => (
        <mesh key={i} position={[r.x, r.h * 0.4, r.z]} rotation-y={r.rot} scale={[r.r, r.h, r.r]} castShadow receiveShadow>
          <dodecahedronGeometry args={[0.8, 0]} />
          <LowPolyMaterial color={palette.mineRock[r.c]} />
        </mesh>
      ))}
    </group>
  );
}

/** 동굴 안 바위 기둥: 큰 바위 위에 작은 바위를 얹은 덩어리 */
export function MinePillar({ x, z, r, seed }: { x: number; z: number; r: number; seed: number }) {
  const h = 1.5 + seeded(seed + 20) * 0.5;
  return (
    <group position={[x, 0, z]} rotation-y={seeded(seed) * Math.PI}>
      <mesh position-y={h * 0.38} scale={[r, h * 0.6, r]} castShadow receiveShadow>
        <dodecahedronGeometry args={[1, 0]} />
        <LowPolyMaterial color={palette.mineRock[seed % palette.mineRock.length]} />
      </mesh>
      <mesh position={[r * 0.25, h * 0.85, -r * 0.1]} scale={r * 0.55} castShadow>
        <dodecahedronGeometry args={[1, 0]} />
        <LowPolyMaterial color={palette.mineRock[(seed + 1) % palette.mineRock.length]} />
      </mesh>
      <mesh position={[-r * 0.7, 0.18, r * 0.6]} scale={0.3} receiveShadow>
        <dodecahedronGeometry args={[1, 0]} />
        <LowPolyMaterial color={palette.mineRockDark} />
      </mesh>
    </group>
  );
}

/** 벽에 기댄 나무 버팀목 (기둥 + 짧은 들보) */
function Support({ x, z }: { x: number; z: number }) {
  const inward = x > 0 ? -1 : 1;
  return (
    <group position={[x, 0, z]}>
      <mesh position-y={1.2} castShadow>
        <boxGeometry args={[0.22, 2.4, 0.22]} />
        <LowPolyMaterial color={palette.woodDark} />
      </mesh>
      <mesh position={[inward * 0.35, 2.3, 0]} castShadow>
        <boxGeometry args={[0.9, 0.2, 0.24]} />
        <LowPolyMaterial color={palette.wood} />
      </mesh>
    </group>
  );
}

/** 출구에서 안쪽으로 이어지는 짧은 레일 */
function Rails() {
  const len = 9;
  const z0 = D / 2 - len / 2;
  return (
    <group position={[0.9, 0, z0]}>
      {[-0.32, 0.32].map((x) => (
        <mesh key={x} position={[x, 0.06, 0]}>
          <boxGeometry args={[0.06, 0.06, len]} />
          <LowPolyMaterial color={palette.mineRail} roughness={0.5} />
        </mesh>
      ))}
      {Array.from({ length: 12 }, (_, i) => (
        <mesh key={i} position={[0, 0.02, -len / 2 + 0.35 + i * 0.75]} receiveShadow>
          <boxGeometry args={[0.95, 0.04, 0.18]} />
          <LowPolyMaterial color={palette.woodDark} />
        </mesh>
      ))}
    </group>
  );
}

/** 출구 문틀: 나무 기둥 두 개 + 들보, 바깥은 밝은 빛 (마을로 나가는 곳) */
function ExitFrame() {
  const z = D / 2 + 0.2;
  return (
    <group position={[0, 0, z]}>
      {[-1.45, 1.45].map((x) => (
        <mesh key={x} position={[x, 1.3, 0]} castShadow>
          <boxGeometry args={[0.28, 2.6, 0.28]} />
          <LowPolyMaterial color={palette.woodDark} />
        </mesh>
      ))}
      <mesh position={[0, 2.65, 0]} castShadow>
        <boxGeometry args={[3.4, 0.3, 0.34]} />
        <LowPolyMaterial color={palette.wood} />
      </mesh>
      {/* 바깥 햇빛이 비치는 바닥 (세운 판은 카메라 앞을 가려서 바닥에만) */}
      <mesh position={[0, 0.012, -0.9]} rotation-x={-Math.PI / 2}>
        <planeGeometry args={[2.6, 1.8]} />
        <meshBasicMaterial color="#fff1cf" transparent opacity={0.35} depthWrite={false} />
      </mesh>
    </group>
  );
}

/** 랜턴 기둥: 짧은 나무 기둥에 빛나는 랜턴 */
export function MineLanternPost({ x, z }: { x: number; z: number }) {
  return (
    <group position={[x, 0, z]}>
      <mesh position-y={0.8} castShadow>
        <boxGeometry args={[0.14, 1.6, 0.14]} />
        <LowPolyMaterial color={palette.woodDark} />
      </mesh>
      <mesh position-y={1.72}>
        <boxGeometry args={[0.28, 0.32, 0.28]} />
        <meshStandardMaterial color={palette.mineLantern} emissive={palette.mineLantern} emissiveIntensity={1.4} flatShading />
      </mesh>
      <mesh position-y={1.93}>
        <coneGeometry args={[0.22, 0.14, 4]} />
        <LowPolyMaterial color={palette.mineRockDark} />
      </mesh>
    </group>
  );
}
