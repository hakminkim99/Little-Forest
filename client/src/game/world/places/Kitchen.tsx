import { memo, useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { KITCHEN, KITCHEN_PARTS } from '@little-forest/shared';
import { palette } from '../../theme/palette';
import { LowPolyMaterial } from '../../theme/materials';
import { useNetworkStore } from '../../../net/networkStore';

/**
 * 업데이트 10: 모닥불 부엌 (상점과 집 사이 동쪽 풀밭). 왼쪽부터 손질대 · 모닥불 위 솥 · 장작더미 · 간판.
 * 자리·크기는 shared(KITCHEN, KITCHEN_PARTS)가 정한다 → 충돌체와 그림이 같은 자리. 정면(+z) = 광장 쪽.
 * 불꽃은 일렁이고 솥에서는 김이 모락모락 (누가 요리 중이면 더 많이). 매 프레임 값은 ref 로 직접 바꾼다.
 */
const STEAM = 5;

export const Kitchen = memo(function Kitchen() {
  const { table, pot, woodpile } = KITCHEN_PARTS;
  return (
    <group position={[KITCHEN.x, 0, KITCHEN.z]} rotation-y={KITCHEN.rotY}>
      {/* 바닥 흙 */}
      <mesh position={[0, 0.015, -0.1]} receiveShadow>
        <cylinderGeometry args={[2.2, 2.3, 0.03, 10]} />
        <LowPolyMaterial color={palette.stoneAlt} />
      </mesh>
      <Campfire x={pot.x} z={pot.z} r={pot.r} />
      {/* 손질대 + 도마·채소 */}
      <group position={[table.x, 0, table.z]}>
        <mesh position-y={0.6} castShadow receiveShadow>
          <boxGeometry args={[table.hw * 2, 0.08, table.hd * 2]} />
          <LowPolyMaterial color={palette.woodLight} />
        </mesh>
        {[-1, 1].flatMap((sx) =>
          [-1, 1].map((sz) => (
            <mesh key={`${sx}${sz}`} position={[sx * (table.hw - 0.07), 0.3, sz * (table.hd - 0.07)]} castShadow>
              <boxGeometry args={[0.07, 0.6, 0.07]} />
              <LowPolyMaterial color={palette.woodDark} />
            </mesh>
          )),
        )}
        <mesh position={[-0.12, 0.67, 0.02]} castShadow>
          <boxGeometry args={[0.42, 0.04, 0.3]} />
          <LowPolyMaterial color="#f0d2a6" />
        </mesh>
        <mesh position={[0.3, 0.72, -0.05]} castShadow>
          <sphereGeometry args={[0.09, 7, 6]} />
          <LowPolyMaterial color="#f2685a" />
        </mesh>
        <mesh position={[0.3, 0.7, 0.13]} castShadow>
          <sphereGeometry args={[0.07, 7, 6]} />
          <LowPolyMaterial color="#f6c445" />
        </mesh>
        <mesh position={[-0.18, 0.74, 0.02]} rotation-z={Math.PI / 2} castShadow>
          <cylinderGeometry args={[0.05, 0.06, 0.18, 7]} />
          <LowPolyMaterial color="#f3e6cf" />
        </mesh>
      </group>
      {/* 장작더미 */}
      <group position={[woodpile.x, 0, woodpile.z]}>
        {[0, 1, 2].map((row) =>
          [0, 1, 2 - row].slice(0, 3 - row).map((_, i) => (
            <mesh key={`${row}-${i}`} position={[(i - (2 - row) / 2) * 0.22, 0.1 + row * 0.18, 0]} rotation-x={Math.PI / 2} castShadow>
              <cylinderGeometry args={[0.09, 0.09, woodpile.hd * 2, 7]} />
              <LowPolyMaterial color={row % 2 ? palette.woodLight : palette.trunk} />
            </mesh>
          )),
        )}
      </group>
      <Sign />
    </group>
  );
});

function Campfire({ x, z, r }: { x: number; z: number; r: number }) {
  const flame = useRef<THREE.Group>(null);
  const light = useRef<THREE.PointLight>(null);
  const steam = useRef<(THREE.Mesh | null)[]>([]);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    if (flame.current) {
      const k = 1 + Math.sin(t * 9) * 0.08 + Math.sin(t * 13.7) * 0.05;
      flame.current.scale.set(1, k, 1);
    }
    if (light.current) light.current.intensity = 2.2 + Math.sin(t * 7.3) * 0.4 + Math.sin(t * 11.1) * 0.25;
    // 누가 근처에서 요리 중이면 김이 더 많이 (방 상태의 동작)
    const cooking = useNetworkStore.getState().players.some((p) => p.action === 'cook' && !p.space);
    for (let i = 0; i < STEAM; i++) {
      const m = steam.current[i];
      if (!m) continue;
      const speed = cooking ? 0.55 : 0.3;
      const life = ((t * speed + i / STEAM) % 1 + 1) % 1;
      m.visible = cooking || i % 2 === 0;
      m.position.set(Math.sin(t * 1.3 + i * 2.1) * 0.12, 1.15 + life * 1.1, Math.cos(t * 1.1 + i) * 0.1);
      m.scale.setScalar(0.6 + life * 1.2);
      (m.material as THREE.MeshBasicMaterial).opacity = (1 - life) * (cooking ? 0.55 : 0.35);
    }
  });
  return (
    <group position={[x, 0, z]}>
      {/* 둘레 돌 */}
      {Array.from({ length: 8 }, (_, i) => {
        const a = (i / 8) * Math.PI * 2;
        return (
          <mesh key={i} position={[Math.cos(a) * r * 0.85, 0.07, Math.sin(a) * r * 0.85]} castShadow>
            <dodecahedronGeometry args={[0.11, 0]} />
            <LowPolyMaterial color="#b9ab98" />
          </mesh>
        );
      })}
      {/* 장작 */}
      {[0, 1, 2].map((i) => (
        <mesh key={i} position-y={0.08} rotation={[0, (i / 3) * Math.PI, Math.PI / 2]} castShadow>
          <cylinderGeometry args={[0.05, 0.05, 0.6, 6]} />
          <LowPolyMaterial color={palette.woodDark} />
        </mesh>
      ))}
      {/* 불꽃 */}
      <group ref={flame} position-y={0.12}>
        <mesh position-y={0.16}>
          <coneGeometry args={[0.17, 0.4, 7]} />
          <meshBasicMaterial color="#ff9a3c" toneMapped={false} />
        </mesh>
        <mesh position-y={0.13}>
          <coneGeometry args={[0.09, 0.26, 6]} />
          <meshBasicMaterial color="#ffe08a" toneMapped={false} />
        </mesh>
      </group>
      <pointLight ref={light} position-y={0.5} color="#ffb366" intensity={2.2} distance={5} decay={2} />
      {/* 솥 받침 (세 다리) */}
      {[0, 1, 2].map((i) => {
        const a = (i / 3) * Math.PI * 2;
        return (
          <mesh key={i} position={[Math.cos(a) * 0.36, 0.42, Math.sin(a) * 0.36]} rotation={[Math.sin(a) * 0.25, 0, -Math.cos(a) * 0.25]} castShadow>
            <cylinderGeometry args={[0.025, 0.025, 0.86, 5]} />
            <LowPolyMaterial color="#4b4b52" />
          </mesh>
        );
      })}
      {/* 솥 */}
      <mesh position-y={0.72} castShadow>
        <sphereGeometry args={[0.34, 10, 8, 0, Math.PI * 2, Math.PI * 0.35, Math.PI * 0.65]} />
        <meshStandardMaterial color="#3f3f46" roughness={0.6} metalness={0.3} flatShading side={THREE.DoubleSide} />
      </mesh>
      <mesh position-y={0.89}>
        <cylinderGeometry args={[0.29, 0.29, 0.02, 12]} />
        <LowPolyMaterial color="#e8b86a" />
      </mesh>
      <mesh position-y={0.92}>
        <torusGeometry args={[0.3, 0.03, 5, 12]} />
        <meshStandardMaterial color="#2f2f35" roughness={0.6} metalness={0.3} flatShading />
      </mesh>
      {/* 국자 */}
      <mesh position={[0.12, 1.02, 0.05]} rotation-z={-0.5} castShadow>
        <cylinderGeometry args={[0.018, 0.018, 0.5, 5]} />
        <LowPolyMaterial color={palette.woodLight} />
      </mesh>
      {/* 김 */}
      {Array.from({ length: STEAM }, (_, i) => (
        <mesh
          key={i}
          ref={(el) => {
            steam.current[i] = el;
          }}
        >
          <sphereGeometry args={[0.08, 6, 5]} />
          <meshBasicMaterial color="#ffffff" transparent opacity={0.3} depthWrite={false} />
        </mesh>
      ))}
    </group>
  );
}

