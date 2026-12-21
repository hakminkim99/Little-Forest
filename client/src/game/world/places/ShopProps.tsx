import { memo, useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { SHOP_COUNTER, SHOP_INTERIOR, SHOP_SIGN, SHOP_ORIGIN } from '@little-forest/shared';
import { palette } from '../../theme/palette';
import { LowPolyMaterial } from '../../theme/materials';
import { StaticMerge } from '../StaticMerge';

/**
 * 업데이트 25-C: 포근이네 상점 안 소품 — 계산대(+금전함·초록 천), 과일·씨앗 상자, 가구 미니어처, 옷걸이 셔츠, 따뜻한 조명.
 * 벽·바닥·선반·옷장 같은 가구는 HouseInterior 가 그린다 (shared 의 SHOP_FURNITURE). 계산대 자리·크기는 SHOP_COUNTER (서버 충돌체와 같은 값).
 * 상자·미니어처는 계산대·선반 위에 올려 둬서 부딪히는 몸이 따로 없다.
 */
const C = palette.shopInside;

export const ShopInteriorProps = memo(function ShopInteriorProps() {
  const { x, z, hw, hd, height } = SHOP_COUNTER;
  return (
    <group position={[SHOP_ORIGIN.x, 0, SHOP_ORIGIN.z]}>
      <StaticMerge>
        {/* 계산대 */}
        <mesh position={[x, height / 2, z]} castShadow receiveShadow>
          <boxGeometry args={[hw * 2, height, hd * 2]} />
          <LowPolyMaterial color={C.counter} />
        </mesh>
        <mesh position={[x, height + 0.03, z]} receiveShadow>
          <boxGeometry args={[hw * 2 + 0.12, 0.06, hd * 2 + 0.12]} />
          <LowPolyMaterial color={C.counterTop} />
        </mesh>
        {/* 앞면 초록 천 */}
        <mesh position={[x, height * 0.62, z + hd + 0.005]}>
          <planeGeometry args={[hw * 2 - 0.2, height * 0.5]} />
          <LowPolyMaterial color={C.cloth} />
        </mesh>
        {/* 금전함 */}
        <mesh position={[x + 0.9, height + 0.18, z]} castShadow>
          <boxGeometry args={[0.42, 0.26, 0.32]} />
          <LowPolyMaterial color={C.register} />
        </mesh>
        <mesh position={[x + 0.9, height + 0.33, z + 0.05]} rotation-x={-0.5}>
          <boxGeometry args={[0.32, 0.03, 0.14]} />
          <LowPolyMaterial color={C.registerKey} />
        </mesh>
        {/* 계산대 위 과일·씨앗 상자 */}
        <Crate x={x - 0.95} z={z} fruit={C.apple} />
        <Crate x={x - 0.35} z={z} fruit={C.lemon} />
        <Crate x={x + 0.25} z={z} fruit={C.seed} />
        {/* 왼쪽 벽 선반 위 상자 (선반 = SHOP_FURNITURE kitchenShelf, 로컬 x -4.75 · z -2.9) */}
        {[-3.4, -2.9, -2.4].map((sz, i) => (
          <Crate key={sz} x={-4.7} z={sz} y={1.62} fruit={[C.apple, C.lemon, C.seed][i]} />
        ))}
        {/* 오른쪽 책장 위 가구 미니어처 (작은 의자·탁자·침대) */}
        <mesh position={[4.78, 1.68, -3.35]} castShadow>
          <boxGeometry args={[0.22, 0.16, 0.22]} />
          <LowPolyMaterial color={C.mini} />
        </mesh>
        <mesh position={[4.78, 1.66, -2.45]} castShadow>
          <cylinderGeometry args={[0.13, 0.13, 0.12, 10]} />
          <LowPolyMaterial color={C.mini} />
        </mesh>
        <mesh position={[4.78, 1.64, -2.8]} castShadow>
          <boxGeometry args={[0.16, 0.08, 0.3]} />
          <LowPolyMaterial color={C.shirtA} />
        </mesh>
      </StaticMerge>
      {/* 옷장 옆 옷걸이 셔츠 (옷 탭) — 옷장 = SHOP_FURNITURE wardrobe, 로컬 x 4.7 · z 0.95 */}
      <group position={[4.2, 0, 2.0]}>
        <mesh position-y={0.8}>
          <cylinderGeometry args={[0.03, 0.03, 1.6, 6]} />
          <LowPolyMaterial color={C.hanger} />
        </mesh>
        <mesh position-y={1.6} rotation-x={Math.PI / 2}>
          <cylinderGeometry args={[0.025, 0.025, 0.9, 6]} />
          <LowPolyMaterial color={C.hanger} />
        </mesh>
        {[C.shirtA, C.shirtB, C.shirtC].map((color, i) => (
          <mesh key={color} position={[0, 1.33, -0.3 + i * 0.3]} castShadow>
            <boxGeometry args={[0.08, 0.42, 0.26]} />
            <LowPolyMaterial color={color} />
          </mesh>
        ))}
      </group>
      {/* 계산대 위 따뜻한 조명 */}
      <pointLight position={[x, 2.4, z + 0.4]} intensity={2.2} distance={7} decay={1.6} color={C.lamp} />
      <mesh position={[x, 2.55, z + 0.4]}>
        <sphereGeometry args={[0.16, 10, 8]} />
        <meshBasicMaterial color={C.lamp} toneMapped={false} />
      </mesh>
    </group>
  );
});

function Crate({ x, z, y = SHOP_COUNTER.height + 0.06, fruit }: { x: number; z: number; y?: number; fruit: string }) {
  return (
    <>
      <mesh position={[x, y + 0.08, z]} castShadow>
        <boxGeometry args={[0.42, 0.16, 0.3]} />
        <LowPolyMaterial color={C.crate} />
      </mesh>
      {[-0.1, 0.1].map((dx) => (
        <mesh key={dx} position={[x + dx, y + 0.2, z]} castShadow>
          <sphereGeometry args={[0.08, 8, 6]} />
          <LowPolyMaterial color={fruit} />
        </mesh>
      ))}
    </>
  );
}

/** 마을: 포근이가 서 있던 자리의 안내판 "포근이는 가게 안에 있어요 🦝" (상점 정면을 따라 돌려 세운다) */
export const ShopKeeperSign = memo(function ShopKeeperSign() {
  const texture = useMemo(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = C.sign;
      ctx.beginPath();
      ctx.roundRect(6, 6, 308, 116, 22);
      ctx.fill();
      ctx.lineWidth = 7;
      ctx.strokeStyle = '#8a5a36';
      ctx.stroke();
      ctx.fillStyle = '#6b3f22';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = 'bold 34px "Pretendard", "Apple SD Gothic Neo", "Malgun Gothic", "Segoe UI Emoji", sans-serif';
      ctx.fillText('포근이는', 160, 44);
      ctx.fillText('가게 안에 있어요 🦝', 160, 88);
    }
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  }, []);
  useEffect(() => () => texture.dispose(), [texture]);
  return (
    <group position={[SHOP_SIGN.x, 0, SHOP_SIGN.z]} rotation-y={SHOP_INTERIOR.building.rotY}>
      <mesh position-y={0.5} castShadow>
        <cylinderGeometry args={[0.04, 0.05, 1.0, 6]} />
        <LowPolyMaterial color={C.signPost} />
      </mesh>
      <mesh position-y={1.12} castShadow>
        <boxGeometry args={[0.86, 0.36, 0.05]} />
        <LowPolyMaterial color={palette.woodLight} />
      </mesh>
      {[1, -1].map((side) => (
        <mesh key={side} position={[0, 1.12, side * 0.027]} rotation-y={side > 0 ? 0 : Math.PI}>
          <planeGeometry args={[0.8, 0.32]} />
          <meshStandardMaterial map={texture} roughness={0.85} />
        </mesh>
      ))}
    </group>
  );
});
