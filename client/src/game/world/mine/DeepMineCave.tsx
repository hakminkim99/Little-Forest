import { memo, useEffect, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import type * as THREE from 'three';
import { MINE2, MINE2_CRYSTALS, MINE2_PILLARS, MINE2_ROOM, MINE2_SPACE } from '@little-forest/shared';
import { palette } from '../../theme/palette';
import { StaticMerge } from '../StaticMerge';
import { OreRocks } from './OreRocks';
import { MineEffects } from './MineEffects';
import { CaveLighting, MineFloor, MineLanternPost, MinePillar, MineRockRim } from './MineCave';
import { Portal } from '../cave/Portal';
import { setCaveAmbience } from '../../../sound/soundscape';

/**
 * 업데이트 24-B: 깊은 광산. 크기·기둥·바위·출구 포탈은 shared/world/deepMine.ts (서버 충돌과 같은 값), 여기서는 그리기만 한다.
 * 1층(MineCave)과 같은 바닥·낮은 바위벽·기둥·랜턴에, 벽 가까이 빛나는 수정이 반짝인다. 출구는 나무 문틀 대신 포탈.
 * 로컬 좌표: 출구 포탈 = +z 쪽 끝, 안쪽 = -z.
 */
const { width: W, depth: D, wallThickness: T } = MINE2_ROOM;
const LANTERNS: readonly [number, number][] = [
  [-5.75, 6.5],
  [5.75, 1.5],
  [-5.75, -5.0],
  [5.75, -10.3],
];
/** 출구 포탈 (로컬) */
const EXIT = { x: MINE2.exit.x - MINE2.origin.x, z: MINE2.exit.z - MINE2.origin.z };

export const DeepMineCave = memo(function DeepMineCave() {
  // 1층처럼 새소리 대신 물방울 소리
  useEffect(() => {
    setCaveAmbience(true);
    return () => setCaveAmbience(false);
  }, []);
  return (
    <group position={[MINE2.origin.x, 0, MINE2.origin.z]}>
      <CaveLighting lanterns={LANTERNS} depth={D} exitColor={palette.minePortal.portal} />
      <StaticMerge>
        <MineFloor width={W} depth={D} wall={T} />
        <MineRockRim width={W} depth={D} />
        {MINE2_PILLARS.map((p, i) => (
          <MinePillar key={i} x={p.x} z={p.z} r={p.r} seed={i + 3} />
        ))}
        {LANTERNS.map(([x, z]) => (
          <MineLanternPost key={`${x}${z}`} x={x} z={z} />
        ))}
      </StaticMerge>
      <Crystals />
      <Portal x={EXIT.x} z={EXIT.z} rotY={0} colors={palette.minePortal} />
      {/* 광석 바위·캐는 연출 (1층과 같은 컴포넌트, 이 공간 바위만) */}
      <group position={[-MINE2.origin.x, 0, -MINE2.origin.z]}>
        <OreRocks space={MINE2_SPACE} />
        <MineEffects space={MINE2_SPACE} />
      </group>
    </group>
  );
});

/** 벽 가까이 빛나는 수정 무리 (부딪히지 않음). 천천히 밝아졌다 어두워진다 — ref 로만 (React 상태 없음) */
function Crystals() {
  const mats = useRef<(THREE.MeshBasicMaterial | null)[]>([]);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    mats.current.forEach((m, i) => {
      if (m) m.opacity = 0.75 + Math.sin(t * 1.6 + i * 1.3) * 0.2;
    });
  });
  return (
    <group>
      {MINE2_CRYSTALS.map((c, i) => {
        const color = palette.mineCrystal[c.hue % palette.mineCrystal.length];
        return (
          <group key={i} position={[c.x, 0, c.z]} scale={c.scale} rotation-y={i * 1.7}>
            {[
              [0, 0.55, 0, 0.22, 1.1, 0],
              [0.22, 0.35, 0.1, 0.15, 0.7, 0.35],
              [-0.18, 0.3, -0.12, 0.13, 0.6, -0.4],
            ].map(([x, y, z, r, h, tilt], k) => (
              // 세로로 길쭉한 수정 (높이 h)
              <mesh key={k} position={[x, y, z]} rotation-z={tilt} scale={[1, h / (2 * r), 1]}>
                <octahedronGeometry args={[r, 0]} />
                <meshBasicMaterial ref={k === 0 ? (m) => void (mats.current[i] = m) : undefined} color={color} transparent opacity={0.9} />
              </mesh>
            ))}
          </group>
        );
      })}
    </group>
  );
}
