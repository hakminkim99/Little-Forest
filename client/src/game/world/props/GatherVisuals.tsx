import { useEffect, useMemo, useState } from 'react';
import * as THREE from 'three';
import { GATHER_SPOTS, type GatherSpot } from '@little-forest/shared';
import { palette, pick } from '../../theme/palette';
import { useActivityStore } from '../../../activity/activityStore';
import { InstancedParts, type PartInstance } from './InstancedParts';

/**
 * 채집할 수 있는 것들의 모습: 꽃밭의 꽃, 나무의 사과, 덤불의 산딸기, 숲속 도토리·솔방울.
 * 내가 딴 곳은 서버가 알려 준 "다시 자라는 시각"까지 숨긴다 (채집 기록은 사람마다 따로라 서로 경쟁하지 않음).
 */
export function GatherVisuals({ stem, bloom, fruit }: { stem: THREE.BufferGeometry; bloom: THREE.BufferGeometry; fruit: THREE.BufferGeometry }) {
  const cooldowns = useActivityStore((s) => s.cooldowns);
  // 다시 자라는 시각이 지나면 보이도록 몇 초마다 확인
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 3000);
    return () => clearInterval(id);
  }, []);

  const extra = useMemo(
    () => ({
      berry: new THREE.IcosahedronGeometry(0.075, 0),
      acorn: new THREE.SphereGeometry(0.08, 6, 5).scale(1, 1.25, 1),
      acornCap: new THREE.SphereGeometry(0.085, 6, 3, 0, Math.PI * 2, 0, Math.PI / 2),
      cone: new THREE.ConeGeometry(0.09, 0.2, 6),
    }),
    [],
  );

  // 숨겨진 장소 목록이 실제로 바뀌었을 때만 다시 만든다 (몇 초마다 확인해도 대부분은 그대로)
  const hiddenKey = GATHER_SPOTS.filter((s) => cooldowns[s.id] > now)
    .map((s) => s.id)
    .join(',');
  const parts = useMemo(() => {
    const hidden = new Set(hiddenKey ? hiddenKey.split(',') : []);
    return buildGatherInstances(GATHER_SPOTS.filter((s) => !hidden.has(s.id)));
  }, [hiddenKey]);

  return (
    <group>
      <InstancedParts geometry={stem} items={parts.stems} color={palette.stem} castShadow={false} sway={0.12} />
      <InstancedParts geometry={bloom} items={parts.blooms} castShadow={false} emissive="#ffffff" emissiveIntensity={0.08} sway={0.1} />
      <InstancedParts geometry={fruit} items={parts.apples} color="#f2685a" emissive="#ff8a70" emissiveIntensity={0.08} />
      <InstancedParts geometry={extra.berry} items={parts.berries} color="#e8466a" castShadow={false} emissive="#ff6f8f" emissiveIntensity={0.1} />
      <InstancedParts geometry={extra.acorn} items={parts.acorns} color="#b7804a" castShadow={false} />
      <InstancedParts geometry={extra.acornCap} items={parts.acornCaps} color="#6e4a2c" castShadow={false} />
      <InstancedParts geometry={extra.cone} items={parts.cones} color="#8a5a35" castShadow={false} />
    </group>
  );
}

function buildGatherInstances(spots: readonly GatherSpot[]) {
  const stems: PartInstance[] = [];
  const blooms: PartInstance[] = [];
  const apples: PartInstance[] = [];
  const berries: PartInstance[] = [];
  const acorns: PartInstance[] = [];
  const acornCaps: PartInstance[] = [];
  const cones: PartInstance[] = [];
  // 모양을 흩어 놓는 각도는 spot 좌표로 정해서 매번 같게
  const angle = (s: GatherSpot) => (s.x * 12.9898 + s.z * 78.233) % (Math.PI * 2);

  for (const s of spots) {
    const sc = s.scale;
    const a0 = angle(s);
    switch (s.kind) {
      case 'flower':
        stems.push({ x: s.x, z: s.z, scale: sc });
        blooms.push({ x: s.x, y: 0.38 * sc, z: s.z, scale: sc * 1.1, rotY: s.x * 3, color: pick(palette.flower, s.color ?? 0) });
        break;
      case 'fruitTree':
        for (let k = 0; k < 4; k++) {
          const a = a0 + (k * Math.PI) / 2;
          apples.push({ x: s.x + Math.cos(a) * 0.95 * sc, y: (1.75 + (k % 2) * 0.35) * sc, z: s.z + Math.sin(a) * 0.95 * sc, scale: sc * 1.1 });
        }
        break;
      case 'berryBush':
        for (let k = 0; k < 5; k++) {
          const a = a0 + k * 1.3;
          berries.push({ x: s.x + Math.cos(a) * 0.5 * sc, y: (0.4 + (k % 3) * 0.12) * sc, z: s.z + Math.sin(a) * 0.5 * sc });
        }
        break;
      case 'oakTree':
        for (let k = 0; k < 3; k++) {
          const a = a0 + k * 0.9;
          const x = s.x + Math.cos(a) * (0.55 * sc + 0.25);
          const z = s.z + Math.sin(a) * (0.55 * sc + 0.25);
          acorns.push({ x, y: 0.08, z, rotZ: 0.4 * k });
          acornCaps.push({ x, y: 0.15, z, rotZ: 0.4 * k });
        }
        break;
      case 'pineTree':
        for (let k = 0; k < 2; k++) {
          const a = a0 + k * 1.4;
          cones.push({ x: s.x + Math.cos(a) * (0.5 * sc + 0.3), y: 0.08, z: s.z + Math.sin(a) * (0.5 * sc + 0.3), rotZ: Math.PI / 2, rotY: a });
        }
        break;
    }
  }
  return { stems, blooms, apples, berries, acorns, acornCaps, cones };
}
