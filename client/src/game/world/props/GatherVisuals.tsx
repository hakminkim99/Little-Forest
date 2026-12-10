import { useMemo } from 'react';
import * as THREE from 'three';
import { GATHER_SPOTS, type GatherSpot } from '@little-forest/shared';
import { palette, pick } from '../../theme/palette';
import { useActivityStore } from '../../../activity/activityStore';
import { InstancedParts, type PartInstance } from './InstancedParts';

/**
 * 채집할 수 있는 것들의 모습: 꽃밭의 꽃, 나무의 사과, 덤불의 산딸기, 숲속 도토리·솔방울,
 * 땅 채집물(Stage 5-2): 들꽃 다발, 버섯 군락, 나뭇가지.
 * 채집 장소는 마을 공유 (Stage 5-1): 누가 따서 서버가 "사라짐"으로 표시한 곳은 모두의 화면에서 숨기고,
 * 서버가 다시 나타나게 하면 다시 그린다. 다시 나타나는 시각은 서버만 안다.
 */
export function GatherVisuals({ stem, bloom, fruit }: { stem: THREE.BufferGeometry; bloom: THREE.BufferGeometry; fruit: THREE.BufferGeometry }) {
  const depleted = useActivityStore((s) => s.gatherDepleted);

  const extra = useMemo(
    () => ({
      berry: new THREE.IcosahedronGeometry(0.075, 0),
      acorn: new THREE.SphereGeometry(0.08, 6, 5).scale(1, 1.25, 1),
      acornCap: new THREE.SphereGeometry(0.085, 6, 3, 0, Math.PI * 2, 0, Math.PI / 2),
      cone: new THREE.ConeGeometry(0.09, 0.2, 6),
      // 들꽃: 작은 꽃잎 다섯 장 + 노란 꽃술 + 잎
      petal: new THREE.SphereGeometry(0.05, 6, 4).scale(1, 0.35, 0.62),
      floret: new THREE.SphereGeometry(0.032, 6, 4),
      leaf: new THREE.SphereGeometry(0.07, 6, 4).scale(1, 0.25, 0.5),
      // 버섯: 둥근 갓(반구) + 짧은 줄기 + 갓 위 하얀 점
      cap: new THREE.SphereGeometry(0.13, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.8, 1),
      capDot: new THREE.SphereGeometry(0.022, 5, 4),
      shroomStem: new THREE.CylinderGeometry(0.04, 0.05, 0.14, 8).translate(0, 0.07, 0),
      // 나뭇가지: 가는 원기둥을 눕혀서 (길이는 인스턴스마다 y 배율로)
      twig: new THREE.CylinderGeometry(0.022, 0.03, 0.5, 5),
    }),
    [],
  );

  // 사라진 장소 목록이 바뀔 때만 다시 만든다 (store 는 목록이 실제로 바뀔 때만 새 Set 을 넣는다)
  const parts = useMemo(() => buildGatherInstances(GATHER_SPOTS.filter((s) => !depleted.has(s.id))), [depleted]);

  return (
    <group>
      <InstancedParts geometry={stem} items={parts.stems} color={palette.stem} castShadow={false} sway={0.12} />
      <InstancedParts geometry={bloom} items={parts.blooms} castShadow={false} emissive="#ffffff" emissiveIntensity={0.08} sway={0.1} />
      <InstancedParts geometry={fruit} items={parts.apples} color="#f2685a" emissive="#ff8a70" emissiveIntensity={0.08} />
      <InstancedParts geometry={extra.berry} items={parts.berries} color="#e8466a" castShadow={false} emissive="#ff6f8f" emissiveIntensity={0.1} />
      <InstancedParts geometry={extra.acorn} items={parts.acorns} color="#b7804a" castShadow={false} />
      <InstancedParts geometry={extra.acornCap} items={parts.acornCaps} color="#6e4a2c" castShadow={false} />
      <InstancedParts geometry={extra.cone} items={parts.cones} color="#8a5a35" castShadow={false} />
      {/* Stage 5-2 땅 채집물 */}
      <InstancedParts geometry={stem} items={parts.wildStems} color={palette.stem} castShadow={false} sway={0.1} />
      <InstancedParts geometry={extra.leaf} items={parts.wildLeaves} color="#7cbf6b" castShadow={false} />
      <InstancedParts geometry={extra.petal} items={parts.wildPetals} castShadow={false} emissive="#ffffff" emissiveIntensity={0.06} sway={0.1} />
      <InstancedParts geometry={extra.floret} items={parts.wildCenters} color="#f6b73c" castShadow={false} sway={0.1} />
      <InstancedParts geometry={extra.shroomStem} items={parts.shroomStems} color="#f3e6cf" castShadow={false} />
      <InstancedParts geometry={extra.cap} items={parts.shroomCaps} />
      <InstancedParts geometry={extra.capDot} items={parts.shroomDots} color="#fff6e8" castShadow={false} />
      <InstancedParts geometry={extra.twig} items={parts.twigs} castShadow={false} />
    </group>
  );
}

