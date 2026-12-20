import { memo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { bugPositionAt, getBugDef, groundHeightAt, type BugMotion } from '@little-forest/shared';
import { palette } from '../theme/palette';
import { LowPolyMaterial } from '../theme/materials';
import { serverNow } from '../environment/gameClock';
import { useBugStore, type BugView } from './bugStore';

/**
 * 업데이트 22-C: 마을 곤충. 어떤 곤충이 어디에 있는지는 서버가 정하고(state.bugs),
 * 돌아다니는 위치는 shared 의 bugPositionAt(곤충, 서버 시각) — 서버가 잡기 거리를 볼 때와 같은 값이다.
 * 매 프레임 바뀌는 위치·몸짓은 ref 로만 (React 상태 아님). 한 번에 최대 8마리라 작은 도형 몇 개씩만 쓴다.
 * 마을 공간에 있을 때만 그려진다 (GameCanvas).
 */
export const Bugs = memo(function Bugs() {
  const bugs = useBugStore((s) => s.bugs);
  return (
    <>
      {bugs.map((b) => (
        <Bug key={b.id} bug={b} />
      ))}
    </>
  );
});

/** 곤충 크기 — 캐릭터 옆에서도 보이게 실제보다 크게 */
const SCALE = 1.6;

function Bug({ bug }: { bug: BugView }) {
  const root = useRef<THREE.Group>(null);
  const body = useRef<THREE.Group>(null);
  const wingL = useRef<THREE.Group>(null);
  const wingR = useRef<THREE.Group>(null);
  const motion: BugMotion = getBugDef(bug.bugId)?.motion ?? 'crawl';
  const heading = useRef(0);

  useFrame(({ clock }) => {
    const g = root.current;
    if (!g) return;
    const now = serverNow();
    const p = bugPositionAt(bug, now);
    if (!p) return;
    const ahead = bugPositionAt(bug, now + 120);
    if (ahead) {
      const dx = ahead.x - p.x;
      const dz = ahead.z - p.z;
      // 가는 방향을 바라본다 (거의 멈춰 있으면 그대로)
      if (dx * dx + dz * dz > 1e-5) {
        const target = Math.atan2(dx, dz);
        let d = target - heading.current;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        heading.current += d * 0.25;
      }
    }
    g.position.set(p.x, groundHeightAt(p.x, p.z) + p.y, p.z);
    g.rotation.y = heading.current;
    const t = clock.elapsedTime;
    // 날개 파닥임 (나는 곤충만), 기는 곤충은 몸을 살짝 꼬물꼬물
    const flap = motion === 'flutter' ? Math.sin(t * 16) * 0.7 : motion === 'dart' || motion === 'circle' ? Math.sin(t * 40) * 0.35 : 0;
    if (wingL.current) wingL.current.rotation.z = 0.3 + flap;
    if (wingR.current) wingR.current.rotation.z = -0.3 - flap;
    if (body.current) body.current.position.y = motion === 'crawl' ? Math.abs(Math.sin(t * 8)) * 0.01 : 0;
  });

  return (
    <group ref={root} scale={SCALE}>
      <group ref={body}>
        <BugShape id={bug.bugId} wingL={wingL} wingR={wingR} />
      </group>
    </group>
  );
}

type WingRef = React.RefObject<THREE.Group | null>;

function Eyes({ z, y, gap = 0.035 }: { z: number; y: number; gap?: number }) {
  return (
    <>
      {[-1, 1].map((s) => (
        <mesh key={s} position={[s * gap, y, z]}>
          <sphereGeometry args={[0.012, 6, 5]} />
          <LowPolyMaterial color={palette.bug.eye} />
        </mesh>
      ))}
    </>
  );
}

/** 나비·나방 날개 한 쌍 (둥근 판 두 장씩) */
function Wings({ wingL, wingR, color, edge, size = 0.11 }: { wingL: WingRef; wingR: WingRef; color: string; edge: string; size?: number }) {
  const wing = (side: 1 | -1) => (
    <group ref={side === 1 ? wingR : wingL}>
      <mesh position={[side * size * 0.9, 0, 0.02]} scale={[1, 0.25, 1]}>
        <sphereGeometry args={[size, 8, 6]} />
        <LowPolyMaterial color={color} />
      </mesh>
      <mesh position={[side * size * 0.7, 0, -size * 0.8]} scale={[0.8, 0.22, 0.8]}>
        <sphereGeometry args={[size * 0.8, 8, 6]} />
        <LowPolyMaterial color={edge} />
      </mesh>
    </group>
  );
  return (
    <>
      {wing(-1)}
      {wing(1)}
    </>
  );
}

/** 투명한 날개 (꿀벌·매미·잠자리) */
function ClearWings({ wingL, wingR, length = 0.09, width = 0.03 }: { wingL: WingRef; wingR: WingRef; length?: number; width?: number }) {
  const wing = (side: 1 | -1) => (
    <group ref={side === 1 ? wingR : wingL} position={[0, 0.04, 0]}>
      <mesh position={[side * length * 0.6, 0, -0.01]} scale={[length / width, 0.2, 1]}>
        <sphereGeometry args={[width, 8, 6]} />
        <LowPolyMaterial color={palette.bug.wing} transparent opacity={0.7} />
      </mesh>
    </group>
  );
  return (
    <>
      {wing(-1)}
      {wing(1)}
    </>
  );
}

function Ball({ r, color, position = [0, 0, 0], scale = [1, 1, 1], emissive, emissiveIntensity }: {
  r: number;
  color: string;
  position?: [number, number, number];
  scale?: [number, number, number];
  emissive?: string;
  emissiveIntensity?: number;
}) {
  return (
    <mesh position={position} scale={scale}>
      <sphereGeometry args={[r, 10, 8]} />
      <LowPolyMaterial color={color} emissive={emissive} emissiveIntensity={emissiveIntensity} />
    </mesh>
  );
}

function BugShape({ id, wingL, wingR }: { id: string; wingL: WingRef; wingR: WingRef }) {
  const c = palette.bug;
  switch (id) {
    case 'yellow_butterfly':
      return (
        <>
          <Ball r={0.025} color={c.dot} scale={[1, 1, 2.6]} />
          <Wings wingL={wingL} wingR={wingR} color={c.butterfly} edge={c.butterflyEdge} />
        </>
      );
    case 'snow_moth':
      return (
        <>
          <Ball r={0.03} color={c.moth} scale={[1, 1, 2.2]} />
          <Wings wingL={wingL} wingR={wingR} color={c.moth} edge={c.mothEdge} size={0.1} />
        </>
      );
    case 'ladybug':
      return (
        <>
          <Ball r={0.06} color={c.ladybug} position={[0, 0.035, 0]} scale={[1, 0.7, 1.1]} />
          <Ball r={0.032} color={c.dot} position={[0, 0.03, 0.06]} />
          {[
            [0.025, 0.07, 0.01],
            [-0.025, 0.07, 0.01],
            [0.02, 0.065, -0.035],
            [-0.02, 0.065, -0.035],
          ].map((p, i) => (
            <Ball key={i} r={0.011} color={c.dot} position={p as [number, number, number]} />
          ))}
          <Eyes z={0.085} y={0.04} gap={0.015} />
        </>
      );
    case 'honeybee':
      return (
        <>
          <Ball r={0.045} color={c.bee} scale={[1, 1, 1.3]} />
          <Ball r={0.046} color={c.beeStripe} scale={[1, 1, 0.3]} position={[0, 0, -0.015]} />
          <Ball r={0.03} color={c.bee} position={[0, 0.005, 0.055]} />
          <Eyes z={0.08} y={0.015} gap={0.015} />
          <ClearWings wingL={wingL} wingR={wingR} />
        </>
      );
    case 'caterpillar':
      return (
        <>
          {[0, 1, 2, 3].map((i) => (
            <Ball key={i} r={0.032 - i * 0.002} color={c.caterpillar} position={[0, 0.03, 0.06 - i * 0.05]} />
          ))}
          <Ball r={0.036} color={c.caterpillarFace} position={[0, 0.035, 0.1]} />
          <Eyes z={0.13} y={0.045} gap={0.015} />
        </>
      );
    case 'cicada':
      return (
        <>
          <Ball r={0.04} color={c.cicada} scale={[1, 0.9, 1.6]} />
          <Eyes z={0.06} y={0.015} gap={0.03} />
          <ClearWings wingL={wingL} wingR={wingR} length={0.11} width={0.035} />
        </>
      );
    case 'rhino_beetle':
      return (
        <>
          <Ball r={0.065} color={c.beetle} position={[0, 0.04, -0.01]} scale={[1, 0.75, 1.3]} />
          <Ball r={0.04} color={c.beetleShine} position={[0, 0.045, 0.07]} />
          {/* 둥근 뿔 */}
          <mesh position={[0, 0.08, 0.1]} rotation={[-0.6, 0, 0]}>
            <capsuleGeometry args={[0.012, 0.05, 3, 6]} />
            <LowPolyMaterial color={c.beetleShine} />
          </mesh>
          <Eyes z={0.1} y={0.05} gap={0.022} />
        </>
      );
    case 'firefly':
      return (
        <>
          <Ball r={0.025} color={c.firefly} scale={[1, 1, 1.6]} position={[0, 0, 0.02]} />
          <Ball r={0.032} color={c.fireflyGlow} emissive={c.fireflyGlow} emissiveIntensity={1.6} position={[0, -0.005, -0.03]} />
          <ClearWings wingL={wingL} wingR={wingR} length={0.06} width={0.022} />
        </>
      );
    case 'dragonfly':
      return (
        <>
          <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, 0, -0.05]}>
            <capsuleGeometry args={[0.014, 0.16, 3, 6]} />
            <LowPolyMaterial color={c.dragonfly} />
          </mesh>
          <Ball r={0.03} color={c.dragonfly} position={[0, 0, 0.06]} />
          <Eyes z={0.08} y={0.012} gap={0.02} />
          <ClearWings wingL={wingL} wingR={wingR} length={0.14} width={0.025} />
        </>
      );
    case 'cricket':
      return (
        <>
          <Ball r={0.04} color={c.cricket} position={[0, 0.035, 0]} scale={[0.9, 0.8, 1.5]} />
          <Ball r={0.03} color={c.cricket} position={[0, 0.045, 0.06]} />
          {/* 뛰는 뒷다리 */}
          {[-1, 1].map((s) => (
            <mesh key={s} position={[s * 0.04, 0.04, -0.03]} rotation={[0.9, 0, 0]}>
              <capsuleGeometry args={[0.01, 0.06, 3, 5]} />
              <LowPolyMaterial color={c.cricket} />
            </mesh>
          ))}
          <Eyes z={0.085} y={0.055} gap={0.02} />
        </>
      );
    default:
      return <Ball r={0.04} color={c.ladybug} />;
  }
}
