import { memo } from 'react';
import { HIDE_PAVILION, HIDE_PAVILION_POSTS } from '@little-forest/shared';
import { palette } from '../../theme/palette';
import { LowPolyMaterial } from '../../theme/materials';

/**
 * 마을의 숨바꼭질 정자 (업데이트 20-C): 네 기둥 + 둥근 지붕 + 작은 나뭇잎 장식.
 * 위치·방향·기둥 자리는 shared(HIDE_PAVILION)가 정한다 → 기둥 충돌체와 그림이 같은 자리.
 * 두리가 이 앞에 서서 "같이 놀자" 한다.
 */
const POST_H = 2.2;

export const HidePavilion = memo(function HidePavilion() {
  const { x, z, rotY, width: w, depth: d } = HIDE_PAVILION;
  return (
    <group position={[x, 0, z]} rotation-y={rotY}>
      {/* 바닥 널판 */}
      <mesh position-y={0.07} receiveShadow>
        <boxGeometry args={[w + 0.6, 0.14, d + 0.6]} />
        <LowPolyMaterial color={palette.wood} />
      </mesh>
      {HIDE_PAVILION_POSTS.map((p, i) => (
        <mesh key={i} position={[p.x, POST_H / 2, p.z]} castShadow>
          <cylinderGeometry args={[0.16, 0.2, POST_H, 7]} />
          <LowPolyMaterial color={palette.trunk} />
        </mesh>
      ))}
      {/* 지붕: 넓은 원뿔 + 꼭대기 잎 */}
      <mesh position-y={POST_H + 0.55} castShadow>
        <coneGeometry args={[Math.hypot(w, d) / 2 + 0.6, 1.1, 8]} />
        <LowPolyMaterial color={palette.hide.roof} />
      </mesh>
      <mesh position-y={POST_H + 1.2} castShadow>
        <icosahedronGeometry args={[0.28, 0]} />
        <LowPolyMaterial color={palette.leaf[1 % palette.leaf.length]} />
      </mesh>
      {/* 안쪽 벤치 두 개 (뒤쪽) */}
      {[-0.9, 0.9].map((bx) => (
        <mesh key={bx} position={[bx, 0.34, -d / 2 + 0.35]} castShadow>
          <boxGeometry args={[1.3, 0.12, 0.45]} />
          <LowPolyMaterial color={palette.woodDark} />
        </mesh>
      ))}
      {/* 앞 표지: 가림막 대신 숨은 토끼 귀 두 개 (숨바꼭질 느낌) */}
      <group position={[0, 0.14, d / 2 + 0.55]}>
        <mesh position={[-0.5, 0.2, 0]} castShadow>
          <icosahedronGeometry args={[0.28, 0]} />
          <LowPolyMaterial color={palette.bush[0]} />
        </mesh>
        <mesh position={[0.5, 0.2, 0]} castShadow>
          <icosahedronGeometry args={[0.28, 0]} />
          <LowPolyMaterial color={palette.bush[1 % palette.bush.length]} />
        </mesh>
      </group>
    </group>
  );
});
