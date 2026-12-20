import type { OutfitDef } from '@little-forest/shared';
import { Cloth } from './Cloth';
import { earringPositions, glassesTransform } from './outfitPlacement';

/**
 * 업데이트 22-A: 소품 (도형 1~4개).
 * - 머리 묶음에 붙는 것: 리본·안경·귀걸이 (HeadAccessory)
 * - 몸통 묶음에 붙는 것: 목도리·나비넥타이 (BodyAccessory, 원점 = 몸통 공 가운데)
 */
export function HeadAccessory({ def, species }: { def: OutfitDef; species: string }) {
  const { main, sub, accent } = def.colors;
  switch (def.id) {
    case 'ribbon':
      // 머리 오른쪽 위에 큰 리본
      return (
        <group position={[0.24, 0.33, 0.06]} rotation-z={-0.35}>
          {[-1, 1].map((side) => (
            <mesh key={side} position-x={side * 0.08} rotation-z={side * (Math.PI / 2)} scale={[1, 1, 0.55]}>
              <coneGeometry args={[0.075, 0.15, 12]} />
              <Cloth color={main} />
            </mesh>
          ))}
          <mesh scale={[1, 1, 0.7]}>
            <sphereGeometry args={[0.04, 10, 8]} />
            <Cloth color={sub} />
          </mesh>
        </group>
      );
    case 'round_glasses': {
      const t = glassesTransform(species);
      return (
        <group position={t.position}>
          {[-1, 1].map((side) => (
            <mesh key={side} position-x={side * 0.16}>
              <torusGeometry args={[0.085, 0.014, 6, 22]} />
              <Cloth color={main} roughness={0.4} />
            </mesh>
          ))}
          <mesh rotation-z={Math.PI / 2} position-y={0.01}>
            <cylinderGeometry args={[0.01, 0.01, 0.15, 6]} />
            <Cloth color={accent} roughness={0.4} />
          </mesh>
        </group>
      );
    }
    case 'flower_earrings':
      return (
        <group>
          {earringPositions(species).map((p, i) => (
            <group key={i} position={p}>
              <mesh scale={[1, 1, 0.5]}>
                <sphereGeometry args={[0.05, 12, 8]} />
                <Cloth color={i === 0 ? main : sub} />
              </mesh>
              <mesh position-z={0.025}>
                <sphereGeometry args={[0.018, 8, 6]} />
                <Cloth color={accent} />
              </mesh>
            </group>
          ))}
        </group>
      );
    default:
      return null;
  }
}

export function BodyAccessory({ def }: { def: OutfitDef }) {
  const { main, sub, accent } = def.colors;
  switch (def.id) {
    case 'red_scarf':
      return (
        <group position-y={0.22}>
          <mesh rotation-x={Math.PI / 2} scale={[1, 0.92, 1]}>
            <torusGeometry args={[0.25, 0.065, 10, 26]} />
            <Cloth color={main} roughness={0.9} />
          </mesh>
          {/* 앞으로 늘어진 끝자락 + 줄무늬 */}
          <mesh position={[0.12, -0.11, 0.25]} rotation={[0.25, 0, 0.12]}>
            <boxGeometry args={[0.1, 0.2, 0.04]} />
            <Cloth color={sub} roughness={0.9} />
          </mesh>
          <mesh position={[0.135, -0.19, 0.27]} rotation={[0.25, 0, 0.12]}>
            <boxGeometry args={[0.102, 0.025, 0.042]} />
            <Cloth color={accent} roughness={0.9} />
          </mesh>
        </group>
      );
    case 'bow_tie':
      return (
        <group position={[0, 0.17, 0.29]}>
          {[-1, 1].map((side) => (
            <mesh key={side} position-x={side * 0.06} rotation-z={side * (Math.PI / 2)} scale={[1, 1, 0.5]}>
              <coneGeometry args={[0.05, 0.1, 10]} />
              <Cloth color={main} />
            </mesh>
          ))}
          <mesh scale={[1, 1, 0.7]}>
            <sphereGeometry args={[0.028, 10, 8]} />
            <Cloth color={accent} />
          </mesh>
        </group>
      );
    default:
      return null;
  }
}
