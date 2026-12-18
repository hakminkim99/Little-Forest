import { useRef, type RefObject } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { INTERIOR_ROOM, type InteriorWall } from '@little-forest/shared';
import { localPose } from '../../interaction/interactables';

const { width: W, depth: D } = INTERIOR_ROOM;
/** 카메라가 이 벽 너머에 있을 때의 불투명도 */
export const FADED_OPACITY = 0.16;
/** 벽 안쪽 면에서 이만큼 안쪽부터 "너머"로 본다 */
const MARGIN = 0.2;

/**
 * 카메라가 이 벽 너머(방 바깥쪽)로 가면 그룹 안의 모든 재질을 반투명하게.
 * 벽 자체와, 그 벽에 붙은 키 큰 가구(옷장·책장·주방 선반)가 함께 쓴다 → 벽 너머의 캐릭터가 가려지지 않는다.
 * 그룹의 부모 = 방 원점 (방 로컬 좌표로 카메라 위치를 잰다). 매 프레임 새 객체를 만들지 않는다.
 */
export function useWallFade(group: RefObject<THREE.Group | null>, side: InteriorWall): void {
  const materials = useRef<THREE.Material[] | null>(null);
  const opacity = useRef(1);
  const local = useRef(new THREE.Vector3());

  useFrame(({ camera }, dt) => {
    const g = group.current;
    if (!g) return;
    if (!materials.current) {
      // 처음 한 번: 그룹 안의 재질을 모은다 (StaticMerge 로 합친 조각은 원래 조각의 재질을 같이 쓴다)
      const found = new Set<THREE.Material>();
      g.traverse((o) => {
        const m = (o as THREE.Mesh).material;
        if (m) for (const mat of Array.isArray(m) ? m : [m]) found.add(mat);
      });
      materials.current = [...found];
    }
    const p = local.current.copy(camera.position);
    g.parent?.worldToLocal(p);
    // 업데이트 20-A: 발코니에 서 있으면 뒤 벽이 캐릭터를 가리지 않게 (발코니는 뒤 벽 바깥쪽)
    const onBalcony = side === 'back' && localPose.z - (g.parent?.position.z ?? 0) < -D / 2;
    const beyond =
      onBalcony ? true : side === 'back' ? p.z < -D / 2 + MARGIN : side === 'front' ? p.z > D / 2 - MARGIN : side === 'left' ? p.x < -W / 2 + MARGIN : p.x > W / 2 - MARGIN;
    const goal = beyond ? FADED_OPACITY : 1;
    if (Math.abs(opacity.current - goal) < 0.002) return;
    opacity.current += (goal - opacity.current) * (1 - Math.exp(-10 * Math.min(dt, 0.1)));
    if (Math.abs(opacity.current - goal) < 0.01) opacity.current = goal;
    const solid = opacity.current >= 0.999;
    for (const m of materials.current) {
      m.transparent = !solid;
      m.opacity = opacity.current;
      m.depthWrite = solid;
    }
  });
}
