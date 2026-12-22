import { useEffect, useState } from 'react';
import {
  BALCONY,
  BALCONY_FENCE_COLORS,
  BALCONY_ROOM,
  BALCONY_SLOTS,
  HOME_GROW_MS,
  cropGrowMs,
  HOME_PLOTS,
  unlockedHomePlots,
  homePlotStage,
  type GardenPlot,
  type HouseInterior as Interior,
} from '@little-forest/shared';
import { palette } from '../../theme/palette';
import { LowPolyMaterial } from '../../theme/materials';
import { PlotPlant } from '../places/Garden';
import { useHomeFarmStore } from '../../homeFarm/homeFarmStore';
import { homeFocusNeighbor, useSelfTools } from '../../homeFarm/wateringCanModel';
import { NeighborFrame, WaterSplash } from '../places/WateringMarks';
import { useUiStore } from '../../../store/uiStore';

/**
 * 업데이트 20-A: 집 발코니 (개인 집 뒤 벽 바깥) 와 유리문.
 * 크기·자리는 shared/world/balcony.ts·data/homeFarm.ts 가 정한다 (서버 이동 범위·칸 좌표와 같은 값). 여기서는 그리기만.
 * 방 로컬 좌표(방 한가운데 = 0,0 · 뒤 벽 z = -4) 그룹 안에서 쓴다.
 */
const BACK_Z = -BALCONY_ROOM.depth / 2;
const W = BALCONY_ROOM.width;
const D = BALCONY.depth;
const T = BALCONY_ROOM.wallThickness;
const RAIL = BALCONY.railHeight;

/** 유리문: 닫혀 있으면 벽에 붙은 문, 열려 있으면 양쪽으로 열린 문. 로컬 원점 = 뒤 벽 안쪽 면 가운데 바닥, +z = 방 안쪽 */
export function GlassDoor({ open, trim }: { open: boolean; trim: string }) {
  const w = BALCONY.doorWidth;
  const h = 2.0;
  return (
    <group position={[0, 0, T / 2 + 0.01]}>
      {/* 문틀 */}
      {[-1, 1].map((d) => (
        <mesh key={d} position={[(d * (w + 0.1)) / 2, h / 2, 0.02]} castShadow>
          <boxGeometry args={[0.1, h, 0.1]} />
          <LowPolyMaterial color={trim} />
        </mesh>
      ))}
      <mesh position={[0, h + 0.04, 0.02]} castShadow>
        <boxGeometry args={[w + 0.3, 0.1, 0.1]} />
        <LowPolyMaterial color={trim} />
      </mesh>
      {open ? (
        // 활짝 열린 두 짝 (경첩 쪽 기둥에서 안쪽으로 접힘)
        [-1, 1].map((d) => (
          <group key={d} position={[(d * w) / 2, 0, 0.05]} rotation-y={-d * 1.25}>
            <mesh position={[(-d * w) / 4, h / 2, 0]}>
              <boxGeometry args={[w / 2, h - 0.05, 0.04]} />
              <meshStandardMaterial color="#bfe4f4" transparent opacity={0.35} />
            </mesh>
            <mesh position={[(-d * w) / 4, h / 2, 0]}>
              <boxGeometry args={[w / 2 + 0.02, 0.05, 0.05]} />
              <LowPolyMaterial color={trim} />
            </mesh>
          </group>
        ))
      ) : (
        <>
          {/* 닫힌 유리문: 유리 + 가운데 세로살·가로살 + 손잡이 */}
          <mesh position={[0, h / 2, 0.04]}>
            <boxGeometry args={[w, h - 0.05, 0.04]} />
            <meshStandardMaterial color="#bfe4f4" transparent opacity={0.45} />
          </mesh>
          <mesh position={[0, h / 2, 0.07]}>
            <boxGeometry args={[0.05, h - 0.05, 0.04]} />
            <LowPolyMaterial color={trim} />
          </mesh>
          <mesh position={[0, h * 0.55, 0.07]}>
            <boxGeometry args={[w, 0.05, 0.04]} />
            <LowPolyMaterial color={trim} />
          </mesh>
          {[-0.12, 0.12].map((x) => (
            <mesh key={x} position={[x, 1.0, 0.1]}>
              <sphereGeometry args={[0.04, 8, 6]} />
              <LowPolyMaterial color={palette.lampGlow} emissive={palette.lampGlow} emissiveIntensity={0.3} />
            </mesh>
          ))}
        </>
      )}
    </group>
  );
}

