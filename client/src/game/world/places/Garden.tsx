import { useEffect, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import type * as THREE from 'three';
import { GARDEN, GARDEN_CROPS, GARDEN_GROW_MS, plotNeedsWater, plotStage, seedForCrop, type GardenPlot, type PlotStage } from '@little-forest/shared';
import { palette } from '../../theme/palette';
import { LowPolyMaterial } from '../../theme/materials';
import { useActivityStore } from '../../../activity/activityStore';
/** 길이 len 울타리의 기둥 x 위치들 (약 0.6 간격, 양 끝 포함) */
function fencePosts(len: number): number[] {
  const gaps = Math.max(1, Math.round(len / 0.6));
  return Array.from({ length: gaps + 1 }, (_, k) => -len / 2 + (len / gaps) * k);
}

/** 텃밭 칸의 텃밭 안쪽 좌표 (shared 의 GARDEN_PLOTS 와 같은 순서: plot-0 ~ plot-5) */
const PLOT_LOCAL = [-0.55, 0.55].flatMap((lz) => [-1.1, 0, 1.1].map((lx) => ({ x: lx, z: lz })));

/**
 * 주민의 집 옆 작은 텃밭 (8단계: 마을 사람이 함께 쓰는 꽃밭 6칸).
 * 칸 상태는 서버가 방 상태로 보내 주고, 여기서는 자라는 단계에 맞는 모양만 그린다.
 */
export function Garden() {
  const plots = useActivityStore((s) => s.garden);
  const offset = useActivityStore((s) => s.clockOffset);
  // 자라는 단계는 시간이 지나면 바뀌므로 1초마다 다시 계산
  const [now, setNow] = useState(() => Date.now());
  // 자라는 중인 칸이 있을 때만 1초마다 다시 계산 (없으면 다시 그릴 필요 없음)
  const growing = plots.some((p) => p.plantedBy && p.waterCount > 0 && now - offset < p.wateredAt + GARDEN_GROW_MS + 1000);
  useEffect(() => {
    if (!growing) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [growing]);
  // 새 칸 상태가 오면 바로 지금 시각으로
  useEffect(() => setNow(Date.now()), [plots]);
  const byId = new Map(plots.map((p) => [p.plotId, p]));

  return (
    <group position={[GARDEN.x, 0, GARDEN.z]} rotation-y={GARDEN.rotY}>
      <mesh position-y={0.06} receiveShadow>
        <boxGeometry args={[GARDEN.width, 0.12, GARDEN.depth]} />
        <LowPolyMaterial color={palette.soil} roughness={1} />
      </mesh>
      {PLOT_LOCAL.map((l, i) => {
        const plot = byId.get(`plot-${i}`);
        return (
          <group key={i} position={[l.x, 0.12, l.z]}>
            {/* 칸마다 살짝 볼록한 두둑 */}
            <mesh position-y={0.02} receiveShadow>
              <boxGeometry args={[0.9, 0.06, 0.85]} />
              <LowPolyMaterial color={plot && plot.waterCount > 0 ? '#7a5238' : '#9a6b4b'} roughness={1} />
            </mesh>
            {plot?.plantedBy && <PlotPlant plot={plot} stage={plotStage(plot, now - offset)} seed={i} />}
          </group>
        );
      })}
      {/* 낮은 울타리 (앞쪽은 열려 있음) */}
      {[
        { x: 0, z: -GARDEN.depth / 2 - 0.1, len: GARDEN.width, rot: 0 },
        { x: -GARDEN.width / 2 - 0.1, z: 0, len: GARDEN.depth, rot: Math.PI / 2 },
        { x: GARDEN.width / 2 + 0.1, z: 0, len: GARDEN.depth, rot: Math.PI / 2 },
      ].map((f, i) => (
        <group key={i} position={[f.x, 0, f.z]} rotation-y={f.rot}>
          <mesh position-y={0.35} castShadow>
            <boxGeometry args={[f.len, 0.08, 0.06]} />
            <LowPolyMaterial color={palette.woodLight} />
          </mesh>
          {fencePosts(f.len).map((x, k) => (
            <mesh key={k} position={[x, 0.25, 0]} castShadow>
              <boxGeometry args={[0.09, 0.5, 0.09]} />
              <LowPolyMaterial color={palette.woodLight} />
            </mesh>
          ))}
        </group>
      ))}
    </group>
  );
}

/**
 * 씨앗 → 새싹 → 꽃봉오리 → 해바라기. 물이 필요하면 위에 물방울 표시가 둥실둥실.
 * 업데이트 8-4: 복숭아·레몬은 씨앗 → 새싹 → 작은 나무 → 열매 달린 작은 나무 (FruitTree).
 */
export function PlotPlant({ plot, stage, seed }: { plot: GardenPlot; stage: PlotStage; seed: number }) {
  const cropSeed = seedForCrop(plot.flowerId);
  const tree = GARDEN_CROPS[cropSeed].look === 'fruitTree';
  const sway = useRef<THREE.Group>(null);
  const drop = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime + seed * 1.3;
    if (sway.current) sway.current.rotation.z = Math.sin(t * 1.4) * 0.06;
    if (drop.current) drop.current.position.y = 0.95 + Math.sin(t * 2.5) * 0.06;
  });
  const growing = stage === 'growingSprout' || stage === 'growingBloom';
  return (
    <group>
      {stage === 'seed' && (
        <>
          {[-0.12, 0.1].map((x, k) => (
            <mesh key={k} position={[x, 0.07, k ? 0.06 : -0.05]}>
              <sphereGeometry args={[0.05, 6, 5]} />
              <LowPolyMaterial color="#5c3d28" />
            </mesh>
          ))}
        </>
      )}
      {(stage === 'growingSprout' || stage === 'sprout') && (
        <group ref={sway} position-y={0.05} scale={stage === 'growingSprout' ? 0.7 : 1}>
          <mesh position-y={0.12}>
            <cylinderGeometry args={[0.025, 0.03, 0.24, 5]} />
            <LowPolyMaterial color={palette.leaf[1]} />
          </mesh>
          {[-1, 1].map((d) => (
            <mesh key={d} position={[d * 0.09, 0.24, 0]} rotation-z={-d * 0.6} scale={[1, 0.45, 0.7]}>
              <sphereGeometry args={[0.1, 6, 5]} />
              <LowPolyMaterial color={palette.leaf[0]} />
            </mesh>
          ))}
        </group>
      )}
      {tree && (stage === 'growingBloom' || stage === 'bloom') && (
        <group ref={sway} position-y={0.02}>
          <FruitTree fruit={plot.flowerId === 'lemon' ? 'lemon' : 'peach'} ripe={stage === 'bloom'} />
        </group>
      )}
      {!tree && (stage === 'growingBloom' || stage === 'bloom') && (
        <group ref={sway} position-y={0.05}>
          <mesh position-y={0.32}>
            <cylinderGeometry args={[0.035, 0.045, 0.64, 6]} />
            <LowPolyMaterial color={palette.leaf[1]} />
          </mesh>
          {[-1, 1].map((d) => (
            <mesh key={d} position={[d * 0.12, 0.3, 0]} rotation-z={-d * 0.7} scale={[1, 0.4, 0.7]}>
              <sphereGeometry args={[0.13, 6, 5]} />
              <LowPolyMaterial color={palette.leaf[0]} />
            </mesh>
          ))}
          {stage === 'growingBloom' ? (
            // 꽃봉오리
            <mesh position-y={0.7}>
              <sphereGeometry args={[0.11, 7, 6]} />
              <LowPolyMaterial color="#9bc46a" />
            </mesh>
          ) : (
            // 활짝 핀 해바라기 (살짝 앞을 봄)
            <group position-y={0.74} rotation-x={-0.35}>
              {Array.from({ length: 10 }, (_, k) => {
                const a = (k / 10) * Math.PI * 2;
                return (
                  <mesh key={k} position={[Math.cos(a) * 0.17, Math.sin(a) * 0.17, 0]} rotation-z={a} scale={[1.6, 0.7, 0.4]}>
                    <sphereGeometry args={[0.07, 6, 4]} />
                    <LowPolyMaterial color="#ffd23f" />
                  </mesh>
                );
              })}
              <mesh position-z={0.02} scale={[1, 1, 0.45]}>
                <sphereGeometry args={[0.13, 8, 6]} />
                <LowPolyMaterial color="#7a4a26" />
              </mesh>
            </group>
          )}
        </group>
      )}
      {/* 물이 필요해요 */}
      {plotNeedsWater(stage) && (
        <group ref={drop}>
          <mesh>
            <sphereGeometry args={[0.08, 8, 6]} />
            <meshStandardMaterial color="#7cc8f2" emissive="#4aa8e0" emissiveIntensity={0.35} transparent opacity={0.9} />
          </mesh>
          <mesh position-y={0.08}>
            <coneGeometry args={[0.055, 0.1, 8]} />
            <meshStandardMaterial color="#7cc8f2" emissive="#4aa8e0" emissiveIntensity={0.35} transparent opacity={0.9} />
          </mesh>
        </group>
      )}
      {/* 자라는 중: 반짝이 한 점 */}
      {growing && (
        <mesh position-y={stage === 'growingBloom' ? 0.95 : 0.45}>
          <octahedronGeometry args={[0.04, 0]} />
          <meshBasicMaterial color="#fff6b8" />
        </mesh>
      )}
      <PlantedBy name={plot.plantedByName} />
    </group>
  );
}

