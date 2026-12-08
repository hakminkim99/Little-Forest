import { useMemo } from 'react';
import { PATHS } from '@little-forest/shared';
import { createRibbonGeometry } from './geometry/ribbon';
import { palette } from '../theme/palette';
import { LowPolyMaterial } from '../theme/materials';

/** 흙길: 진한 테두리 띠 위에 밝은 길 띠를 겹쳐 그린다. 길 끝은 동그랗게 마감. */
export function Paths() {
  const ribbons = useMemo(
    () =>
      PATHS.map((path) => ({
        id: path.id,
        edge: createRibbonGeometry(path.points, path.width + 0.35, { closed: path.closed }),
        top: createRibbonGeometry(path.points, path.width, { closed: path.closed }),
        ends: path.closed ? [] : [path.points[0], path.points[path.points.length - 1]],
        width: path.width,
      })),
    [],
  );

  return (
    <group>
      {ribbons.map((r) => (
        <group key={r.id}>
          <mesh geometry={r.edge} position-y={0.012} receiveShadow>
            <LowPolyMaterial color={palette.pathEdge} roughness={1} />
          </mesh>
          <mesh geometry={r.top} position-y={0.018} receiveShadow>
            <LowPolyMaterial color={palette.path} roughness={1} />
          </mesh>
          {r.ends.map((p, i) => (
            <mesh key={i} position={[p.x, 0.018, p.z]} rotation-x={-Math.PI / 2} receiveShadow>
              <circleGeometry args={[r.width / 2, 16]} />
              <LowPolyMaterial color={palette.path} roughness={1} />
            </mesh>
          ))}
        </group>
      ))}
    </group>
  );
}