/** 발코니: 나무 바닥 + 낮은 난간(색은 주인이 고름) + 가구 + 열린 밭 칸 */
export function Balcony({ interior }: { interior: Interior }) {
  const farm = useHomeFarmStore();
  const mine = farm.space === interior.id;
  const fenceColor = BALCONY_FENCE_COLORS.find((c) => c.id === (mine ? farm.fence : 'cream'))?.color ?? BALCONY_FENCE_COLORS[0].color;
  return (
    <group>
      {/* 바닥 */}
      <mesh position={[0, -0.005, BACK_Z - D / 2]} receiveShadow>
        <boxGeometry args={[W, 0.03, D]} />
        <LowPolyMaterial color={palette.woodLight} />
      </mesh>
      {Array.from({ length: 5 }, (_, i) => (
        <mesh key={i} position={[-W / 2 + (W / 5) * (i + 0.5), 0.012, BACK_Z - D / 2]} receiveShadow>
          <boxGeometry args={[W / 5 - 0.03, 0.01, D - 0.04]} />
          <LowPolyMaterial color={i % 2 ? palette.wood : palette.woodLight} />
        </mesh>
      ))}
      <Rail color={fenceColor} />
      {mine && farm.items.map((it) => <BalconyThing key={it.slot} slot={it.slot} kind={it.kind} />)}
      <HomePlots interiorId={interior.id} />
    </group>
  );
}

/** 낮은 난간 (왼쪽·오른쪽·뒤쪽). 이동 범위는 shared 가 막으므로 그리기만 — 위에서 내려다봐도 가리지 않게 낮다 */
function Rail({ color }: { color: string }) {
  const zBack = BACK_Z - D;
  const posts = (len: number) => {
    const n = Math.max(1, Math.round(len / 1.0));
    return Array.from({ length: n + 1 }, (_, k) => -len / 2 + (len / n) * k);
  };
  const sides = [
    { x: 0, z: zBack, len: W, rot: 0 },
    { x: -W / 2, z: BACK_Z - D / 2, len: D, rot: Math.PI / 2 },
    { x: W / 2, z: BACK_Z - D / 2, len: D, rot: Math.PI / 2 },
  ];
  return (
    <>
      {sides.map((f, i) => (
        <group key={i} position={[f.x, 0, f.z]} rotation-y={f.rot}>
          <mesh position-y={RAIL} castShadow>
            <boxGeometry args={[f.len, 0.07, 0.08]} />
            <LowPolyMaterial color={color} />
          </mesh>
          <mesh position-y={RAIL * 0.5} castShadow>
            <boxGeometry args={[f.len, 0.04, 0.04]} />
            <LowPolyMaterial color={palette.woodLight} />
          </mesh>
          {posts(f.len).map((x, k) => (
            <mesh key={k} position={[x, RAIL / 2, 0]} castShadow>
              <boxGeometry args={[0.08, RAIL, 0.08]} />
              <LowPolyMaterial color={color} />
            </mesh>
          ))}
        </group>
      ))}
    </>
  );
}

