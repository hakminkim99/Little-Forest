import { memo, useEffect, useLayoutEffect, useMemo } from 'react';
import { useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { CAVE, CAVE_BOSS_HOME, CAVE_BOSS_ROOM_RADIUS, CAVE_DECOR, CAVE_FIELD, CAVE_PROPS, CAVE_ZONES, type CaveProp } from '@little-forest/shared';
import { palette } from '../../theme/palette';
import { LowPolyMaterial } from '../../theme/materials';
import { StaticMerge } from '../StaticMerge';
import { useQualityStore } from '../../quality/qualityLevels';
import { Portal } from './Portal';
import { setCaveAmbience } from '../../../sound/soundscape';

/**
 * 업데이트 23-C: 수정 동굴. 크기·수정 기둥·바위·출구 자리는 shared/world/crystalCave.ts 가 정하고(서버 충돌과 같은 값),
 * 여기서는 그리기만 한다. 움직이지 않는 것은 모두 StaticMerge 로 합친다 (그리기 호출 몇 번).
 * - 어두운 동굴이지만 수정은 meshBasicMaterial 로 스스로 빛나 보인다 (빛을 여러 개 두지 않는다 → 모바일 가볍게)
 * - 느린 기기(fx 0)에서는 떠다니는 반짝이를 그리지 않는다
 * 동굴 로컬 좌표: 출구 포탈 = +z 쪽 끝, 안쪽 = -z.
 */
const { width: W, depth: D } = CAVE_FIELD;

function seeded(i: number): number {
  const s = Math.sin(i * 91.7 + 13.3) * 43758.5453;
  return s - Math.floor(s);
}

export const CrystalCave = memo(function CrystalCave() {
  const fx = useQualityStore((s) => s.fx);
  // 동굴 울림 (광산과 같은 조용한 소리 — 소리 끄기를 따른다)
  useEffect(() => {
    setCaveAmbience(true);
    return () => setCaveAmbience(false);
  }, []);
  return (
    <group position={[CAVE.origin.x, 0, CAVE.origin.z]}>
      <CaveLighting />
      <StaticMerge>
        <Floor />
        <Walls />
        {CAVE_PROPS.map((p, i) => (
          <Prop key={p.id} p={p} seed={i} />
        ))}
        {CAVE_DECOR.map((d, i) =>
          d.kind === 'pool' ? <Pool key={d.id} x={d.x} z={d.z} scale={d.scale} /> : <GlowMushrooms key={d.id} x={d.x} z={d.z} scale={d.scale} seed={i} />,
        )}
        <BossRoom />
      </StaticMerge>
      {/* 출구 포탈 (도는 고리라 합치지 않는다) */}
      <Portal x={CAVE.exit.x - CAVE.origin.x} z={CAVE.exit.z - CAVE.origin.z} rotY={0} />
      {fx >= 1 && <Sparkles count={fx >= 2 ? 40 : 16} />}
    </group>
  );
});

/** 어두운 푸른 안개 + 약한 빛 (사용자 요청으로 살짝 밝게: 빛 약 30% ↑, 안개 조금 옅게) (수정은 스스로 빛나는 재질이라 빛이 적어도 보인다) */
function CaveLighting() {
  const scene = useThree((s) => s.scene);
  const fog = useMemo(() => new THREE.FogExp2(palette.cave.fog, 0.022), []);
  useLayoutEffect(() => {
    scene.fog = fog;
    return () => {
      if (scene.fog === fog) scene.fog = null;
    };
  }, [scene, fog]);
  return (
    <>
      <hemisphereLight args={['#9fb8ff', '#2a2440', 1.15]} />
      <directionalLight position={[6, 20, 10]} intensity={0.75} color="#b9c8ff" />
      <ambientLight intensity={0.5} color="#8090c0" />
    </>
  );
}

/** 바닥: 구역별로 조금씩 어두워지고, 출구에서 안쪽으로 밝은 길 */
function Floor() {
  return (
    <group>
      <mesh position={[0, -0.08, 0]} receiveShadow>
        <boxGeometry args={[W + 12, 0.1, D + 12]} />
        <LowPolyMaterial color={palette.cave.floorDeep} />
      </mesh>
      {CAVE_ZONES.map((z, i) => (
        <mesh key={z.id} position={[0, -0.03, (z.minZ + z.maxZ) / 2]} receiveShadow>
          <boxGeometry args={[W, 0.06, z.maxZ - z.minZ]} />
          <LowPolyMaterial color={i === 2 ? palette.cave.floorDeep : palette.cave.floor} />
        </mesh>
      ))}
      <mesh position={[0, 0.005, D / 2 - 5]} receiveShadow>
        <boxGeometry args={[2.4, 0.02, 10]} />
        <LowPolyMaterial color={palette.cave.path} />
      </mesh>
    </group>
  );
}

/** 테두리 바위벽 (장식 — 충돌은 shared 의 벽 상자가 막는다). 울퉁불퉁한 바위를 줄지어 쌓는다 */
function Walls() {
  const rocks = useMemo(() => {
    const out: { x: number; z: number; s: number; h: number }[] = [];
    let i = 0;
    const push = (x: number, z: number) => {
      out.push({ x: x + (seeded(i) - 0.5) * 0.8, z: z + (seeded(i + 300) - 0.5) * 0.8, s: 1.2 + seeded(i + 600) * 0.9, h: 2 + seeded(i + 900) * 2.5 });
      i++;
    };
    for (let x = -W / 2 - 1; x <= W / 2 + 1; x += 2.2) {
      push(x, -D / 2 - 1.2);
      if (Math.abs(x) > 2.6) push(x, D / 2 + 1.2);
    }
    for (let z = -D / 2; z <= D / 2; z += 2.2) {
      push(-W / 2 - 1.2, z);
      push(W / 2 + 1.2, z);
    }
    return out;
  }, []);
  return (
    <group>
      {rocks.map((r, i) => (
        <mesh key={i} position={[r.x, r.h * 0.45, r.z]} rotation-y={seeded(i + 50) * Math.PI} scale={[r.s, r.h, r.s]} castShadow receiveShadow>
          <dodecahedronGeometry args={[0.8, 0]} />
          <LowPolyMaterial color={palette.cave.wall[i % palette.cave.wall.length]} />
        </mesh>
      ))}
    </group>
  );
}

function Prop({ p, seed }: { p: CaveProp; seed: number }) {
  if (p.kind === 'crystal') {
    const c = palette.cave.crystal[p.hue % 3];
    const core = palette.cave.crystalCore[p.hue % 3];
    return (
      <group position={[p.x, 0, p.z]} rotation-y={p.rotY} scale={p.scale}>
        <mesh position-y={0.7} rotation-z={0.08}>
          <octahedronGeometry args={[0.42, 0]} />
          <meshBasicMaterial color={c} />
        </mesh>
        <mesh position={[0, 1.15, 0]} scale={[0.7, 1.6, 0.7]}>
          <octahedronGeometry args={[0.32, 0]} />
          <meshBasicMaterial color={core} />
        </mesh>
        <mesh position={[0.32, 0.4, 0.1]} rotation-z={-0.5} scale={[0.6, 1.2, 0.6]}>
          <octahedronGeometry args={[0.22, 0]} />
          <meshBasicMaterial color={c} />
        </mesh>
        <mesh position={[-0.28, 0.3, -0.12]} rotation-z={0.55} scale={[0.55, 1, 0.55]}>
          <octahedronGeometry args={[0.2, 0]} />
          <meshBasicMaterial color={core} />
        </mesh>
      </group>
    );
  }
  if (p.kind === 'stalagmite') {
    return (
      <group position={[p.x, 0, p.z]} scale={p.scale}>
        <mesh position-y={0.6} castShadow>
          <coneGeometry args={[0.38, 1.2, 6]} />
          <LowPolyMaterial color={palette.cave.rock[seed % 3]} />
        </mesh>
        <mesh position-y={1.25}>
          <octahedronGeometry args={[0.1, 0]} />
          <meshBasicMaterial color={palette.cave.crystal[p.hue % 3]} />
        </mesh>
      </group>
    );
  }
  return (
    <mesh position={[p.x, p.r * 0.55, p.z]} rotation-y={p.rotY} scale={[p.r * 1.1, p.r * 0.85, p.r]} castShadow receiveShadow>
      <dodecahedronGeometry args={[1, 0]} />
      <LowPolyMaterial color={palette.cave.rock[seed % 3]} />
    </mesh>
  );
}

/** 빛나는 물웅덩이 (밟고 지나가도 된다) */
function Pool({ x, z, scale }: { x: number; z: number; scale: number }) {
  return (
    <mesh position={[x, 0.012, z]} rotation-x={-Math.PI / 2} scale={[scale * 1.3, scale, 1]}>
      <circleGeometry args={[1.2, 14]} />
      <meshBasicMaterial color={palette.cave.pool} />
    </mesh>
  );
}

/** 작은 빛 버섯 무리 */
function GlowMushrooms({ x, z, scale, seed }: { x: number; z: number; scale: number; seed: number }) {
  return (
    <group position={[x, 0, z]} scale={scale}>
      {[0, 1, 2].map((k) => {
        const a = seeded(seed * 3 + k) * Math.PI * 2;
        const r = k === 0 ? 0 : 0.22;
        const h = 0.12 + seeded(seed * 5 + k) * 0.1;
        return (
          <group key={k} position={[Math.cos(a) * r, 0, Math.sin(a) * r]}>
            <mesh position-y={h / 2}>
              <cylinderGeometry args={[0.025, 0.035, h, 5]} />
              <meshBasicMaterial color={palette.cave.mushroomStem} />
            </mesh>
            <mesh position-y={h} scale={[1, 0.6, 1]}>
              <sphereGeometry args={[0.08, 6, 4, 0, Math.PI * 2, 0, Math.PI / 2]} />
              <meshBasicMaterial color={palette.cave.mushroomCap} />
            </mesh>
          </group>
        );
      })}
    </group>
  );
}

/** 보스 방: 둥근 보랏빛 바닥 + 둘레에 큰 수정 기둥 (장식, 충돌 없음 — 방은 비어 있다) */
function BossRoom() {
  const { x, z } = CAVE_BOSS_HOME;
  const r = CAVE_BOSS_ROOM_RADIUS;
  const pillars = 10;
  return (
    <group position={[x, 0, z]}>
      <mesh position-y={0.015} rotation-x={-Math.PI / 2} receiveShadow>
        <circleGeometry args={[r - 0.3, 30]} />
        <LowPolyMaterial color={palette.cave.bossFloor} />
      </mesh>
      {Array.from({ length: pillars }, (_, i) => {
        const a = (i / pillars) * Math.PI * 2;
        const h = 1.2 + seeded(i + 70) * 0.8;
        return (
          <mesh key={i} position={[Math.sin(a) * r, h / 2, Math.cos(a) * r]} rotation-y={a} scale={[0.35, h, 0.35]}>
            <octahedronGeometry args={[1, 0]} />
            <meshBasicMaterial color={palette.cave.crystal[i % 3]} />
          </mesh>
        );
      })}
    </group>
  );
}

/** 떠다니는 반짝이 (점 하나로 한 번에 그린다) */
function Sparkles({ count }: { count: number }) {
  const geo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      pos[i * 3] = (seeded(i + 1000) - 0.5) * W;
      pos[i * 3 + 1] = 0.5 + seeded(i + 2000) * 3;
      pos[i * 3 + 2] = (seeded(i + 3000) - 0.5) * D;
    }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    return g;
  }, [count]);
  return (
    <points geometry={geo}>
      <pointsMaterial color={palette.cave.crystalCore[0]} size={0.09} sizeAttenuation transparent opacity={0.85} depthWrite={false} />
    </points>
  );
}
