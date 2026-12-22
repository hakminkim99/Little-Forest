import { useEffect, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import type * as THREE from 'three';
import {
  GARDEN_BEDS,
  GARDEN_CROPS,
  GARDEN_GROW_MS,
  GARDEN_PLOT_LOCAL,
  GARDEN_SCARECROW_LOCAL,
  gardenPlotGrowMs,
  plotNeedsWater,
  plotStage,
  seedForCrop,
  type GardenPlot,
  type PlotStage,
} from '@little-forest/shared';
import { palette } from '../../theme/palette';
import { LowPolyMaterial } from '../../theme/materials';
import { useActivityStore } from '../../../activity/activityStore';
import { useUiStore } from '../../../store/uiStore';
import { NameTag } from '../../avatar/NameTag';
import { plotNameTag } from '../../interaction/gardenSeeds';
import { gardenFocusNeighbor, useSelfTools } from '../../homeFarm/wateringCanModel';
import { NeighborFrame, WaterSplash } from './WateringMarks';
/** 길이 len 울타리의 기둥 x 위치들 (약 0.6 간격, 양 끝 포함) */
function fencePosts(len: number): number[] {
  const gaps = Math.max(1, Math.round(len / 0.6));
  return Array.from({ length: gaps + 1 }, (_, k) => -len / 2 + (len / gaps) * k);
}

/** 지금 상호작용 대상인 텃밭 칸 id ('garden:plot-3:water:…' → 'plot-3') */
function focusedPlotId(targetId: string | undefined): string | null {
  if (!targetId?.startsWith('garden:')) return null;
  return targetId.split(':')[1] ?? null;
}

/**
 * 주민의 집 옆 작은 텃밭 (8단계: 마을 사람이 함께 쓰는 칸).
 * 업데이트 22-B: 밭 두 개 — 기존 밭(plot-0~5) + 서쪽 새 밭(plot-6~11, 허수아비).
 * 칸 상태는 서버가 방 상태로 보내 주고, 여기서는 자라는 단계에 맞는 모양만 그린다.
 */
export function Garden() {
  const plots = useActivityStore((s) => s.garden);
  const offset = useActivityStore((s) => s.clockOffset);
  const focused = useUiStore((s) => focusedPlotId(s.interactTarget?.id));
  // 자라는 단계는 시간이 지나면 바뀌므로 1초마다 다시 계산
  const [now, setNow] = useState(() => Date.now());
  // 자라는 중인 칸이 있을 때만 1초마다 다시 계산 (없으면 다시 그릴 필요 없음)
  const growing = plots.some((p) => p.plantedBy && p.waterCount > 0 && now - offset < p.wateredAt + gardenPlotGrowMs(p, GARDEN_GROW_MS) + 1000);
  useEffect(() => {
    if (!growing) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [growing]);
  // 새 칸 상태가 오면 바로 지금 시각으로
  useEffect(() => setNow(Date.now()), [plots]);
  const byId = new Map(plots.map((p) => [p.plotId, p]));
  // 업데이트 26-A: 구리 물뿌리개가 있으면 지금 물을 줄 때 같이 줄 옆 칸
  const targetId = useUiStore((s) => s.interactTarget?.id);
  const neighbor = gardenFocusNeighbor(targetId, useSelfTools(), plots, now - offset);

  return (
    <>
      {GARDEN_BEDS.map((bed, b) => (
        <group key={b} position={[bed.x, 0, bed.z]} rotation-y={bed.rotY}>
          <mesh position-y={0.06} receiveShadow>
            <boxGeometry args={[bed.width, 0.12, bed.depth]} />
            <LowPolyMaterial color={palette.soil} roughness={1} />
          </mesh>
          {GARDEN_PLOT_LOCAL.map((l, i) => {
            const n = b * GARDEN_PLOT_LOCAL.length + i;
            const plotId = `plot-${n}`;
            const plot = byId.get(plotId);
            const stage = plot ? plotStage(plot, now - offset, gardenPlotGrowMs(plot, GARDEN_GROW_MS)) : null;
            return (
              <group key={i} position={[l.x, 0.12, l.z]}>
                {/* 칸마다 살짝 볼록한 두둑 */}
                <mesh position-y={0.02} receiveShadow>
                  <boxGeometry args={[0.9, 0.06, 0.85]} />
                  <LowPolyMaterial color={plot && plot.waterCount > 0 ? '#7a5238' : '#9a6b4b'} roughness={1} />
                </mesh>
                {plot?.plantedBy && stage && <PlotPlant plot={plot} stage={stage} seed={n} />}
                <WaterSplash count={plot ? plot.waterCount : null} />
                {neighbor === plotId && <NeighborFrame width={0.96} depth={0.92} y={0.07} />}
                {plot?.plantedBy && stage && focused === plotId && (
                  <NameTag name={plotNameTag(plot.flowerId, plot.plantedByName, plot.waterCount, stage === 'bloom')} height={1.25} />
                )}
              </group>
            );
          })}
          {/* 낮은 울타리 (앞쪽은 열려 있음) */}
          {[
            { x: 0, z: -bed.depth / 2 - 0.1, len: bed.width, rot: 0 },
            { x: -bed.width / 2 - 0.1, z: 0, len: bed.depth, rot: Math.PI / 2 },
            { x: bed.width / 2 + 0.1, z: 0, len: bed.depth, rot: Math.PI / 2 },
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
          {b === 1 && <Scarecrow />}
        </group>
      ))}
    </>
  );
}

/** 업데이트 22-B: 새 밭의 허수아비 (밀짚모자를 쓴 웃는 얼굴, 기본 도형만) */
function Scarecrow() {
  return (
    <group position={[GARDEN_SCARECROW_LOCAL.x, 0, GARDEN_SCARECROW_LOCAL.z]}>
      <mesh position-y={0.55} castShadow>
        <cylinderGeometry args={[0.04, 0.05, 1.1, 6]} />
        <LowPolyMaterial color={palette.trunk} />
      </mesh>
      {/* 양팔 막대 */}
      <mesh position-y={0.82} rotation-z={Math.PI / 2} castShadow>
        <cylinderGeometry args={[0.03, 0.03, 0.8, 5]} />
        <LowPolyMaterial color={palette.trunk} />
      </mesh>
      {/* 체크무늬 옷 대신 둥근 조끼 */}
      <mesh position-y={0.78} scale={[1, 1.15, 0.8]} castShadow>
        <sphereGeometry args={[0.17, 7, 6]} />
        <LowPolyMaterial color="#e07a5f" />
      </mesh>
      {/* 머리 */}
      <mesh position-y={1.1} castShadow>
        <sphereGeometry args={[0.14, 8, 6]} />
        <LowPolyMaterial color="#f3e2c4" />
      </mesh>
      {/* 밀짚모자 */}
      <mesh position-y={1.2}>
        <cylinderGeometry args={[0.24, 0.24, 0.03, 10]} />
        <LowPolyMaterial color="#f2c46d" />
      </mesh>
      <mesh position-y={1.27}>
        <cylinderGeometry args={[0.1, 0.13, 0.12, 8]} />
        <LowPolyMaterial color="#f2c46d" />
      </mesh>
    </group>
  );
}

/**
 * 씨앗 → 새싹 → 꽃봉오리 → 해바라기. 물이 필요하면 위에 물방울 표시가 둥실둥실.
 * 업데이트 8-4: 복숭아·레몬은 씨앗 → 새싹 → 작은 나무 → 열매 달린 작은 나무 (FruitTree).
 * 업데이트 22-B: 채소(Veg: 잎 + 살짝 보이는 열매)·호박 덩굴(Vine). 제철에 심은 칸은 팻말 옆에 작은 분홍 꽃.
 */
export function PlotPlant({ plot, stage, seed }: { plot: GardenPlot; stage: PlotStage; seed: number }) {
  const cropSeed = seedForCrop(plot.flowerId);
  const look = GARDEN_CROPS[cropSeed].look;
  const tree = look === 'fruitTree';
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
      {(look === 'veg' || look === 'vine') && (stage === 'growingBloom' || stage === 'bloom') && (
        <group ref={sway} position-y={0.04}>
          {look === 'vine' ? <Vine ripe={stage === 'bloom'} /> : <Veg crop={plot.flowerId} ripe={stage === 'bloom'} />}
        </group>
      )}
      {look === 'flower' && (stage === 'growingBloom' || stage === 'bloom') && (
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
      {plot.inSeason && <SeasonMark />}
    </group>
  );
}

/** 업데이트 22-B: 제철에 심은 칸 표시 — 팻말 옆 작은 분홍 꽃 한 송이 */
function SeasonMark() {
  return (
    <group position={[-0.36, 0, 0.32]}>
      <mesh position-y={0.09}>
        <cylinderGeometry args={[0.012, 0.012, 0.18, 4]} />
        <LowPolyMaterial color={palette.leaf[1]} />
      </mesh>
      <mesh position-y={0.2}>
        <octahedronGeometry args={[0.055, 0]} />
        <LowPolyMaterial color="#ff9fc0" />
      </mesh>
    </group>
  );
}

const VEG_COLORS: Record<string, { fruit: string; leaf: string }> = {
  carrot: { fruit: '#f28c38', leaf: '#5fae4f' },
  tomato: { fruit: '#e8503a', leaf: '#4f9e4a' },
  cabbage: { fruit: '#c8e6a0', leaf: '#8cc56a' },
};

/** 업데이트 22-B: 채소 — 땅 위 잎 + 살짝 보이는 열매 (당근: 주황 뿌리 끝 / 토마토: 빨간 열매 / 배추: 둥근 통) */
function Veg({ crop, ripe }: { crop: string; ripe: boolean }) {
  const c = VEG_COLORS[crop] ?? VEG_COLORS.carrot;
  const scale = ripe ? 1 : 0.75;
  if (crop === 'cabbage') {
    return (
      <group scale={scale}>
        <mesh position-y={0.14} scale={[1, 0.8, 1]}>
          <icosahedronGeometry args={[0.2, 0]} />
          <LowPolyMaterial color={ripe ? c.fruit : c.leaf} />
        </mesh>
        <mesh position-y={0.1} scale={[1.35, 0.45, 1.35]}>
          <icosahedronGeometry args={[0.2, 0]} />
          <LowPolyMaterial color={c.leaf} />
        </mesh>
      </group>
    );
  }
  if (crop === 'tomato') {
    return (
      <group scale={scale}>
        <mesh position-y={0.24} scale={[1, 1.1, 1]}>
          <icosahedronGeometry args={[0.2, 0]} />
          <LowPolyMaterial color={c.leaf} />
        </mesh>
        {ripe &&
          [
            [0.15, 0.2, 0.1],
            [-0.12, 0.28, 0.12],
            [0.02, 0.16, -0.17],
          ].map(([x, y, z], k) => (
            <mesh key={k} position={[x, y, z]}>
              <sphereGeometry args={[0.07, 7, 6]} />
              <LowPolyMaterial color={c.fruit} />
            </mesh>
          ))}
      </group>
    );
  }
  // 당근: 뾰족한 잎 세 줄기 + 땅 위로 살짝 보이는 주황 뿌리
  return (
    <group scale={scale}>
      {[-0.5, 0, 0.5].map((r, k) => (
        <mesh key={k} position={[r * 0.12, 0.2, 0]} rotation-z={-r * 0.5}>
          <coneGeometry args={[0.05, 0.32, 5]} />
          <LowPolyMaterial color={c.leaf} />
        </mesh>
      ))}
      {ripe && (
        <mesh position-y={0.04} rotation-x={Math.PI}>
          <coneGeometry args={[0.08, 0.14, 6]} />
          <LowPolyMaterial color={c.fruit} />
        </mesh>
      )}
    </group>
  );
}

/** 업데이트 22-B: 호박 덩굴 — 넓은 잎 두 장 + 다 자라면 둥근 주황 호박 */
function Vine({ ripe }: { ripe: boolean }) {
  return (
    <group>
      {[
        [-0.18, -0.08, 0.4],
        [0.2, 0.12, -0.5],
      ].map(([x, z, r], k) => (
        <mesh key={k} position={[x, 0.05, z]} rotation={[-Math.PI / 2 + 0.25, 0, r]} scale={[1, 0.8, 1]}>
          <circleGeometry args={[0.17, 6]} />
          <meshStandardMaterial color={k ? palette.leaf[0] : palette.leaf[1]} flatShading roughness={0.9} side={2} />
        </mesh>
      ))}
      <mesh position={[0.05, 0.1, 0.05]} scale={ripe ? [1.25, 0.85, 1.25] : [0.6, 0.6, 0.6]}>
        <sphereGeometry args={[0.13, 8, 6]} />
        <LowPolyMaterial color={ripe ? '#f2913d' : '#9bc46a'} />
      </mesh>
      {ripe && (
        <mesh position={[0.05, 0.22, 0.05]}>
          <cylinderGeometry args={[0.015, 0.02, 0.07, 5]} />
          <LowPolyMaterial color={palette.trunk} />
        </mesh>
      )}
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
