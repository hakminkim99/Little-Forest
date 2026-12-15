import { memo, useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { ADVENTURE_GATE, ADVENTURE_GATE_POST_X } from '@little-forest/shared';
import { palette } from '../../theme/palette';
import { LowPolyMaterial } from '../../theme/materials';

/**
 * 마을의 모험의 숲 입구 (업데이트 8-3A): 덩굴 감긴 나무 아치 + 표지판. 업데이트 14부터 북서쪽 솔숲 둘레길 옆.
 * 위치·방향·기둥 자리는 shared(ADVENTURE_GATE)가 정한다 → 기둥 충돌체와 그림이 같은 자리. 정면(+z) = 둘레길 쪽.
 */
const POST_H = ADVENTURE_GATE.height - 0.3;

export const AdventureGate = memo(function AdventureGate() {
  return (
    <group position={[ADVENTURE_GATE.x, 0, ADVENTURE_GATE.z]} rotation-y={ADVENTURE_GATE.rotY}>
      {[-1, 1].map((side) => (
        <group key={side} position={[side * ADVENTURE_GATE_POST_X, 0, 0]}>
          {/* 통나무 기둥 */}
          <mesh position-y={POST_H / 2} castShadow>
            <cylinderGeometry args={[0.2, 0.24, POST_H, 7]} />
            <LowPolyMaterial color={palette.trunk} />
          </mesh>
          {/* 기둥에 감긴 덩굴 잎 */}
          {[0.5, 1.2, 1.9].map((y, i) => (
            <mesh key={y} position={[Math.sin(i * 2 + side) * 0.2, y, Math.cos(i * 2 + side) * 0.2]} castShadow>
              <icosahedronGeometry args={[0.17, 0]} />
              <LowPolyMaterial color={palette.leaf[(i + (side > 0 ? 1 : 0)) % palette.leaf.length]} />
            </mesh>
          ))}
          {/* 발치 덤불 */}
          <mesh position={[side * 0.35, 0.22, 0.15]} castShadow>
            <icosahedronGeometry args={[0.3, 0]} />
            <LowPolyMaterial color={palette.pine[side > 0 ? 0 : 2]} />
          </mesh>
        </group>
      ))}
      {/* 둥근 아치 (반원을 통나무 조각으로) */}
      {Array.from({ length: 7 }, (_, i) => {
        const a = Math.PI * (i / 6);
        const r = ADVENTURE_GATE_POST_X;
        return (
          <mesh key={i} position={[Math.cos(a) * r, POST_H + Math.sin(a) * 0.55, 0]} rotation-z={a - Math.PI / 2} castShadow>
            <boxGeometry args={[0.3, 0.62, 0.3]} />
            <LowPolyMaterial color={i % 2 ? palette.woodDark : palette.trunk} />
          </mesh>
        );
      })}
      {/* 아치 위 잎 뭉치 */}
      {[-0.7, 0, 0.7].map((x, i) => (
        <mesh key={x} position={[x, POST_H + 0.75 - Math.abs(x) * 0.25, 0]} castShadow>
          <icosahedronGeometry args={[0.32, 0]} />
          <LowPolyMaterial color={palette.leaf[i % palette.leaf.length]} />
        </mesh>
      ))}
      <Sign />
    </group>
  );
});

/** 아치에 매달린 표지판 (앞·뒤): 캔버스에 글자를 그려 붙인다 */
function Sign() {
  const texture = useMemo(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 144;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#fff4dc';
      ctx.beginPath();
      ctx.roundRect(6, 6, 308, 132, 22);
      ctx.fill();
      ctx.lineWidth = 8;
      ctx.strokeStyle = '#8a5a36';
      ctx.stroke();
      ctx.fillStyle = '#6b3f22';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = 'bold 50px "Pretendard", "Apple SD Gothic Neo", "Malgun Gothic", sans-serif';
      ctx.fillText('⚔️ 모험의 숲', 160, 54);
      ctx.font = 'bold 30px "Pretendard", "Apple SD Gothic Neo", "Malgun Gothic", sans-serif';
      ctx.fillStyle = '#c0504a';
      ctx.fillText('몬스터가 살아요!', 160, 106);
    }
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  }, []);
  useEffect(() => () => texture.dispose(), [texture]);

  return (
    <group position-y={POST_H - 0.35}>
      {[-0.5, 0.5].map((x) => (
        <mesh key={x} position={[x, 0.42, 0]}>
          <boxGeometry args={[0.03, 0.34, 0.03]} />
          <LowPolyMaterial color={palette.woodDark} />
        </mesh>
      ))}
      <mesh castShadow>
        <boxGeometry args={[1.42, 0.66, 0.06]} />
        <LowPolyMaterial color={palette.woodLight} />
      </mesh>
      {[1, -1].map((side) => (
        <mesh key={side} position-z={side * 0.032} rotation-y={side > 0 ? 0 : Math.PI}>
          <planeGeometry args={[1.3, 0.585]} />
          <meshStandardMaterial map={texture} roughness={0.85} />
        </mesh>
      ))}
    </group>
  );
}