/** 밭 6칸: 낮은 화분 상자 + 자라는 단계별 모습 (마을 텃밭 모델 재사용). 상태는 서버가 보낸 값, 단계는 시간이 지나면 바뀌어 1초마다 다시 계산 */
function HomePlots({ interiorId }: { interiorId: string }) {
  const farm = useHomeFarmStore();
  const mine = farm.space === interiorId;
  const plots = mine ? farm.plots : [];
  const open = unlockedHomePlots(mine ? farm.plotCount : 6);
  const offset = farm.clockOffset;
  const [now, setNow] = useState(() => Date.now());
  // 자라는 중인 칸이 있을 때만 1초마다 다시 계산
  const growing = plots.some((p) => p.waterCount > 0 && now - offset < p.wateredAt + cropGrowMs(HOME_GROW_MS, p.inSeason) + 1000);
  useEffect(() => {
    if (!growing) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [growing]);
  useEffect(() => setNow(Date.now()), [plots]);
  const byId = new Map(plots.map((p) => [p.plotId, p]));
  // 업데이트 26-A: 구리 물뿌리개가 있으면 지금 물을 줄 때 같이 줄 옆 칸 (주인·대신 물 주는 손님)
  const targetId = useUiStore((s) => s.interactTarget?.id);
  const neighbor = homeFocusNeighbor(targetId, useSelfTools(), plots, open.length, now - offset);
  return (
    <>
      {open.map((def) => {
        const i = HOME_PLOTS.indexOf(def);
        const p = byId.get(def.id);
        // 마을 텃밭 모델이 쓰는 모양으로 바꿔 넘긴다 (이름표 팻말은 없다)
        const view: GardenPlot | null = p
          ? { plotId: p.plotId, plantedBy: 'owner', plantedByName: '', flowerId: p.cropId, waterCount: p.waterCount, wateredAt: p.wateredAt, plantedAt: 0, inSeason: p.inSeason === true }
          : null;
        return (
          <group key={def.id} position={[def.lx, 0.02, def.lz]}>
            {/* 화분 상자 (걸어 지나갈 수 있는 낮은 상자) */}
            <mesh position-y={0.06} castShadow receiveShadow>
              <boxGeometry args={[1.25, 0.12, 0.9]} />
              <LowPolyMaterial color={palette.woodDark} />
            </mesh>
            <mesh position-y={0.125} receiveShadow>
              <boxGeometry args={[1.1, 0.04, 0.75]} />
              <LowPolyMaterial color={p && p.waterCount > 0 ? '#7a5238' : '#9a6b4b'} roughness={1} />
            </mesh>
            {view && (
              <group position-y={0.14}>
                <PlotPlant plot={view} stage={homePlotStage(p!, now - offset)} seed={i} />
              </group>
            )}
            <group position-y={0.14}>
              <WaterSplash count={p ? p.waterCount : null} />
            </group>
            {neighbor === def.id && <NeighborFrame width={1.3} depth={0.95} y={0.15} />}
          </group>
        );
      })}
    </>
  );
}

/** 뒤 난간 쪽 가구 한 개 (기본 도형 + palette). 걷는 데 방해하지 않는 장식이라 충돌은 없다 */
function BalconyThing({ slot, kind }: { slot: number; kind: string }) {
  const at = BALCONY_SLOTS[slot];
  if (!at) return null;
  return (
    <group position={[at.lx, 0.02, at.lz]}>
      {kind === 'pot' && (
        <>
          <mesh position-y={0.17} castShadow>
            <cylinderGeometry args={[0.2, 0.15, 0.34, 10]} />
            <LowPolyMaterial color="#c9744f" />
          </mesh>
          <mesh position-y={0.46} castShadow>
            <icosahedronGeometry args={[0.24, 0]} />
            <LowPolyMaterial color="#6fb35e" />
          </mesh>
        </>
      )}
      {kind === 'lantern' && (
        <>
          <mesh position-y={0.4} castShadow>
            <cylinderGeometry args={[0.04, 0.05, 0.8, 6]} />
            <LowPolyMaterial color={palette.woodDark} />
          </mesh>
          <mesh position-y={0.85} castShadow>
            <boxGeometry args={[0.22, 0.28, 0.22]} />
            <LowPolyMaterial color={palette.lampGlow} emissive={palette.lampGlow} emissiveIntensity={0.6} />
          </mesh>
        </>
      )}
      {kind === 'chair' && (
        <>
          <mesh position-y={0.28} castShadow>
            <boxGeometry args={[0.46, 0.06, 0.46]} />
            <LowPolyMaterial color={palette.wood} />
          </mesh>
          <mesh position={[0, 0.55, 0.2]} castShadow>
            <boxGeometry args={[0.46, 0.5, 0.05]} />
            <LowPolyMaterial color={palette.woodLight} />
          </mesh>
          {[-0.19, 0.19].flatMap((x) => [-0.19, 0.19].map((z) => (
            <mesh key={`${x}:${z}`} position={[x, 0.13, z]} castShadow>
              <boxGeometry args={[0.05, 0.26, 0.05]} />
              <LowPolyMaterial color={palette.woodDark} />
            </mesh>
          )))}
        </>
      )}
      {kind === 'table' && (
        <>
          <mesh position-y={0.4} castShadow>
            <cylinderGeometry args={[0.32, 0.32, 0.05, 12]} />
            <LowPolyMaterial color={palette.woodLight} />
          </mesh>
          <mesh position-y={0.2} castShadow>
            <cylinderGeometry args={[0.05, 0.07, 0.4, 8]} />
            <LowPolyMaterial color={palette.woodDark} />
          </mesh>
          <mesh position={[0.1, 0.48, 0]} castShadow>
            <cylinderGeometry args={[0.07, 0.06, 0.1, 8]} />
            <LowPolyMaterial color="#f5efe6" />
          </mesh>
        </>
      )}
    </group>
  );
}
