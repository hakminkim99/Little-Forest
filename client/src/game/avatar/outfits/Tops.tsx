import type { OutfitDef } from '@little-forest/shared';
import { Cloth } from './Cloth';

/**
 * 업데이트 22-A: 옷 (몸통 덮개 + 무늬). 몸통 묶음 안 (원점 = 몸통 공 가운데, 반지름 0.34, 납작 [1, 1.1, 0.92]).
 * 덮개는 몸통보다 살짝 크고 갑옷(0.37)보다는 작다 → 갑옷을 입으면 갑옷이 위에 보인다.
 * 위·아래는 비워 둔다 (목·다리 쪽이 보이게).
 */
const SHELL_R = 0.355;
const SHELL_SCALE: [number, number, number] = [1, 1.1, 0.95];

function Shell({ color, from = 0.6, length = 1.6 }: { color: string; from?: number; length?: number }) {
  return (
    <mesh scale={SHELL_SCALE} castShadow>
      <sphereGeometry args={[SHELL_R, 26, 16, 0, Math.PI * 2, from, length]} />
      <Cloth color={color} />
    </mesh>
  );
}

/** 몸통을 두르는 줄 (y 높이에서 덮개 둘레에 붙는다) */
function Band({ y, color, tube = 0.02 }: { y: number; color: string; tube?: number }) {
  const r = SHELL_R * Math.sqrt(Math.max(0, 1 - (y / (SHELL_R * SHELL_SCALE[1])) ** 2)) + 0.004;
  return (
    <mesh position-y={y} rotation-x={Math.PI / 2} scale={[1, SHELL_SCALE[2], 1]}>
      <torusGeometry args={[r, tube, 6, 28]} />
      <Cloth color={color} />
    </mesh>
  );
}

export function Top({ def }: { def: OutfitDef }) {
  const { main, sub, accent } = def.colors;
  switch (def.id) {
    case 'stripe_tee':
      return (
        <group>
          <Shell color={main} />
          <Band y={0.08} color={sub} />
          <Band y={-0.06} color={accent} />
        </group>
      );
    case 'overalls':
      return (
        <group>
          <Shell color={main} from={1.35} length={0.95} />
          {/* 앞판 + 멜빵 두 줄 + 단추 */}
          <mesh position={[0, 0.02, 0.315]} rotation-x={-0.12}>
            <boxGeometry args={[0.24, 0.2, 0.03]} />
            <Cloth color={sub} />
          </mesh>
          {[-1, 1].map((side) => (
            <mesh key={side} position={[side * 0.1, 0.18, 0.22]} rotation={[-0.75, 0, side * -0.12]}>
              <boxGeometry args={[0.045, 0.3, 0.02]} />
              <Cloth color={sub} />
            </mesh>
          ))}
        </group>
      );
    case 'raincoat':
      return (
        <group>
          <Shell color={main} from={0.45} length={1.95} />
          {/* 등에 접힌 모자 */}
          <mesh position={[0, 0.27, -0.2]} scale={[1, 0.7, 0.8]}>
            <sphereGeometry args={[0.17, 16, 10]} />
            <Cloth color={sub} />
          </mesh>
          <mesh position={[0, 0.05, 0.335]}>
            <sphereGeometry args={[0.03, 10, 8]} />
            <Cloth color={accent} />
          </mesh>
        </group>
      );
    case 'hanbok_vest':
      return (
        <group>
          <Shell color={main} from={0.55} length={1.2} />
          {/* 동정 깃(V 자) + 고름 */}
          {[-1, 1].map((side) => (
            <mesh key={side} position={[side * 0.07, 0.17, 0.27]} rotation={[-0.5, 0, side * 0.55]}>
              <boxGeometry args={[0.045, 0.2, 0.02]} />
              <Cloth color={accent} />
            </mesh>
          ))}
          <mesh position={[0.06, 0.04, 0.33]} rotation-z={-0.25}>
            <boxGeometry args={[0.04, 0.16, 0.015]} />
            <Cloth color={sub} />
          </mesh>
        </group>
      );
    case 'wool_sweater':
      return (
        <group>
          <Shell color={main} from={0.45} length={1.8} />
          <Band y={0.27} color={sub} tube={0.045} />
          <Band y={-0.02} color={accent} tube={0.025} />
        </group>
      );
    default:
      return null;
  }
}
