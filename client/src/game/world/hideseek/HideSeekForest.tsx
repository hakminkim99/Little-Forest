import { memo, useLayoutEffect, useMemo } from 'react';
import { useThree } from '@react-three/fiber';
import * as THREE from 'three';
import {
  HIDE_FIELD,
  HIDE_LOBBY,
  HIDE_LOBBY_POSTS,
  HIDE_LOBBY_POST_R,
  HIDE_ORIGIN,
  HIDE_PROPS,
  HIDE_SPOTS,
  type HideProp,
  type HideSpot,
} from '@little-forest/shared';
import { palette } from '../../theme/palette';
import { LowPolyMaterial } from '../../theme/materials';
import { StaticMerge } from '../StaticMerge';

/**
 * 숨바꼭질 숲 (업데이트 20-C). 크기·나무·숨는 자리·대기 정자는 shared/world/hideSeek.ts 가 정한다 (서버 충돌과 같은 값).
 * 여기서는 그리기만 한다. 움직이지 않는 것은 모두 StaticMerge 로 합친다.
 * 숲 로컬 좌표: 출구·대기 정자 = +z 쪽, 숨는 자리들은 -z 쪽. 밝고 포근한 풀밭 (무섭지 않게).
 */
const { width: W, depth: D } = HIDE_FIELD;

function seeded(i: number): number {
  const s = Math.sin(i * 127.1 + 74.7) * 43758.5453;
  return s - Math.floor(s);
}

export const HideSeekForest = memo(function HideSeekForest() {
  return (
    <group position={[HIDE_ORIGIN.x, 0, HIDE_ORIGIN.z]}>
      <HideLighting />
      <StaticMerge>
        <Ground />
        <Fence />
        <OuterTrees />
        <ExitArch />
        <LobbyPavilion />
        {HIDE_PROPS.map((p, i) => (
          <Prop key={p.id} p={p} seed={i} />
        ))}
        {HIDE_SPOTS.map((s) => (
          <SpotModel key={s.id} spot={s} />
        ))}
      </StaticMerge>
    </group>
  );
});

function HideLighting() {
  const scene = useThree((s) => s.scene);
  const fog = useMemo(() => new THREE.FogExp2(palette.hide.fog, 0.012), []);
  useLayoutEffect(() => {
    scene.fog = fog;
    return () => {
      if (scene.fog === fog) scene.fog = null;
    };
  }, [scene, fog]);
  return (
    <>
      <hemisphereLight args={['#f6fae8', '#6d8e5a', 1.3]} />
      <directionalLight position={[12, 24, 18]} intensity={1.6} color={palette.sun} />
      <ambientLight intensity={0.25} color="#eef4dc" />
    </>
  );
}

