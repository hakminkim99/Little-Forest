import { BRIDGE } from '@little-forest/shared';
import { palette } from '../../theme/palette';
import { LowPolyMaterial } from '../../theme/materials';

const PLANKS = 11;
const ARCH = 0.4;

/** 다리 길이 방향 위치 s(-L/2..L/2)에서의 높이: 가운데가 살짝 솟은 아치 */
function archY(s: number): number {
  const t = s / (BRIDGE.length / 2);
  return 0.12 + ARCH * (1 - t * t);
}

/** 개울을 건너는 아치형 나무다리 */
export function Bridge() {
  const half = BRIDGE.length / 2;
  const plankDepth = BRIDGE.length / PLANKS;
  const planks = Array.from({ length: PLANKS }, (_, i) => {
    const s = -half + plankDepth * (i + 0.5);
    const slope = (-2 * ARCH * s) / (half * half);
    return { s, y: archY(s), tilt: -Math.atan(slope) };
  });
  const postS = [-half + 0.15, 0, half - 0.15];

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
      {planks.map((p, i) => (
        <mesh key={i} position={[0, p.y, p.s]} rotation-x={p.tilt} castShadow receiveShadow>
          <boxGeometry args={[BRIDGE.width, 0.1, plankDepth * 0.92]} />
          <LowPolyMaterial color={i % 2 === 0 ? palette.wood : palette.woodLight} />
        </mesh>
      ))}
      {/* 난간 기둥과 손잡이 */}
      {[-1, 1].map((side) => (
        <group key={side} position-x={side * (BRIDGE.width / 2 + 0.02)}>
          {postS.map((s, i) => (
            <mesh key={i} position={[0, archY(s) + 0.4, s]} castShadow>
              <cylinderGeometry args={[0.07, 0.08, 0.85, 6]} />
              <LowPolyMaterial color={palette.woodDark} />
            </mesh>
          ))}
          {[0, 1].map((seg) => {
            const a = postS[seg];
            const b = postS[seg + 1];
            const ya = archY(a) + 0.78;
            const yb = archY(b) + 0.78;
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