/** 들꽃 색 (노랑·하양·연분홍) */
const WILDFLOWER_COLORS = ['#ffe27a', '#ffffff', '#ffc4d6'] as const;

function buildGatherInstances(spots: readonly GatherSpot[]) {
  const stems: PartInstance[] = [];
  const blooms: PartInstance[] = [];
  const apples: PartInstance[] = [];
  const berries: PartInstance[] = [];
  const acorns: PartInstance[] = [];
  const acornCaps: PartInstance[] = [];
  const cones: PartInstance[] = [];
  const wildStems: PartInstance[] = [];
  const wildLeaves: PartInstance[] = [];
  const wildPetals: PartInstance[] = [];
  const wildCenters: PartInstance[] = [];
  const shroomStems: PartInstance[] = [];
  const shroomCaps: PartInstance[] = [];
  const shroomDots: PartInstance[] = [];
  const twigs: PartInstance[] = [];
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
      case 'wildflower':
        // 작은 꽃 다섯 송이가 모인 다발 (노랑·하양·연분홍)
        for (let k = 0; k < 5; k++) {
          const a = a0 + k * 1.26;
          const r = k === 0 ? 0 : 0.17 + (k % 2) * 0.06;
          const fx = s.x + Math.cos(a) * r;
          const fz = s.z + Math.sin(a) * r;
          const h = 0.22 + ((k * 7) % 3) * 0.04;
          const color = WILDFLOWER_COLORS[(k + Math.floor(Math.abs(s.x * 3))) % WILDFLOWER_COLORS.length];
          wildStems.push({ x: fx, z: fz, scale: [0.6, h / 0.38, 0.6] });
          for (let p = 0; p < 5; p++) {
            const pa = a + (p * Math.PI * 2) / 5;
            wildPetals.push({ x: fx + Math.cos(pa) * 0.045, y: h, z: fz + Math.sin(pa) * 0.045, rotY: -pa, color });
          }
          wildCenters.push({ x: fx, y: h + 0.01, z: fz });
        }
        for (let k = 0; k < 3; k++) {
          const a = a0 + 0.6 + k * 2.1;
          wildLeaves.push({ x: s.x + Math.cos(a) * 0.12, y: 0.04, z: s.z + Math.sin(a) * 0.12, rotY: -a });
        }
        break;
      case 'mushroom':
        // 크기가 다른 버섯 세 개가 모인 군락
        for (let k = 0; k < 3; k++) {
          const a = a0 + k * 2.2;
          const r = k === 0 ? 0 : 0.16;
          const size = k === 0 ? 1.15 : 0.75 + k * 0.08;
          const mx = s.x + Math.cos(a) * r;
          const mz = s.z + Math.sin(a) * r;
          const tilt = k === 0 ? 0 : 0.18;
          shroomStems.push({ x: mx, z: mz, scale: size, rotX: Math.sin(a) * tilt, rotZ: -Math.cos(a) * tilt });
          shroomCaps.push({ x: mx, y: 0.13 * size, z: mz, scale: size, color: k === 0 ? '#c8553d' : '#d9824a' });
          for (let p = 0; p < 3; p++) {
            const pa = a + p * 2.1;
            shroomDots.push({ x: mx + Math.cos(pa) * 0.06 * size, y: 0.13 * size + 0.075 * size, z: mz + Math.sin(pa) * 0.06 * size, scale: size });
          }
        }
        break;
      case 'branch':
        // 길이가 다른 잔가지 세 개가 바닥에 엇갈려 놓인 모양
        for (let k = 0; k < 3; k++) {
          const a = a0 + k * 0.9;
          const len = [1.1, 0.75, 0.5][k];
          const off = (k - 1) * 0.09;
          twigs.push({
            x: s.x + Math.cos(a + Math.PI / 2) * off,
            y: 0.035 + k * 0.012,
            z: s.z + Math.sin(a + Math.PI / 2) * off,
            rotY: -a,
            rotZ: Math.PI / 2,
            scale: [1, len, 1],
            color: k === 1 ? '#a0724a' : '#8a5a35',
          });
        }
        break;
    }
  }
  return { stems, blooms, apples, berries, acorns, acornCaps, cones, wildStems, wildLeaves, wildPetals, wildCenters, shroomStems, shroomCaps, shroomDots, twigs };
}
