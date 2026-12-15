import { useMemo } from 'react';
import * as THREE from 'three';
import {
  createRng,
  distanceToPolyline,
  isCircleBlocked,
  PATHS,
  PLAZA,
  WORLD,
  WORLD_PROPS,
  type ScatterProp,
} from '@little-forest/shared';
import { palette, pick } from '../../theme/palette';
import { InstancedParts, SwayClock, type PartInstance } from './InstancedParts';
import { GatherVisuals } from './GatherVisuals';
import { TreeEffects, stumpOf, treePartsOf, useTreeChopState } from './ChoppableTrees';

/**
 * 나무·바위·덤불·그루터기·꽃·풀포기·버섯.
 * 충돌이 있는 것(나무, 바위 등)은 shared 의 WORLD_PROPS 위치를 그대로 쓰고,
 * 충돌 없는 장식(풀포기, 버섯)은 화면 전용으로 여기서 생성한다.
 */
export function Nature() {
  const geometries = useMemo(
    () => ({
      trunk: new THREE.CylinderGeometry(0.16, 0.24, 1.3, 6).translate(0, 0.65, 0),
      canopy: new THREE.IcosahedronGeometry(1.05, 0),
      canopyTop: new THREE.IcosahedronGeometry(0.7, 0),
      fruit: new THREE.IcosahedronGeometry(0.12, 0),
      pineTrunk: new THREE.CylinderGeometry(0.14, 0.2, 0.9, 6).translate(0, 0.45, 0),
      pineCone1: new THREE.ConeGeometry(1.15, 1.4, 7),
      pineCone2: new THREE.ConeGeometry(0.9, 1.2, 7),
      pineCone3: new THREE.ConeGeometry(0.6, 1.0, 7),
      rock: new THREE.DodecahedronGeometry(0.55, 0),
      bush: new THREE.IcosahedronGeometry(0.62, 0),
      stump: new THREE.CylinderGeometry(0.32, 0.4, 0.45, 8).translate(0, 0.22, 0),
      stem: new THREE.CylinderGeometry(0.022, 0.03, 0.36, 4).translate(0, 0.18, 0),
      bloom: new THREE.IcosahedronGeometry(0.11, 0),
      tuft: new THREE.ConeGeometry(0.1, 0.34, 3).translate(0, 0.17, 0),
      mushroomStem: new THREE.CylinderGeometry(0.05, 0.07, 0.2, 6).translate(0, 0.1, 0),
      mushroomCap: new THREE.SphereGeometry(0.16, 7, 4, 0, Math.PI * 2, 0, Math.PI / 2),
    }),
    [],
  );

  // 나무 베기 (업데이트 4): 베인 나무는 그루터기만 — 바뀔 때만 다시 만든다
  const chop = useTreeChopState();
  const parts = useMemo(() => buildNatureInstances(WORLD_PROPS.props, chop.hidden, chop.chopped), [chop.hidden, chop.chopped]);

  return (
    <group>
      <SwayClock />
      <InstancedParts geometry={geometries.trunk} items={parts.roundTrunks} color={palette.trunk} />
      <InstancedParts geometry={geometries.canopy} items={parts.canopies} sway={0.035} season="leaf" />
      <InstancedParts geometry={geometries.canopyTop} items={parts.canopyTops} sway={0.05} season="leaf" />
      <InstancedParts geometry={geometries.pineTrunk} items={parts.pineTrunks} color={palette.trunk} />
      <InstancedParts geometry={geometries.pineCone1} items={parts.pine1} sway={0.02} season="pine" />
      <InstancedParts geometry={geometries.pineCone2} items={parts.pine2} sway={0.03} season="pine" />
      <InstancedParts geometry={geometries.pineCone3} items={parts.pine3} sway={0.045} season="pine" />
      <InstancedParts geometry={geometries.rock} items={parts.rocks} />
      <InstancedParts geometry={geometries.bush} items={parts.bushes} sway={0.025} season="leaf" />
      <InstancedParts geometry={geometries.stump} items={parts.stumps} color={palette.wood} />
      <InstancedParts geometry={geometries.stem} items={parts.stems} color={palette.stem} castShadow={false} sway={0.12} />
      <InstancedParts geometry={geometries.bloom} items={parts.blooms} castShadow={false} emissive="#ffffff" emissiveIntensity={0.05} sway={0.1} />
      <InstancedParts geometry={geometries.tuft} items={parts.tufts} color={palette.tuft} castShadow={false} sway={0.15} season="grass" />
      <InstancedParts geometry={geometries.mushroomStem} items={parts.mushroomStems} color={palette.mushroomStem} />
      <InstancedParts geometry={geometries.mushroomCap} items={parts.mushroomCaps} />
      {/* 딸 수 있는 꽃·열매·도토리·솔방울 (내가 딴 것은 다시 자랄 때까지 숨김) */}
      <GatherVisuals stem={geometries.stem} bloom={geometries.bloom} fruit={geometries.fruit} />
      {/* 베일 때 쓰러지는 나무 · 다시 자라는 나무 · 베고 있는 나무 */}
      <TreeEffects falling={chop.falling} growing={chop.growing} chopping={chop.chopping} geometries={geometries} />
    </group>
  );
}

