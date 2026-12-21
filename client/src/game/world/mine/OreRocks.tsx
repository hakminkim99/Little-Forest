import { memo, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { GATHER_SPOTS, MINE_ACTION_MS, gatherSpotSpace, isOreRockKind, MINE_SPACE, mineActionMsFor, toolsToMask, type GatherSpot, type OreRockKind } from '@little-forest/shared';
import { useCombatStore } from '../../combat/combatStore';
import { palette } from '../../theme/palette';
import { LowPolyMaterial } from '../../theme/materials';
import { useActivityStore } from '../../../activity/activityStore';
import { useNetworkStore } from '../../../net/networkStore';
import { localMining, mineCrackState, stopLocalMining } from './miningState';

/**
 * 광산의 광석 바위 (업데이트 3-B). 자리·종류는 shared(GATHER_SPOTS, space = 'mine').
 * - 회색 바위에 종류별 색 점이 박혀 있다 (구리 주황, 철 베이지, 금 노랑, 다이아 하늘색, 석탄 검정)
 * - 누가 캐면 서버가 "사라짐"(gatherDepleted)으로 표시 → 모두의 화면에서 바위가 사라지고 돌무더기만 남는다 (충돌체도 그대로)
 * - 내가 캐는 동안: 곡괭이를 내리칠 때마다 바위가 흔들리고 금이 하나씩 늘어난다 (3단계)
 * 3-C: 광석 점이 살짝 빛나고, 금·다이아 바위는 몇 초마다 반짝임이 스친다. 부서지는 조각 연출은 MineEffects.
 */
function seeded(i: number): number {
  const s = Math.sin(i * 73.3 + 5.1) * 43758.5453;
  return s - Math.floor(s);
}

/** space: 이 공간의 광석 바위만 그린다 (업데이트 24-B: 깊은 광산 'mine2' 도 같은 바위) */
export const OreRocks = memo(function OreRocks({ space = MINE_SPACE }: { space?: string }) {
  const depleted = useActivityStore((s) => s.gatherDepleted);
  const spots = useMemo(() => GATHER_SPOTS.filter((s) => isOreRockKind(s.kind) && gatherSpotSpace(s) === space), [space]);
  return (
    <group>
      {spots.map((s, i) => (depleted.has(s.id) ? <Rubble key={s.id} spot={s} seed={i} /> : <OreRock key={s.id} spot={s} seed={i} />))}
    </group>
  );
});

/** 바위 위의 색 점 자리 (바위 반지름 1 기준 방향) */
const SPOT_DIRS: readonly [number, number, number][] = [
  [0.75, 0.55, 0.35],
  [-0.6, 0.7, 0.4],
  [0.1, 0.85, -0.55],
  [-0.35, 0.35, 0.85],
  [0.55, 0.25, -0.75],
];

function OreRock({ spot, seed }: { spot: GatherSpot; seed: number }) {
  const kind = spot.kind as OreRockKind;
  const shake = useRef<THREE.Group>(null);
  const cracks = useRef<(THREE.Mesh | null)[]>([]);
  const glint = useRef<THREE.Mesh>(null);
  const rare = kind === 'goldRock' || kind === 'diamondRock';
  const spotColor = palette.ore[kind];
  const spotCount = kind === 'stoneRock' ? 0 : rare ? 4 : 5;
  const rot = seeded(seed) * Math.PI * 2;

  useFrame(({ clock }) => {
    // 3-C: 금·다이아 바위의 반짝임 (바위마다 박자를 조금씩 다르게, 3초에 한 번)
    if (glint.current) {
      const k = ((clock.elapsedTime + seed * 0.77) % 3) / 3;
      const s = k < 0.12 ? Math.sin((k / 0.12) * Math.PI) : 0;
      glint.current.scale.setScalar(s * 0.16);
      glint.current.rotation.y = clock.elapsedTime * 3;
    }
    const mining = localMining.spotId === spot.id;
    let stage = 0;
    let jolt = 0;
    if (mining) {
      const elapsed = performance.now() - localMining.startedAt;
      // 서버 결과가 오지 않았는데 너무 오래됐거나, 내 캐기 동작이 끝났으면 표시를 거둔다
      const self = useNetworkStore.getState().players.find((p) => p.isSelf);
      if (elapsed > MINE_ACTION_MS + 1500 || (elapsed > 500 && self && self.action !== 'mine')) {
        stopLocalMining();
      } else {
        // 업데이트 25-B: 철 곡괭이가 있으면 더 빨리 금이 간다 (방 상태의 내 도구)
        const selfId = useNetworkStore.getState().selfSessionId;
        const tools = selfId ? toolsToMask(useCombatStore.getState().gear[selfId]?.tools ?? []) : 0;
        ({ stage, jolt } = mineCrackState(elapsed, mineActionMsFor(MINE_ACTION_MS, tools)));
      }
    }
    if (shake.current) {
      shake.current.position.x = Math.sin(performance.now() * 0.09) * 0.04 * jolt;
      shake.current.position.z = Math.cos(performance.now() * 0.11) * 0.03 * jolt;
    }
    cracks.current.forEach((m, i) => {
      if (m) m.visible = i < stage;
    });
  });

  return (
    <group position={[spot.x, 0, spot.z]} rotation-y={rot}>
      <group ref={shake}>
        {/* 바위 몸통 */}
        <mesh position-y={0.42} scale={[0.62, 0.5, 0.58]} castShadow receiveShadow>
          <dodecahedronGeometry args={[1, 0]} />
          <LowPolyMaterial color={palette.mineRock[seed % palette.mineRock.length]} />
        </mesh>
        <mesh position={[0.32, 0.18, 0.28]} scale={0.24} receiveShadow>
          <dodecahedronGeometry args={[1, 0]} />
          <LowPolyMaterial color={palette.mineRockDark} />
        </mesh>
        {/* 박힌 광석 색 점 (돌바위는 없음) */}
        {SPOT_DIRS.slice(0, spotCount).map(([x, y, z], i) => (
          <mesh key={i} position={[x * 0.55, 0.42 + y * 0.42, z * 0.52]} scale={rare ? 0.12 : 0.1} rotation={[seeded(seed + i) * 3, seeded(seed + i + 9) * 3, 0]}>
            <octahedronGeometry args={[1, 0]} />
            <meshStandardMaterial color={spotColor} flatShading roughness={rare ? 0.25 : 0.6} metalness={rare ? 0.3 : 0} emissive={spotColor} emissiveIntensity={rare ? 0.45 : kind === 'coalRock' ? 0 : 0.15} />
          </mesh>
        ))}
        {/* 3-C: 금·다이아 반짝임 */}
        {rare && (
          <mesh ref={glint} position={[SPOT_DIRS[0][0] * 0.6, 0.42 + SPOT_DIRS[0][1] * 0.48, SPOT_DIRS[0][2] * 0.58]} scale={0}>
            <octahedronGeometry args={[1, 0]} />
            <meshBasicMaterial color={palette.silverCoinShine} />
          </mesh>
        )}
        {/* 금 (내리칠 때마다 하나씩) */}
        {[
          { p: [0.1, 0.72, 0.42], r: [0.3, 0, 0.9], s: [0.04, 0.34, 0.02] },
          { p: [-0.3, 0.52, 0.42], r: [0.2, 0.4, -0.7], s: [0.04, 0.3, 0.02] },
          { p: [0.32, 0.45, 0.4], r: [0, -0.3, 0.3], s: [0.04, 0.36, 0.02] },
        ].map((c, i) => (
          <mesh
            key={i}
            ref={(m) => void (cracks.current[i] = m)}
            position={c.p as [number, number, number]}
            rotation={c.r as [number, number, number]}
            scale={c.s as [number, number, number]}
            visible={false}
          >
            <boxGeometry args={[1, 1, 1]} />
            <meshBasicMaterial color={palette.oreCrack} />
          </mesh>
        ))}
      </group>
    </group>
  );
}

/** 캐고 난 자리: 작은 돌무더기 (다시 나타날 때까지) */
function Rubble({ spot, seed }: { spot: GatherSpot; seed: number }) {
  return (
    <group position={[spot.x, 0, spot.z]} rotation-y={seeded(seed) * Math.PI * 2}>
      {[
        [0, 0.1, 0, 0.26],
        [0.28, 0.07, 0.12, 0.18],
        [-0.22, 0.07, 0.2, 0.16],
        [0.05, 0.06, -0.28, 0.15],
      ].map(([x, y, z, s], i) => (
        <mesh key={i} position={[x, y, z]} scale={[s * 1.3, s * 0.7, s * 1.2]} receiveShadow>
          <dodecahedronGeometry args={[1, 0]} />
          <LowPolyMaterial color={i === 0 ? palette.mineRockDark : palette.mineRock[(seed + i) % palette.mineRock.length]} />
        </mesh>
      ))}
    </group>
  );
}
