import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * 움직이지 않는 물체(집·광장·다리·벤치·가로등…)를 재질별로 하나의 메시로 합친다.
 * 메시 하나 = 그리기 호출 하나(그림자까지 두 번)라서, 수백 개의 작은 조각을 몇십 개로 줄이면
 * 저사양 노트북·휴대폰에서 프레임이 크게 좋아진다.
 *
 * - 자식은 평소처럼 JSX 로 쓰면 된다. 처음 그린 직후 한 번 합치고, 원래 조각은 숨긴다.
 * - 움직이는 부분은 `userData={{ dynamic: true }}` 를 붙이면 그 아래는 합치지 않는다 (분수 물줄기, 연잎 등).
 * - 합쳐도 모양·색·그림자는 같다. 재질이 같은(색·거칠기·투명도·그림자 설정) 조각끼리만 합친다.
 */
export function StaticMerge({ children }: { children: ReactNode }) {
  const root = useRef<THREE.Group>(null);
  const [merged, setMerged] = useState<THREE.Mesh[]>([]);

  useLayoutEffect(() => {
    const group = root.current;
    if (!group) return;
    // 개발 모드에서 ?nomerge 를 붙이면 합치지 않는다 (성능 비교용)
    if (import.meta.env.DEV && new URLSearchParams(location.search).has('nomerge')) return;
    const result = mergeStatic(group);
    setMerged(result.meshes);
    return () => {
      for (const m of result.meshes) m.geometry.dispose();
      for (const o of result.hidden) o.visible = true;
    };
  }, []);

  return (
    <group>
      <group ref={root}>{children}</group>
      {merged.map((m) => (
        <primitive key={m.uuid} object={m} />
      ))}
    </group>
  );
}

interface Bucket {
  material: THREE.Material;
  geometries: THREE.BufferGeometry[];
  castShadow: boolean;
  receiveShadow: boolean;
}

function materialKey(mesh: THREE.Mesh): string | null {
  const m = mesh.material;
  if (Array.isArray(m) || !(m instanceof THREE.MeshStandardMaterial)) return null;
  if (m.map || m.onBeforeCompile.toString() !== THREE.Material.prototype.onBeforeCompile.toString()) return null;
  return [
    m.type,
    m.color.getHexString(),
    m.emissive.getHexString(),
    m.emissiveIntensity,
    m.roughness,
    m.metalness,
    m.flatShading,
    m.transparent,
    m.opacity,
    m.side,
    m.vertexColors,
    m.depthWrite,
    mesh.castShadow,
    mesh.receiveShadow,
    mesh.renderOrder,
  ].join('|');
}

function mergeStatic(group: THREE.Group): { meshes: THREE.Mesh[]; hidden: THREE.Object3D[] } {
  group.updateWorldMatrix(true, true);
  const toLocal = group.matrixWorld.clone().invert();
  const buckets = new Map<string, Bucket>();
  const hidden: THREE.Object3D[] = [];
  const matrix = new THREE.Matrix4();

  const visit = (obj: THREE.Object3D) => {
    if (!obj.visible || obj.userData.dynamic) return;
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh && !(obj as THREE.InstancedMesh).isInstancedMesh && !(obj as THREE.SkinnedMesh).isSkinnedMesh) {
      const key = materialKey(mesh);
      if (key && mesh.geometry.getAttribute('position')) {
        matrix.multiplyMatrices(toLocal, mesh.matrixWorld);
        const vertexColors = (mesh.material as THREE.MeshStandardMaterial).vertexColors;
        const geo = prepare(mesh.geometry, matrix, vertexColors);
        let b = buckets.get(key);
        if (!b) {
          b = { material: mesh.material as THREE.Material, geometries: [], castShadow: mesh.castShadow, receiveShadow: mesh.receiveShadow };
          buckets.set(key, b);
        }
        b.geometries.push(geo);
        mesh.visible = false;
        hidden.push(mesh);
      }
    }
    for (const child of obj.children) visit(child);
  };
  for (const child of group.children) visit(child);

  const meshes: THREE.Mesh[] = [];
  for (const b of buckets.values()) {
    if (b.geometries.length === 0) continue;
    const geometry = mergeGeometries(b.geometries, false);
    for (const g of b.geometries) g.dispose();
    if (!geometry) continue;
    geometry.computeBoundingSphere();
    const mesh = new THREE.Mesh(geometry, b.material);
    mesh.castShadow = b.castShadow;
    mesh.receiveShadow = b.receiveShadow;
    mesh.matrixAutoUpdate = false;
    meshes.push(mesh);
  }
  return { meshes, hidden };
}

/** 위치를 굳히고(world 좌표), 합칠 수 있게 속성을 맞춘다 (인덱스 없음, position·normal[·color]) */
function prepare(source: THREE.BufferGeometry, matrix: THREE.Matrix4, vertexColors: boolean): THREE.BufferGeometry {
  const g = source.index ? source.toNonIndexed() : source.clone();
  for (const name of Object.keys(g.attributes)) {
    if (name !== 'position' && name !== 'normal' && !(vertexColors && name === 'color')) g.deleteAttribute(name);
  }
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  g.morphAttributes = {};
  g.clearGroups();
  g.applyMatrix4(matrix);
  // 거울처럼 뒤집힌 크기(음수 scale)면 삼각형 방향도 뒤집어야 앞면이 바깥을 향한다
  if (matrix.determinant() < 0) flipWinding(g);
  return g;
}

function flipWinding(g: THREE.BufferGeometry) {
  for (const attr of Object.values(g.attributes) as THREE.BufferAttribute[]) {
    const s = attr.itemSize;
    const a = attr.array as Float32Array;
    for (let i = 0; i + 3 * s <= a.length; i += 3 * s) {
      for (let k = 0; k < s; k++) {
        const t = a[i + s + k];
        a[i + s + k] = a[i + 2 * s + k];
        a[i + 2 * s + k] = t;
      }
    }
    attr.needsUpdate = true;
  }
}