/**
 * hidden: 줄기·잎을 그리지 않을 나무 (베였거나 다시 자라는 연출 중), chopped: 그루터기를 그릴 나무 (베인 나무)
 */
function buildNatureInstances(props: readonly ScatterProp[], hidden: ReadonlySet<string>, chopped: ReadonlySet<string>) {
  const roundTrunks: PartInstance[] = [];
  const canopies: PartInstance[] = [];
  const canopyTops: PartInstance[] = [];
  const pineTrunks: PartInstance[] = [];
  const pine1: PartInstance[] = [];
  const pine2: PartInstance[] = [];
  const pine3: PartInstance[] = [];
  const rocks: PartInstance[] = [];
  const bushes: PartInstance[] = [];
  const stumps: PartInstance[] = [];

  for (const p of props) {
    const s = p.scale;
    if ((p.kind === 'roundTree' || p.kind === 'pineTree') && hidden.has(p.id)) {
      if (chopped.has(p.id)) stumps.push(stumpOf(p));
      continue;
    }
    switch (p.kind) {
      case 'roundTree': {
        const t = treePartsOf(p);
        roundTrunks.push(t.trunk);
        canopies.push(t.leaves[0]);
        canopyTops.push(t.leaves[1]);
        // 열매(사과)는 GatherVisuals 가 그린다 (흔들어서 따면 사라졌다가 다시 열림)
        break;
      }
      case 'pineTree': {
        const t = treePartsOf(p);
        pineTrunks.push(t.trunk);
        pine1.push(t.leaves[0]);
        pine2.push(t.leaves[1]);
        pine3.push(t.leaves[2]);
        break;
      }
      case 'rock':
        rocks.push({ x: p.x, y: 0.18 * s, z: p.z, scale: [s * 1.25, s * 0.75, s], rotY: p.rotY, rotX: p.variant * 0.3, color: pick(palette.rock, p.variant) });
        break;
      case 'bush':
        bushes.push({ x: p.x, y: 0.38 * s, z: p.z, scale: [s, s * 0.78, s], rotY: p.rotY, color: pick(palette.bush, p.variant) });
        break;
      case 'stump':
        stumps.push({ x: p.x, z: p.z, scale: s, rotY: p.rotY });
        break;
    }
  }

  // 꽃
  const stems: PartInstance[] = [];
  const blooms: PartInstance[] = [];
  for (const f of WORLD_PROPS.flowers) {
    if (f.inField) continue; // 꽃밭의 꽃은 딸 수 있다 → GatherVisuals
    stems.push({ x: f.x, z: f.z, scale: f.scale });
    blooms.push({ x: f.x, y: 0.38 * f.scale, z: f.z, scale: f.scale, rotY: f.x * 3, color: pick(palette.flower, f.color) });
  }

  // 풀포기 & 버섯 (충돌 없음, 화면 전용)
  const rng = createRng(4242);
  const tufts: PartInstance[] = [];
  // 업데이트 12: 섬이 넓어진 만큼(넓이 약 2배) 풀포기도 늘린다 (한 덩어리로 그려서 그리기 호출은 그대로)
  for (let i = 0; i < 1800 && tufts.length < 780; i++) {
    const a = rng() * Math.PI * 2;
    const r = Math.sqrt(rng()) * (WORLD.GRASS_RADIUS - 0.6);
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    if (isCircleBlocked(x, z, 0.1) && Math.hypot(x, z) < WORLD.WALKABLE_RADIUS - 0.1) continue;
    if (onPathOrPlace(x, z)) continue;
    const s = 0.7 + rng() * 0.7;
    const color = rng() < 0.5 ? palette.tuft : palette.grassDark;
    for (let k = 0; k < 3; k++) {
      tufts.push({ x: x + (k - 1) * 0.09, z: z + (rng() - 0.5) * 0.1, scale: s * (k === 1 ? 1 : 0.75), rotZ: (k - 1) * 0.35, rotY: a, color });
    }
  }
  const mushroomStems: PartInstance[] = [];
  const mushroomCaps: PartInstance[] = [];
  const forestTrees = props.filter((p) => p.kind === 'pineTree' || (p.kind === 'roundTree' && p.z < -11.5));
  forestTrees.forEach((t, i) => {
    if (i % 3 !== 0) return;
    const a = t.rotY;
    const x = t.x + Math.cos(a) * (0.75 * t.scale + 0.2);
    const z = t.z + Math.sin(a) * (0.75 * t.scale + 0.2);
    if (onPathOrPlace(x, z)) return;
    const s = 0.8 + (i % 4) * 0.15;
    mushroomStems.push({ x, z, scale: s });
    mushroomCaps.push({ x, y: 0.18 * s, z, scale: [s, s * 0.8, s], color: pick(palette.mushroomCap, i) });
  });

  return { roundTrunks, canopies, canopyTops, pineTrunks, pine1, pine2, pine3, rocks, bushes, stumps, stems, blooms, tufts, mushroomStems, mushroomCaps };
}


function onPathOrPlace(x: number, z: number): boolean {
  if (Math.hypot(x - PLAZA.x, z - PLAZA.z) < PLAZA.radius + 0.3) return true;
  const p = { x, z };
  return PATHS.some((path) => distanceToPolyline(p, path.points, path.closed) < path.width / 2 + 0.25);
}
