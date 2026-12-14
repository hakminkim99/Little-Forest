import type { Building } from '@little-forest/shared';
import { palette } from '../../theme/palette';
import { LowPolyMaterial } from '../../theme/materials';
import { Window } from './House';

const BASE_H = 0.3;
const WALL_H = 2.5;
const ROOF_H = 1.6;
const OVERHANG = 0.4;

const STYLE = {
  wall: '#fff3df',
  roof: '#8fcfb4',
  trim: '#ffffff',
  window: '#fff1c4',
  door: '#c98f6a',
  awningA: '#8fd6bd',
  awningB: '#ffffff',
  sign: '#fff8ec',
} as const;

/** 작은 상점 (임시 모델). 줄무늬 차양, 큰 진열창, 지붕 위 간판. 정면 = +z */
export function Shop({ building }: { building: Building }) {
  const { width: w, depth: d } = building;
  const roofHalf = Math.max(w, d) / 2 + OVERHANG;
  const front = d / 2 + 0.03;
  const stripes = 9;
  const stripeW = (w + 0.3) / stripes;

  return (
    <group position={[building.x, 0, building.z]} rotation-y={building.rotY}>
      <mesh position-y={BASE_H / 2} castShadow receiveShadow>
        <boxGeometry args={[w + 0.4, BASE_H, d + 0.4]} />
        <LowPolyMaterial color={palette.stoneDark} />
      </mesh>
      <mesh position-y={BASE_H + WALL_H / 2} castShadow receiveShadow>
        <boxGeometry args={[w, WALL_H, d]} />
        <LowPolyMaterial color={STYLE.wall} />
      </mesh>
      {/* 아래쪽 나무 판벽 */}
      <mesh position={[0, BASE_H + 0.35, 0]} castShadow>
        <boxGeometry args={[w + 0.06, 0.7, d + 0.06]} />
        <LowPolyMaterial color={palette.woodLight} />
      </mesh>
      <group position-y={BASE_H + WALL_H + ROOF_H / 2 - 0.05} scale={[(w / 2 + OVERHANG) / roofHalf, 1, (d / 2 + OVERHANG) / roofHalf]}>
        <mesh rotation-y={Math.PI / 4} castShadow receiveShadow>
          <coneGeometry args={[roofHalf * Math.SQRT2, ROOF_H, 4]} />
          <LowPolyMaterial color={STYLE.roof} />
        </mesh>
      </group>

      {/* 문 */}
      <mesh position={[0, BASE_H + 0.75, front]} castShadow>
        <boxGeometry args={[1.0, 1.5, 0.1]} />
        <LowPolyMaterial color={STYLE.door} />
      </mesh>
      <mesh position={[0, BASE_H + 1.15, front + 0.06]}>
        <boxGeometry args={[0.6, 0.5, 0.04]} />
        <LowPolyMaterial color={STYLE.window} emissive={STYLE.window} emissiveIntensity={0.35} />
      </mesh>
      {/* 진열창 */}
      {[-1, 1].map((side) => (
        <group key={side} position={[side * (w / 2 - 1.25), BASE_H + 1.3, front]}>
          <Window style={STYLE} width={1.6} height={1.1} nightGlow />
        </group>
      ))}

      {/* 줄무늬 차양 */}
      <group position={[0, BASE_H + 2.15, d / 2 + 0.5]} rotation-x={0.38}>
        {Array.from({ length: stripes }, (_, i) => (
          <mesh key={i} position={[-((w + 0.3) / 2) + stripeW * (i + 0.5), 0, 0]} castShadow>
            <boxGeometry args={[stripeW, 0.07, 1.1]} />
            <LowPolyMaterial color={i % 2 === 0 ? STYLE.awningA : STYLE.awningB} />
          </mesh>
        ))}
      </group>

      {/* 지붕 위 간판: 나뭇잎 + 도토리 문양 */}
      <group position={[0, BASE_H + WALL_H + 0.45, d / 2 - 0.1]}>
        <mesh castShadow>
          <boxGeometry args={[2.4, 0.8, 0.14]} />
          <LowPolyMaterial color={STYLE.sign} />
        </mesh>
        <mesh position-z={-0.08}>
          <boxGeometry args={[2.55, 0.95, 0.06]} />
          <LowPolyMaterial color={palette.woodDark} />
        </mesh>
        <mesh position={[-0.45, 0, 0.1]} rotation={[Math.PI / 2, 0, 0.6]} scale={[1, 1, 0.35]}>
          <coneGeometry args={[0.22, 0.5, 6]} />
          <LowPolyMaterial color={palette.leaf[0]} />
        </mesh>
        <mesh position={[0.4, -0.05, 0.1]}>
          <sphereGeometry args={[0.2, 8, 6]} />
          <LowPolyMaterial color={palette.wood} />
        </mesh>
        <mesh position={[0.4, 0.12, 0.1]} scale={[1, 0.55, 1]}>
          <sphereGeometry args={[0.22, 8, 6]} />
          <LowPolyMaterial color={palette.woodDark} />
        </mesh>
      </group>

      {/* 문 양옆 화분 */}
      {[-1, 1].map((side) => (
        <group key={side} position={[side * 0.95, BASE_H, d / 2 + 0.35]}>
          <mesh position-y={0.18} castShadow>
            <cylinderGeometry args={[0.2, 0.15, 0.36, 8]} />
            <LowPolyMaterial color={palette.cliff} />
          </mesh>
          <mesh position-y={0.55} castShadow>
            <icosahedronGeometry args={[0.3, 0]} />
            <LowPolyMaterial color={palette.bush[side === 1 ? 0 : 2]} />
          </mesh>
        </group>
      ))}
    </group>
  );
}