/** 오른쪽(장작더미 옆) 간판 "🍳 모닥불 부엌" */
function Sign() {
  const texture = useMemo(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 112;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#fff4dc';
      ctx.beginPath();
      ctx.roundRect(6, 6, 308, 100, 20);
      ctx.fill();
      ctx.lineWidth = 7;
      ctx.strokeStyle = '#8a5a36';
      ctx.stroke();
      ctx.fillStyle = '#6b3f22';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = 'bold 42px "Pretendard", "Apple SD Gothic Neo", "Malgun Gothic", "Segoe UI Emoji", sans-serif';
      ctx.fillText(KITCHEN.label, 160, 58);
    }
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  }, []);
  useEffect(() => () => texture.dispose(), [texture]);
  return (
    <group position={[2.1, 0, 0.35]} rotation-y={-0.35}>
      <mesh position-y={0.7} castShadow>
        <cylinderGeometry args={[0.05, 0.06, 1.4, 6]} />
        <LowPolyMaterial color={palette.woodDark} />
      </mesh>
      <mesh position-y={1.45} castShadow>
        <boxGeometry args={[1.18, 0.44, 0.05]} />
        <LowPolyMaterial color={palette.woodLight} />
      </mesh>
      {[1, -1].map((side) => (
        <mesh key={side} position={[0, 1.45, side * 0.027]} rotation-y={side > 0 ? 0 : Math.PI}>
          <planeGeometry args={[1.12, 0.39]} />
          <meshStandardMaterial map={texture} roughness={0.85} />
        </mesh>
      ))}
    </group>
  );
}
