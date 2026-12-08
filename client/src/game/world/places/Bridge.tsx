import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { BRIDGE, BRIDGE_END_TOP, BRIDGE_PLANKS, bridgeArchY } from '@little-forest/shared';
import { palette } from '../../theme/palette';
import { LowPolyMaterial } from '../../theme/materials';

/**
 * 다리 끝 경사로: 옆에서 보면 직각삼각형인 나무 쐐기.
 * 윗면이 (끝 발판 윗면 높이) → (땅 0) 직선이라 shared/world/height.ts 의 발 높이와 똑같다.
 */
function createRampGeometry(side: 1 | -1): THREE.BufferGeometry {
  const half = BRIDGE.length / 2;
  const shape = new THREE.Shape([
    new THREE.Vector2(side * half, 0),
    new THREE.Vector2(side * half, BRIDGE_END_TOP),
    new THREE.Vector2(side * (half + BRIDGE.rampLength), 0),
  ]);
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: BRIDGE.width, bevelEnabled: false });
  // 도형의 x → 다리 길이 방향(z), 밀어낸 방향 → 다리 너비 방향(x, 가운데 정렬)
  geometry.rotateY(-Math.PI / 2);
  geometry.translate(BRIDGE.width / 2, 0, 0);
  geometry.clearGroups();
  return geometry;
}

/** 개울을 건너는 아치형 나무다리 (발판 모양·높이는 shared 의 BRIDGE_PLANKS 를 그대로 그린다) */
export function Bridge() {
  const half = BRIDGE.length / 2;
  const postS = [-half + 0.15, 0, half - 0.15];
  const ramps = useMemo(() => [createRampGeometry(-1), createRampGeometry(1)], []);
  useEffect(() => () => ramps.forEach((g) => g.dispose()), [ramps]);

  return (
    <group position={[BRIDGE.x, 0, BRIDGE.z]} rotation-y={BRIDGE.rotY}>
      {/* 받침 보 */}
      {[-1, 1].map((side) => (
        <mesh key={side} position={[side * (BRIDGE.width / 2 - 0.25), 0.1, 0]} castShadow receiveShadow>
          <boxGeometry args={[0.18, 0.2, BRIDGE.length]} />
          <LowPolyMaterial color={palette.woodDark} />
        </mesh>
      ))}
      {/* 발판 */}
      {BRIDGE_PLANKS.map((p, i) => (
        <mesh key={i} position={[0, p.y, p.s]} rotation-x={p.tilt} castShadow receiveShadow>
          <boxGeometry args={[BRIDGE.width, BRIDGE.deck.plankThickness, p.depth]} />
          <LowPolyMaterial color={i % 2 === 0 ? palette.wood : palette.woodLight} />
        </mesh>
      ))}
      {/* 양 끝 경사로 (땅에서 발판까지 자연스럽게 오르내림) */}
      {ramps.map((geometry, i) => (
        <mesh key={i} geometry={geometry} castShadow receiveShadow>
          <LowPolyMaterial color={palette.wood} />
        </mesh>
      ))}
      {/* 난간 기둥과 손잡이 */}
      {[-1, 1].map((side) => (
        <group key={side} position-x={side * (BRIDGE.width / 2 + 0.02)}>
          {postS.map((s, i) => (
            <mesh key={i} position={[0, bridgeArchY(s) + 0.4, s]} castShadow>
              <cylinderGeometry args={[0.07, 0.08, 0.85, 6]} />
              <LowPolyMaterial color={palette.woodDark} />
            </mesh>
          ))}
          {[0, 1].map((seg) => {
            const a = postS[seg];
            const b = postS[seg + 1];
            const ya = bridgeArchY(a) + 0.78;
            const yb = bridgeArchY(b) + 0.78;
            const len = Math.hypot(b - a, yb - ya);
            return (
              <mesh key={seg} position={[0, (ya + yb) / 2, (a + b) / 2]} rotation-x={-Math.atan2(yb - ya, b - a)} castShadow>
                <boxGeometry args={[0.09, 0.09, len]} />
                <LowPolyMaterial color={palette.wood} />
              </mesh>
            );
          })}
        </group>
      ))}
    </group>
  );
}
