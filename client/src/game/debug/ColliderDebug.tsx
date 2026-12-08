import { useMemo } from 'react';
import * as THREE from 'three';
import { localToWorld, WORLD, WORLD_COLLIDERS, type Collider } from '@little-forest/shared';

const Y = 0.25;

/** 개발용: 충돌 영역을 선으로 표시 (C 키로 켜고 끔). 화면 모습과 충돌 데이터가 맞는지 확인할 때 쓴다. */
export function ColliderDebug() {
  const geometry = useMemo(() => {
    const pts: number[] = [];
    const circle = (x: number, z: number, r: number, seg = 20) => {
      for (let i = 0; i < seg; i++) {
        const a0 = (i / seg) * Math.PI * 2;
        const a1 = ((i + 1) / seg) * Math.PI * 2;
        pts.push(x + Math.cos(a0) * r, Y, z + Math.sin(a0) * r, x + Math.cos(a1) * r, Y, z + Math.sin(a1) * r);
      }
    };
    const box = (c: Extract<Collider, { type: 'box' }>) => {
      const corners = [
        [-c.hw, -c.hd],
        [c.hw, -c.hd],
        [c.hw, c.hd],
        [-c.hw, c.hd],
      ].map(([lx, lz]) => localToWorld(c.x, c.z, c.rotY, lx, lz));
      for (let i = 0; i < 4; i++) {
        const a = corners[i];
        const b = corners[(i + 1) % 4];
        pts.push(a.x, Y, a.z, b.x, Y, b.z);
      }
    };
    for (const c of WORLD_COLLIDERS) {
      if (c.type === 'circle') circle(c.x, c.z, c.r);
      else box(c);
    }
    circle(0, 0, WORLD.WALKABLE_RADIUS, 96);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    return g;
  }, []);

  return (
    <lineSegments geometry={geometry} renderOrder={10}>
      <lineBasicMaterial color="#ff3d8b" depthTest={false} transparent opacity={0.9} />
    </lineSegments>
  );
}
