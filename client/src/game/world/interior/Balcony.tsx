import { useEffect, useState } from 'react';
import {
  BALCONY,
  BALCONY_ROOM,
  HOME_GROW_MS,
  HOME_PLOTS,
  homePlotStage,
  type GardenPlot,
  type HouseInterior as Interior,
} from '@little-forest/shared';
import { palette } from '../../theme/palette';
import { LowPolyMaterial } from '../../theme/materials';
import { PlotPlant } from '../places/Garden';
import { useHomeFarmStore } from '../../homeFarm/homeFarmStore';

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

/** 발코니: 나무 바닥 + 낮은 난간 + 밭 6칸 */
export function Balcony({ interior }: { interior: Interior }) {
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
      <Rail />
      <HomePlots interiorId={interior.id} />
    </group>
  );
}

/** 낮은 난간 (왼쪽·오른쪽·뒤쪽). 이동 범위는 shared 가 막으므로 그리기만 — 위에서 내려다봐도 가리지 않게 낮다 */
function Rail() {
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
            <LowPolyMaterial color={palette.woodDark} />
          </mesh>
          <mesh position-y={RAIL * 0.5} castShadow>
            <boxGeometry args={[f.len, 0.04, 0.04]} />
            <LowPolyMaterial color={palette.woodLight} />
          </mesh>
          {posts(f.len).map((x, k) => (
            <mesh key={k} position={[x, RAIL / 2, 0]} castShadow>
              <boxGeometry args={[0.08, RAIL, 0.08]} />
              <LowPolyMaterial color={palette.woodDark} />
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
  const offset = farm.clockOffset;
  const [now, setNow] = useState(() => Date.now());
  // 자라는 중인 칸이 있을 때만 1초마다 다시 계산
  const growing = plots.some((p) => p.waterCount > 0 && now - offset < p.wateredAt + HOME_GROW_MS + 1000);
  useEffect(() => {
    if (!growing) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [growing]);
  useEffect(() => setNow(Date.now()), [plots]);
  const byId = new Map(plots.map((p) => [p.plotId, p]));
  return (
    <>
      {HOME_PLOTS.map((def, i) => {
        const p = byId.get(def.id);
        // 마을 텃밭 모델이 쓰는 모양으로 바꿔 넘긴다 (이름표 팻말은 없다)
        const view: GardenPlot | null = p
          ? { plotId: p.plotId, plantedBy: 'owner', plantedByName: '', flowerId: p.cropId, waterCount: p.waterCount, wateredAt: p.wateredAt, plantedAt: 0 }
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
          </group>
        );
      })}
    </>
  );
}