/** 열매가 달리는 자리 (나무 꼭대기 둥근 잎 둘레) */
const FRUIT_SPOTS: readonly [number, number, number][] = [
  [0.22, 0.62, 0.12],
  [-0.2, 0.68, 0.14],
  [0.05, 0.58, -0.24],
  [-0.12, 0.84, -0.12],
  [0.16, 0.86, -0.06],
];

/** 업데이트 8-4: 텃밭의 작은 열매 나무. ripe 이면 복숭아(분홍)·레몬(노랑) 열매가 주렁주렁 */
function FruitTree({ fruit, ripe }: { fruit: 'peach' | 'lemon'; ripe: boolean }) {
  const c = palette.gardenFruit;
  return (
    <group scale={ripe ? 1 : 0.8}>
      <mesh position-y={0.24}>
        <cylinderGeometry args={[0.04, 0.06, 0.48, 6]} />
        <LowPolyMaterial color={palette.trunk} />
      </mesh>
      <mesh position-y={0.66} scale={[1, 0.85, 1]}>
        <icosahedronGeometry args={[0.28, 0]} />
        <LowPolyMaterial color={c.leaf} />
      </mesh>
      <mesh position={[0.12, 0.8, 0.06]} scale={[1, 0.8, 1]}>
        <icosahedronGeometry args={[0.16, 0]} />
        <LowPolyMaterial color={palette.leaf[0]} />
      </mesh>
      {ripe &&
        FRUIT_SPOTS.map(([x, y, z], k) => (
          <mesh key={k} position={[x, y, z]} scale={fruit === 'lemon' ? [1, 0.78, 0.78] : [1, 1, 1]}>
            <sphereGeometry args={[0.065, 7, 6]} />
            <LowPolyMaterial color={fruit === 'lemon' ? c.lemon : k % 2 ? c.peachBlush : c.peach} />
          </mesh>
        ))}
    </group>
  );
}

/** 누가 심었는지 작은 나무 팻말 (이름은 호버 대신 HUD 에서 보여 주므로 팻말만) */
function PlantedBy({ name }: { name: string }) {
  if (!name) return null;
  return (
    <group position={[0.36, 0, 0.32]}>
      <mesh position-y={0.12}>
        <boxGeometry args={[0.03, 0.24, 0.03]} />
        <LowPolyMaterial color={palette.woodLight} />
      </mesh>
      <mesh position-y={0.24}>
        <boxGeometry args={[0.16, 0.09, 0.02]} />
        <LowPolyMaterial color="#f3e2c4" />
      </mesh>
    </group>
  );
}
