import type { OutfitDef } from '@little-forest/shared';
import { Cloth } from './Cloth';
import { backTransform } from './outfitPlacement';
import { Wings } from './Wings';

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

export function Top({ def, species = 'rabbit' }: { def: OutfitDef; species?: string }) {
  const { main, sub, accent } = def.colors;
  const back = backTransform(species);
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
    // 업데이트 23-A
    case 'angel_dress':
      return (
        <group>
          {/* 흰 원피스: 아래로 넓게 퍼지는 치마 + 금빛 허리끈 */}
          <Shell color={main} from={0.55} length={2.0} />
          <mesh position-y={-0.27} castShadow>
            <cylinderGeometry args={[0.3, 0.38, 0.14, 26, 1, true]} />
            <meshStandardMaterial color={sub} roughness={0.8} side={2} />
          </mesh>
          <Band y={0.02} color={accent} tube={0.018} />
          <group position={back.position} scale={back.scale}>
            <Wings kind="angel" main={main} sub={sub} scale={0.85} />
          </group>
        </group>
      );
    case 'devil_wings':
      return (
        <group>
          {/* 검붉은 조끼 + 박쥐 날개 */}
          <Shell color={sub} from={0.6} length={1.5} />
          {[-1, 1].map((side) => (
            <mesh key={side} position={[side * 0.06, 0.13, 0.3]} rotation={[-0.4, 0, side * 0.5]}>
              <boxGeometry args={[0.04, 0.18, 0.02]} />
              <Cloth color={accent} />
            </mesh>
          ))}
          <group position={back.position} scale={back.scale}>
            <Wings kind="devil" main={main} sub={sub} />
          </group>
        </group>
      );
    case 'santa_suit':
      return (
        <group>
          {/* 빨간 옷 + 흰 털 목·밑단 + 검은 벨트와 금빛 버클 + 흰 단추 */}
          <Shell color={main} from={0.45} length={2.0} />
          <Band y={0.28} color={sub} tube={0.05} />
          <Band y={-0.26} color={sub} tube={0.05} />
          <Band y={-0.08} color="#2b2224" tube={0.03} />
          <mesh position={[0, -0.08, 0.34]}>
            <boxGeometry args={[0.1, 0.07, 0.025]} />
            <Cloth color={accent} roughness={0.35} />
          </mesh>
          {[0.15, 0.04].map((y) => (
            <mesh key={y} position={[0, y, 0.37]}>
              <sphereGeometry args={[0.025, 10, 8]} />
              <Cloth color={sub} />
            </mesh>
          ))}
        </group>
      );
    default:
      return null;
  }
}