function Ground() {
  return (
    <group>
      <mesh position={[0, -0.08, 0]} receiveShadow>
        <boxGeometry args={[W + 40, 0.1, D + 40]} />
        <LowPolyMaterial color={palette.hide.ground2} />
      </mesh>
      <mesh position={[0, -0.03, 0]} receiveShadow>
        <boxGeometry args={[W, 0.06, D]} />
        <LowPolyMaterial color={palette.hide.ground} />
      </mesh>
      {/* 대기 정자 바닥과 출구로 이어지는 길 */}
      <mesh position={[0, 0.01, (HIDE_LOBBY.minZ + HIDE_LOBBY.maxZ) / 2]} receiveShadow>
        <boxGeometry args={[HIDE_LOBBY.maxX - HIDE_LOBBY.minX, 0.03, HIDE_LOBBY.maxZ - HIDE_LOBBY.minZ]} />
        <LowPolyMaterial color={palette.hide.lobbyFloor} />
      </mesh>
      <mesh position={[0, 0.005, D / 2 - 1.2]} receiveShadow>
        <boxGeometry args={[2.2, 0.02, 3]} />
        <LowPolyMaterial color={palette.hide.path} />
      </mesh>
      {Array.from({ length: 22 }, (_, i) => (
        <mesh key={i} position={[(seeded(i) - 0.5) * (W - 3), 0.004, -D / 2 + 2 + seeded(i + 40) * (D - 14)]} rotation-y={seeded(i + 80) * Math.PI} receiveShadow>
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
    const out: { x: number; z: number }[] = [];
    const step = 2;
    for (let x = -W / 2; x <= W / 2 + 1e-6; x += step) {
      out.push({ x, z: -D / 2 });
      if (Math.abs(x) > 1.6) out.push({ x, z: D / 2 });
    }
    for (let z = -D / 2 + step; z < D / 2; z += step) {
      out.push({ x: -W / 2, z });
      out.push({ x: W / 2, z });
    }
    return out;
  }, []);
  return (
    <group>
      {posts.map((p, i) => (
        <mesh key={i} position={[p.x, 0.5, p.z]} castShadow>
          <boxGeometry args={[0.18, 1.0, 0.18]} />
          <LowPolyMaterial color={palette.woodDark} />
        </mesh>
      ))}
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

function OuterTrees() {
  const trees = useMemo(() => {
    const out: { x: number; z: number; s: number }[] = [];
    let i = 0;
    const ring = (x: number, z: number) => {
      out.push({ x: x + (seeded(i) - 0.5) * 1.2, z: z + (seeded(i + 500) - 0.5) * 1.2, s: 0.9 + seeded(i + 900) * 0.6 });
      i++;
    };
    for (let x = -W / 2 - 2; x <= W / 2 + 2; x += 2.8) {
      ring(x, -D / 2 - 2.2);
      ring(x, -D / 2 - 5);
      if (Math.abs(x) > 4) ring(x, D / 2 + 2.4);
    }
    for (let z = -D / 2; z <= D / 2; z += 2.8) {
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
        <PineTree key={i} x={t.x} z={t.z} scale={t.s * 1.3} seed={i} />
      ))}
    </group>
  );
}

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

/** 대기 정자: 네 기둥 + 둥근 지붕 (친구들이 모여 시작을 기다리는 곳) */
function LobbyPavilion() {
  const cx = (HIDE_LOBBY.minX + HIDE_LOBBY.maxX) / 2;
  const cz = (HIDE_LOBBY.minZ + HIDE_LOBBY.maxZ) / 2;
  const w = HIDE_LOBBY.maxX - HIDE_LOBBY.minX;
  const d = HIDE_LOBBY.maxZ - HIDE_LOBBY.minZ;
  return (
    <group>
      {HIDE_LOBBY_POSTS.map((p, i) => (
        <mesh key={i} position={[p.x, 1.2, p.z]} castShadow>
          <cylinderGeometry args={[HIDE_LOBBY_POST_R, HIDE_LOBBY_POST_R + 0.04, 2.4, 7]} />
          <LowPolyMaterial color={palette.trunk} />
        </mesh>
      ))}
      <mesh position={[cx, 2.7, cz]} castShadow>
        <coneGeometry args={[Math.hypot(w, d) / 2 + 0.4, 1.2, 8]} />
        <LowPolyMaterial color={palette.hide.roof} />
      </mesh>
      <mesh position={[cx, 3.45, cz]} castShadow>
        <icosahedronGeometry args={[0.3, 0]} />
        <LowPolyMaterial color={palette.leaf[0]} />
      </mesh>
    </group>
  );
}

function Prop({ p, seed }: { p: HideProp; seed: number }) {
  if (p.kind === 'pine') return <PineTree x={p.x} z={p.z} scale={p.scale} seed={seed} />;
  if (p.kind === 'tree') return <RoundTree x={p.x} z={p.z} scale={p.scale} seed={seed} />;
  return (
    <mesh position={[p.x, p.r * 0.7, p.z]} rotation-y={p.rotY} scale={p.r * 1.25} castShadow>
      <icosahedronGeometry args={[1, 0]} />
      <LowPolyMaterial color={palette.bush[seed % palette.bush.length]} />
    </mesh>
  );
}

function PineTree({ x, z, scale, seed }: { x: number; z: number; scale: number; seed: number }) {
  const c = palette.pine[seed % palette.pine.length];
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

function RoundTree({ x, z, scale, seed }: { x: number; z: number; scale: number; seed: number }) {
  return (
    <group position={[x, 0, z]} scale={scale}>
      <mesh position-y={0.6} castShadow>
        <cylinderGeometry args={[0.18, 0.24, 1.2, 6]} />
        <LowPolyMaterial color={palette.trunk} />
      </mesh>
      <mesh position-y={1.7} castShadow>
        <icosahedronGeometry args={[1.0, 0]} />
        <LowPolyMaterial color={palette.leaf[seed % palette.leaf.length]} />
      </mesh>
    </group>
  );
}

/** 숨는 자리 (덤불·통나무·바위·속 빈 나무·건초더미·나무 상자). 충돌 반지름 안에 들어가는 크기 */
function SpotModel({ spot }: { spot: HideSpot }) {
  const r = spot.r;
  return (
    <group position={[spot.x, 0, spot.z]} rotation-y={spot.rotY}>
      {spot.kind === 'bush' && (
        <>
          {[0, 1, 2].map((i) => (
            <mesh key={i} position={[Math.cos(i * 2.1) * r * 0.35, r * 0.55, Math.sin(i * 2.1) * r * 0.35]} castShadow>
              <icosahedronGeometry args={[r * 0.75, 0]} />
              <LowPolyMaterial color={palette.bush[i % palette.bush.length]} />
            </mesh>
          ))}
        </>
      )}
      {spot.kind === 'log' && (
        <mesh position={[0, r * 0.45, 0]} rotation-z={Math.PI / 2} castShadow>
          <cylinderGeometry args={[r * 0.45, r * 0.45, r * 2.1, 8]} />
          <LowPolyMaterial color={palette.hide.log} />
        </mesh>
      )}
      {spot.kind === 'rock' && (
        <mesh position={[0, r * 0.6, 0]} scale={[r * 1.1, r * 0.9, r]} castShadow>
          <dodecahedronGeometry args={[1, 0]} />
          <LowPolyMaterial color={palette.hide.rock} />
        </mesh>
      )}
      {spot.kind === 'hollowTree' && (
        <>
          <mesh position={[0, 1.1, 0]} castShadow>
            <cylinderGeometry args={[r * 0.65, r * 0.8, 2.2, 8]} />
            <LowPolyMaterial color={palette.hide.hollow} />
          </mesh>
          <mesh position={[0, 2.4, 0]} castShadow>
            <icosahedronGeometry args={[r * 1.2, 0]} />
            <LowPolyMaterial color={palette.leaf[0]} />
          </mesh>
          <mesh position={[0, 0.55, r * 0.7]} castShadow>
            <boxGeometry args={[0.5, 0.9, 0.12]} />
            <LowPolyMaterial color={palette.trunk} />
          </mesh>
        </>
      )}
      {spot.kind === 'haystack' && (
        <>
          <mesh position={[0, r * 0.55, 0]} castShadow>
            <cylinderGeometry args={[r * 0.7, r * 0.95, r * 1.1, 8]} />
            <LowPolyMaterial color={palette.hide.hay} />
          </mesh>
          <mesh position={[0, r * 1.25, 0]} castShadow>
            <coneGeometry args={[r * 0.75, r * 0.7, 8]} />
            <LowPolyMaterial color={palette.hide.hayDark} />
          </mesh>
        </>
      )}
      {spot.kind === 'crate' && (
        <>
          <mesh position={[0, r * 0.55, 0]} castShadow>
            <boxGeometry args={[r * 1.5, r * 1.1, r * 1.5]} />
            <LowPolyMaterial color={palette.hide.crate} />
          </mesh>
          <mesh position={[0, r * 1.15, 0]} castShadow>
            <boxGeometry args={[r * 1.6, r * 0.12, r * 1.6]} />
            <LowPolyMaterial color={palette.woodDark} />
          </mesh>
        </>
      )}
    </group>
  );
}

