import { useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { homeFurniturePiece, type HouseInterior } from '@little-forest/shared';
import { FurnitureModel } from '../world/interior/furniture/Furniture';
import { Placed } from '../world/interior/furniture/parts';
import { interiorTheme } from '../world/interior/furniture/themes';
import { previewRow } from './homeEditModel';
import { useHomeEditStore } from './homeEditStore';

/**
 * 내 집 꾸미기 미리 보기 (개인 집 4-4단계).
 * - 실제 가구와 같은 모델을 반투명으로 그린다: 놓을 수 있으면 초록, 없으면 빨강 (조작판에 글로도 보여 준다)
 * - 바닥에 차지하는 자리(충돌 크기)를 같은 색 판으로 깐다
 * - 그리기만 한다: 서버·이동 충돌에 등록하지 않으므로 캐릭터가 부딪히거나 앉을 수 없다. 그림자도 드리우지 않는다
 * - 자리를 옮길 때(키·버튼 한 번)만 이 컴포넌트가 다시 그려진다 (매 프레임 그리지 않음)
 */
const OK_COLOR = new THREE.Color('#5fd08a');
const BAD_COLOR = new THREE.Color('#ef6b5e');

function tintMaterial(color: THREE.Color, opacity: number) {
  return new THREE.MeshStandardMaterial({ color, transparent: true, opacity, depthWrite: false, roughness: 0.8 });
}

const noRaycast = () => undefined;

export function HomeEditPreview({ interior }: { interior: HouseInterior }) {
  const target = useHomeEditStore((s) => s.target);
  const draft = useHomeEditStore((s) => s.draft);
  const ok = useHomeEditStore((s) => s.check?.ok === true);
  const theme = interiorTheme(interior.styleId ?? interior.id);
  const materials = useMemo(
    () => ({ okBody: tintMaterial(OK_COLOR, 0.55), badBody: tintMaterial(BAD_COLOR, 0.55), okFloor: tintMaterial(OK_COLOR, 0.35), badFloor: tintMaterial(BAD_COLOR, 0.35) }),
    [],
  );
  useLayoutEffect(
    () => () => {
      for (const m of Object.values(materials)) m.dispose();
    },
    [materials],
  );
  const model = useRef<THREE.Group>(null);

  // 그린 뒤 모든 조각을 반투명 색 재질로 바꾼다 (모양은 실제 가구 그대로)
  useLayoutEffect(() => {
    model.current?.traverse((o) => {
      if (!(o as THREE.Mesh).isMesh) return;
      const mesh = o as THREE.Mesh;
      mesh.material = ok ? materials.okBody : materials.badBody;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.renderOrder = 2;
      mesh.raycast = noRaycast;
    });
  });

  if (!target || !draft) return null;
  const piece = homeFurniturePiece(previewRow(target, draft));

  return (
    <group position={[interior.origin.x, 0, interior.origin.z]} userData={{ homeEditPreview: true }}>
      <Placed x={piece.x} y={0} z={piece.z} rotY={piece.rotY}>
        {/* 바닥 자리 (충돌 크기 그대로) */}
        <mesh position={[0, 0.035, 0]} rotation-x={-Math.PI / 2} material={ok ? materials.okFloor : materials.badFloor} raycast={noRaycast} renderOrder={1}>
          {piece.shape === 'round' ? <circleGeometry args={[Math.max(piece.width, piece.depth) / 2, 24]} /> : <planeGeometry args={[piece.width, piece.depth]} />}
        </mesh>
        <group ref={model} key={`${target.type}:${target.kind}`}>
          <FurnitureModel piece={piece} theme={theme} rugIndex={0} />
        </group>
      </Placed>
    </group>
  );
}
