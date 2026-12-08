import * as THREE from 'three';
import type { Vec2 } from '@little-forest/shared';

/**
 * 폴리라인을 부드러운 곡선으로 만든 뒤, 일정 폭의 납작한 띠(길·강) 지오메트리를 만든다.
 * 결과는 xz 평면(y=0) 위에 있고 법선은 위(+y)를 향한다.
 */
export function createRibbonGeometry(
  points: readonly Vec2[],
  width: number,
  options: { closed?: boolean; samplesPerUnit?: number } = {},
): THREE.BufferGeometry {
  const { closed = false, samplesPerUnit = 1.5 } = options;
  const curve = new THREE.CatmullRomCurve3(
    points.map((p) => new THREE.Vector3(p.x, 0, p.z)),
    closed,
    'centripetal',
  );
  const count = Math.max(8, Math.ceil(curve.getLength() * samplesPerUnit));
  const samples = curve.getSpacedPoints(count);
  if (closed) samples.pop(); // 마지막 점 = 첫 점

  const n = samples.length;
  const positions: number[] = [];
  const half = width / 2;
  for (let i = 0; i < n; i++) {
    const prev = samples[closed ? (i - 1 + n) % n : Math.max(0, i - 1)];
    const next = samples[closed ? (i + 1) % n : Math.min(n - 1, i + 1)];
    const tx = next.x - prev.x;
    const tz = next.z - prev.z;
    const len = Math.hypot(tx, tz) || 1;
    // 진행 방향의 왼쪽(-tz, tx)으로 폭만큼 벌린다
    const nx = (-tz / len) * half;
    const nz = (tx / len) * half;
    positions.push(samples[i].x + nx, 0, samples[i].z + nz, samples[i].x - nx, 0, samples[i].z - nz);
  }

  const indices: number[] = [];
  const segments = closed ? n : n - 1;
  for (let i = 0; i < segments; i++) {
    const a = i * 2;
    const b = ((i + 1) % n) * 2;
    // 위에서 봤을 때 반시계 방향 → 법선이 +y
    indices.push(a, b, a + 1, a + 1, b, b + 1);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  // 감은 방향이 반대로 나오면 뒤집는다 (곡선 방향에 따라 달라질 수 있음)
  const normals = geometry.getAttribute('normal');
  if (normals.count > 0 && normals.getY(0) < 0) {
    const idx = geometry.getIndex()!;
    for (let i = 0; i < idx.count; i += 3) {
      const tmp = idx.getX(i + 1);
      idx.setX(i + 1, idx.getX(i + 2));
      idx.setX(i + 2, tmp);
    }
    geometry.computeVertexNormals();
  }
  return geometry;
}
