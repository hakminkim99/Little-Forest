import { memo, useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { HOME_GATE, HOME_GATE_POST_X } from '@little-forest/shared';
import { palette } from '../../theme/palette';
import { LowPolyMaterial } from '../../theme/materials';

/**
 * 개인 집 입구 (개인 집 시스템 3단계): 플레이어 집 동네의 작은 나무 문.
 * 모두에게 같은 문으로 보이지만, 지나가면 각자 "자기 집"으로 들어간다 (서버가 인증된 사용자로 정한다).
 * - 위치·방향·기둥 자리는 shared(HOME_GATE)가 정한다 → 기둥 충돌체와 그림이 같은 자리
 * - 문 위 간판에 "내 집", 지붕 위에 작은 집 모양 → 멀리서도 무엇인지 보인다
 * 정면(+z) = 길 쪽.
 */
const POST_H = 2.15;
const BEAM_Y = POST_H + 0.06;

export const HomeGate = memo(function HomeGate() {
  return (
    <group position={[HOME_GATE.x, 0, HOME_GATE.z]} rotation-y={HOME_GATE.rotY}>
      {/* 두 기둥 */}
      {[-1, 1].map((side) => (
        <group key={side} position={[side * HOME_GATE_POST_X, 0, 0]}>
          <mesh position-y={POST_H / 2} castShadow>
            <boxGeometry args={[0.24, POST_H, 0.24]} />
            <LowPolyMaterial color={palette.woodDark} />
          </mesh>
          <mesh position-y={0.08} castShadow receiveShadow>
            <boxGeometry args={[0.36, 0.16, 0.36]} />
            <LowPolyMaterial color={palette.wood} />
          </mesh>
          {/* 기둥 옆 꽃 화분 */}
          <group position={[side * 0.42, 0, 0.28]}>
            <mesh position-y={0.17} castShadow>
              <cylinderGeometry args={[0.17, 0.13, 0.34, 7]} />
              <LowPolyMaterial color="#e9b48a" />
            </mesh>
            <mesh position-y={0.44} castShadow>
              <icosahedronGeometry args={[0.2, 0]} />
              <LowPolyMaterial color={palette.flower[side > 0 ? 2 : 0]} />
            </mesh>
          </group>
        </group>
      ))}
      {/* 가로 들보 + 작은 박공 지붕 */}
      <mesh position-y={BEAM_Y} castShadow>
        <boxGeometry args={[HOME_GATE_POST_X * 2 + 0.6, 0.18, 0.34]} />
        <LowPolyMaterial color={palette.wood} />
      </mesh>
      {/* 들보를 따라 길쭉한 작은 지붕 (사각뿔을 앞뒤로 납작하게: 폭 ≈ 들보, 깊이 ≈ 0.6) */}
      <group position-y={BEAM_Y + 0.27} scale={[1, 1, 0.2]}>
        <mesh rotation-y={Math.PI / 4} castShadow>
          <coneGeometry args={[((HOME_GATE_POST_X + 0.4) * 2) / Math.SQRT2, 0.38, 4]} />
          <LowPolyMaterial color="#a8cf8e" />
        </mesh>
      </group>
      {/* 지붕 위 작은 집 모양 */}
      <group position-y={BEAM_Y + 0.42}>
        <mesh position-y={0.14} castShadow>
          <boxGeometry args={[0.3, 0.26, 0.26]} />
          <LowPolyMaterial color="#fff6e6" />
        </mesh>
        <mesh position-y={0.36} rotation-y={Math.PI / 4} castShadow>
          <coneGeometry args={[0.27, 0.2, 4]} />
          <LowPolyMaterial color="#ff9fa0" />
        </mesh>
      </group>
      {/* "내 집" 간판 (앞·뒤) */}
      <Sign />
      {/* 문 앞 디딤돌 */}
      {[0.55, 1.05].map((z, i) => (
        <mesh key={z} position={[i ? -0.12 : 0.1, 0.02, z]} receiveShadow>
          <cylinderGeometry args={[0.26, 0.28, 0.05, 7]} />
          <LowPolyMaterial color={palette.stoneAlt} />
        </mesh>
      ))}
    </group>
  );
});

/** 들보에 매달린 간판: 캔버스에 글자를 그려 붙인다 (글꼴 라이브러리 없이) */
function Sign() {
  const texture = useMemo(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 112;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#fff4dc';
      ctx.beginPath();
      ctx.roundRect(6, 6, 244, 100, 22);
      ctx.fill();
      ctx.lineWidth = 8;
      ctx.strokeStyle = '#b07a4f';
      ctx.stroke();
      ctx.fillStyle = '#7a4e2e';
      ctx.font = 'bold 58px "Pretendard", "Apple SD Gothic Neo", "Malgun Gothic", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('내 집', 128, 60);
    }
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  }, []);
  useEffect(() => () => texture.dispose(), [texture]);

  const y = BEAM_Y - 0.42;
  return (
    <group position-y={y}>
      {/* 매다는 줄 */}
      {[-0.42, 0.42].map((x) => (
        <mesh key={x} position={[x, 0.3, 0]}>
          <boxGeometry args={[0.03, 0.26, 0.03]} />
          <LowPolyMaterial color={palette.woodDark} />
        </mesh>
      ))}
      <mesh castShadow>
        <boxGeometry args={[1.12, 0.5, 0.06]} />
        <LowPolyMaterial color={palette.woodLight} />
      </mesh>
      {[1, -1].map((side) => (
        <mesh key={side} position-z={side * 0.032} rotation-y={side > 0 ? 0 : Math.PI}>
          <planeGeometry args={[1.0, 0.44]} />
          <meshStandardMaterial map={texture} roughness={0.85} />
        </mesh>
      ))}
    </group>
  );
}
