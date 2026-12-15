import { STEPPING_STONES } from '@little-forest/shared';
import { palette } from '../../theme/palette';
import { LowPolyMaterial } from '../../theme/materials';

/**
 * 업데이트 12: 섬 둘레길이 개울을 건너는 징검다리.
 * 걷는 길은 shared(STEPPING_STONES + colliders.ts 의 강 충돌 빈 구간)가 정하고, 여기서는 납작한 돌만 그린다.
 * 돌 윗면은 물 높이(0.035)보다 살짝 위라 발 높이(0)와 거의 같다.
 */
export function SteppingStones() {
  const s = STEPPING_STONES;
  const pitch = s.length / s.stones;
  return (
    <group position={[s.x, 0, s.z]} rotation-y={s.rotY}>
      {Array.from({ length: s.stones }, (_, i) => {
        const lz = -s.length / 2 + pitch * (i + 0.5);
        // 돌마다 조금씩 옆으로 비켜 놓고 크기·방향을 달리해서 손으로 놓은 것처럼
        const lx = (i % 2 === 0 ? 1 : -1) * 0.12;
        const r = 0.5 + ((i * 37) % 5) * 0.03;
        return (
          <mesh key={i} position={[lx, 0.02, lz]} rotation-y={i * 1.3} scale={[1.15, 1, 0.9]} castShadow receiveShadow>
            <cylinderGeometry args={[r * 0.9, r, 0.12, 7]} />
            <LowPolyMaterial color={i % 2 === 0 ? palette.stoneAlt : palette.stoneDark} roughness={1} />
          </mesh>
        );
      })}
    </group>
  );
}
