import type { ReactNode } from 'react';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { LowPolyMaterial } from '../../../theme/materials';

/**
 * 가구 모델에 쓰는 작은 조각들.
 * - 같은 크기의 둥근 상자는 모양(geometry)을 한 번만 만들어 함께 쓴다 (가구가 많아도 새로 만들지 않음)
 * - 모든 조각은 프로젝트 공통 재질(LowPolyMaterial)을 쓴다 → StaticMerge 가 색이 같은 조각끼리 합친다
 */

type V3 = [number, number, number];

const roundBoxCache = new Map<string, THREE.BufferGeometry>();

/** 모서리가 둥근 상자 모양 (크기별로 한 번만 만든다) */
function roundBoxGeometry(w: number, h: number, d: number, radius: number): THREE.BufferGeometry {
  const r = Math.min(radius, w / 2 - 0.001, h / 2 - 0.001, d / 2 - 0.001);
  const key = [w, h, d, r].map((n) => n.toFixed(3)).join('|');
  let g = roundBoxCache.get(key);
  if (!g) {
    // 둥근 부분 2단 → 로우폴리 느낌의 부드러운 모서리
    g = new RoundedBoxGeometry(w, h, d, 2, Math.max(r, 0.002));
    roundBoxCache.set(key, g);
  }
  return g;
}

interface PartProps {
  position?: V3;
  rotation?: V3;
  color: string;
  emissive?: string;
  emissiveIntensity?: number;
  /** 그림자를 드리우는지 (아주 작은 조각은 끈다) */
  shadow?: boolean;
}

/** 둥근 모서리 상자 */
export function RoundBox({ size, radius = 0.04, position, rotation, color, emissive, emissiveIntensity, shadow = true }: PartProps & { size: V3; radius?: number }) {
  return (
    <mesh position={position} rotation={rotation} geometry={roundBoxGeometry(size[0], size[1], size[2], radius)} castShadow={shadow} receiveShadow>
      <LowPolyMaterial color={color} emissive={emissive} emissiveIntensity={emissiveIntensity} />
    </mesh>
  );
}

/** 원기둥 (다리·화분·둥근 탁자) */
export function Cylinder({
  top,
  bottom = top,
  height,
  segments = 12,
  position,
  rotation,
  color,
  emissive,
  emissiveIntensity,
  shadow = true,
}: PartProps & { top: number; bottom?: number; height: number; segments?: number }) {
  return (
    <mesh position={position} rotation={rotation} castShadow={shadow} receiveShadow>
      <cylinderGeometry args={[top, bottom, height, segments]} />
      <LowPolyMaterial color={color} emissive={emissive} emissiveIntensity={emissiveIntensity} />
    </mesh>
  );
}

/** 공 (잎사귀·꽃·손잡이) */
export function Ball({ radius, detail = 0, position, scale, color, emissive, emissiveIntensity, shadow = true }: PartProps & { radius: number; detail?: number; scale?: V3 }) {
  return (
    <mesh position={position} scale={scale} castShadow={shadow}>
      <icosahedronGeometry args={[radius, detail]} />
      <LowPolyMaterial color={color} emissive={emissive} emissiveIntensity={emissiveIntensity} />
    </mesh>
  );
}

/** 위쪽이 반원인 판 (아치형 머리판·등받이). 가운데 아래 = position */
export function ArchTop({ radius, thickness, position, color }: { radius: number; thickness: number; position: V3; color: string }) {
  return (
    <mesh position={position} rotation-x={Math.PI / 2} castShadow receiveShadow>
      <cylinderGeometry args={[radius, radius, thickness, 14, 1, false, Math.PI / 2, Math.PI]} />
      <LowPolyMaterial color={color} />
    </mesh>
  );
}

/** 네 귀퉁이 다리 (가운데 아래 기준, 바닥에서 height 까지) */
export function Legs({ width, depth, height, inset = 0.07, radius = 0.03, color }: { width: number; depth: number; height: number; inset?: number; radius?: number; color: string }) {
  const x = width / 2 - inset;
  const z = depth / 2 - inset;
  return (
    <>
      {[
        [-x, -z],
        [x, -z],
        [-x, z],
        [x, z],
      ].map(([lx, lz]) => (
        <Cylinder key={`${lx}|${lz}`} top={radius} bottom={radius * 0.8} height={height} segments={6} position={[lx, height / 2, lz]} color={color} shadow={false} />
      ))}
    </>
  );
}

/** 가구 하나의 자리 (방 로컬 좌표) */
export function Placed({ x, y, z, rotY, children }: { x: number; y: number; z: number; rotY: number; children: ReactNode }) {
  return (
    <group position={[x, y, z]} rotation-y={rotY}>
      {children}
    </group>
  );
}
