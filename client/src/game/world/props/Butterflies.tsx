import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { createRng, PLACES } from '@little-forest/shared';
import { palette, pick } from '../../theme/palette';
import { sceneLook } from '../../environment/dayNight';
import { seasonState, weatherState } from '../../environment/seasonLook';
import { butterflyAmount } from '../../environment/critterMood';
import { critterCount, useQualityStore } from '../../quality/qualityLevels';

const place = (id: string) => PLACES.find((p) => p.id === id)!;

/**
 * 꽃밭 위를 팔랑팔랑 나는 나비 (장식).
 * 업데이트 16: 꽃밭뿐 아니라 들꽃 언덕·과수원·연못가에도 날고, 낮에만 나온다 (밤·비·눈·겨울엔 쉰다).
 * 화질 효과 세기에 따라 수가 줄고(fx 1), 가장 가벼운 단계(fx 0)에서는 나오지 않는다.
 * 색이 같은 나비끼리 재질 하나를 같이 쓴다.
 */
const SPOTS: { id: string; count: number; height: number }[] = [
  { id: 'flowerField', count: 6, height: 0.9 },
  { id: 'meadow', count: 5, height: 1.0 },
  { id: 'orchard', count: 3, height: 1.6 },
  { id: 'pond', count: 2, height: 0.8 },
  { id: 'plaza', count: 2, height: 1.4 },
];
const TOTAL = SPOTS.reduce((n, s) => n + s.count, 0);

interface ButterflyData {
  cx: number;
  cz: number;
  height: number;
  phase: number;
  speed: number;
  radius: number;
  color: string;
}

export function Butterflies() {
  const fx = useQualityStore((s) => s.fx);
  const count = critterCount(TOTAL, fx);

  const all = useMemo<ButterflyData[]>(() => {
    const rng = createRng(77);
    const list: ButterflyData[] = [];
    SPOTS.forEach((spot) => {
      const p = place(spot.id);
      for (let i = 0; i < spot.count; i++) {
        list.push({
          cx: p.x + (rng() - 0.5) * p.radius * 0.6,
          cz: p.z + (rng() - 0.5) * p.radius * 0.6,
          height: spot.height,
          phase: rng() * 10,
          speed: 0.35 + rng() * 0.3,
          radius: 1.5 + rng() * Math.min(2.5, p.radius * 0.5),
          color: pick(palette.flower, list.length + 1),
        });
      }
    });
    // 수를 줄여도(앞쪽만 남김) 여러 곳에 골고루 남도록 장소를 번갈아 섞는다
    return list.map((b, i) => ({ b, k: (i * 7) % list.length })).sort((a, b) => a.k - b.k).map((x) => x.b);
  }, []);
  const data = all.slice(0, count);

  const wingGeometry = useMemo(() => new THREE.CircleGeometry(0.14, 5), []);
  const materials = useMemo(() => {
    const map = new Map<string, THREE.MeshStandardMaterial>();
    for (const b of all) {
      if (!map.has(b.color)) map.set(b.color, new THREE.MeshStandardMaterial({ color: b.color, emissive: b.color, emissiveIntensity: 0.15, side: THREE.DoubleSide, roughness: 0.8 }));
    }
    return map;
  }, [all]);
  useEffect(
    () => () => {
      wingGeometry.dispose();
      for (const m of materials.values()) m.dispose();
    },
    [wingGeometry, materials],
  );

  const root = useRef<THREE.Group>(null);
  const groups = useRef<(THREE.Group | null)[]>([]);
  const shown = useRef(1);

  useFrame(({ clock }, dt) => {
    // 낮에만 (밤·비·눈·겨울엔 천천히 작아지며 사라진다)
    const want = butterflyAmount(sceneLook.glow, weatherState.rain, weatherState.snow, seasonState.season);
    shown.current += (want - shown.current) * Math.min(1, dt * 0.8);
    const k = shown.current;
    if (root.current) root.current.visible = k > 0.02;
    if (k <= 0.02) return;
    const t = clock.elapsedTime;
    data.forEach((b, i) => {
      const g = groups.current[i];
      if (!g) return;
      const u = t * b.speed + b.phase;
      const x = b.cx + Math.cos(u) * b.radius + Math.sin(u * 2.3) * 0.6;
      const z = b.cz + Math.sin(u * 1.3) * b.radius * 0.8;
      const y = b.height + Math.sin(u * 3.1) * 0.3;
      g.rotation.y = Math.atan2(x - g.position.x, z - g.position.z);
      g.position.set(x, y, z);
      g.scale.setScalar(k);
      const flap = Math.sin(t * 18 + b.phase) * 0.9;
      const [left, right] = g.children;
      if (left && right) {
        left.rotation.z = flap;
        right.rotation.z = -flap;
      }
    });
  });

  if (data.length === 0) return null;
  return (
    <group ref={root}>
      {data.map((b, i) => (
        <group key={i} ref={(el) => void (groups.current[i] = el)}>
          {[-1, 1].map((side) => (
            <group key={side}>
              <mesh geometry={wingGeometry} material={materials.get(b.color)} position-x={side * 0.12} rotation-x={-Math.PI / 2} />
            </group>
          ))}
        </group>
      ))}
    </group>
  );
}
