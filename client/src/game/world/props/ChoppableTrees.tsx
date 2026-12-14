import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { GATHER_SPOTS, WORLD_PROPS, type ScatterProp } from '@little-forest/shared';
import { palette, pick } from '../../theme/palette';
import { useActivityStore } from '../../../activity/activityStore';
import { localPose } from '../../interaction/interactables';
import { playSfx } from '../../../sound/soundscape';
import type { PartInstance } from './InstancedParts';
import { chopHitState, useChoppingStore } from './chopState';

/**
 * 나무 베기 (업데이트 4) — 벨 수 있는 나무의 모습 바꾸기.
 * - 베인 나무(방 상태 gatherDepleted 에 있는 chopTree 장소)는 모두의 화면에서 줄기·잎이 사라지고 그루터기만 남는다.
 * - 충돌체는 그대로 둔다: 그루터기가 남고, 지형 충돌은 서버·클라가 함께 쓰는 정적 데이터라 바꾸면 서버와 어긋날 수 있다.
 * - 바뀌는 순간에만 연출을 붙인다: 베일 때 기울어 쓰러지며 잎이 흩어지고, 다시 자랄 때 작게 → 원래 크기로 커진다.
 *   매 프레임 움직임은 useFrame + ref 로만 한다 (React 상태는 사건이 있을 때만 바뀐다).
 */

/** 벨 수 있는 나무 (월드 소품 id = 채집 장소 id) */
const CHOP_IDS: ReadonlySet<string> = new Set(GATHER_SPOTS.filter((s) => s.kind === 'chopTree').map((s) => s.id));
const PROP_BY_ID = new Map(WORLD_PROPS.props.map((p) => [p.id, p]));

const FALL_MS = 1400;
const GROW_MS = 1200;
/** 한 번에 이보다 많이 바뀌면 입장 직후 상태 맞추기로 보고 연출하지 않는다 */
const BULK_CHANGE = 3;
/** 쓰러지는 소리는 내 캐릭터가 이 거리 안일 때만 */
const FALL_SOUND_RANGE = 16;

/** 베인 나무 id 들을 정렬한 한 줄 (store 에서 고를 때 문자열이라 실제로 바뀔 때만 다시 그린다) */
function choppedKeyOf(depleted: ReadonlySet<string>): string {
  const ids: string[] = [];
  for (const id of depleted) if (CHOP_IDS.has(id)) ids.push(id);
  return ids.sort().join(',');
}

export interface TreeFx {
  key: string;
  prop: ScatterProp;
}

/**
 * 베인 나무 상태 + 연출 목록.
 * hidden: 줄기·잎을 그리지 않을 나무 (베인 나무 + 지금 자라는 연출 중인 나무 + 지금 베고 있는 나무).
 * 베인 나무에는 그루터기를 그린다. 베고 있는 나무는 따로(ChoppingTree) 그려서 도끼가 닿을 때마다 흔든다.
 */
export function useTreeChopState() {
  const key = useActivityStore((s) => choppedKeyOf(s.gatherDepleted));
  const [growing, setGrowing] = useState<readonly TreeFx[]>([]);
  const [falling, setFalling] = useState<readonly TreeFx[]>([]);
  const prev = useRef<Set<string> | null>(null);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());

  useEffect(() => {
    const now = new Set(key ? key.split(',') : []);
    const before = prev.current;
    prev.current = now;
    if (!before) return;
    const fell = [...now].filter((id) => !before.has(id));
    const grew = [...before].filter((id) => !now.has(id));
    if (fell.length + grew.length > BULK_CHANGE) return;
    const later = (ms: number, fn: () => void) => {
      const t = setTimeout(() => {
        timers.current.delete(t);
        fn();
      }, ms);
      timers.current.add(t);
    };
    const toFx = (id: string): TreeFx | null => {
      const prop = PROP_BY_ID.get(id);
      return prop ? { key: `${id}@${performance.now()}`, prop } : null;
    };
    const fellFx = fell.map(toFx).filter((f): f is TreeFx => f !== null);
    const grewFx = grew.map(toFx).filter((f): f is TreeFx => f !== null);
    if (fellFx.length) {
      setFalling((list) => [...list, ...fellFx]);
      later(FALL_MS + 100, () => setFalling((list) => list.filter((f) => !fellFx.includes(f))));
    }
    if (grewFx.length) {
      setGrowing((list) => [...list, ...grewFx]);
      later(GROW_MS, () => setGrowing((list) => list.filter((f) => !grewFx.includes(f))));
    }
  }, [key]);

  useEffect(() => {
    const all = timers.current;
    return () => {
      for (const t of all) clearTimeout(t);
      all.clear();
    };
  }, []);

  const chopped = useMemo(() => new Set(key ? key.split(',') : []), [key]);
  // 업데이트 7+: 누군가 베고 있는 나무 (아직 서 있는 것만)
  const choppingKey = useChoppingStore((s) => s.key);
  const chopping = useMemo(() => {
    const list: TreeFx[] = [];
    for (const id of choppingKey ? choppingKey.split(',') : []) {
      const prop = PROP_BY_ID.get(id);
      if (prop && !chopped.has(id)) list.push({ key: id, prop });
    }
    return list;
  }, [choppingKey, chopped]);
  const hidden = useMemo(() => {
    const set = new Set(chopped);
    for (const g of growing) set.add(g.prop.id);
    for (const c of chopping) set.add(c.prop.id);
    return set;
  }, [chopped, growing, chopping]);
  return { chopped, hidden, falling, growing, chopping };
}

/** 나무 한 그루의 부분들 (Nature 의 인스턴스 목록과 연출이 같은 모양을 쓴다) */
export interface TreeParts {
  trunk: PartInstance;
  /** 둥근 나무: [아래 잎, 위 잎] / 소나무: [아래, 가운데, 위] */
  leaves: PartInstance[];
}

export function treePartsOf(p: ScatterProp): TreeParts {
  const s = p.scale;
  if (p.kind === 'roundTree') {
    const ox = Math.cos(p.rotY) * 0.25 * s;
    const oz = Math.sin(p.rotY) * 0.25 * s;
    return {
      trunk: { x: p.x, z: p.z, scale: s, rotY: p.rotY },
      leaves: [
        { x: p.x, y: 2.0 * s, z: p.z, scale: [s, s * 0.92, s], rotY: p.rotY, color: pick(palette.leaf, p.variant) },
        { x: p.x + ox, y: 2.8 * s, z: p.z + oz, scale: s, rotY: p.rotY * 2, color: pick(palette.leaf, p.variant + 1) },
      ],
    };
  }
  const green = pick(palette.pine, p.variant);
  return {
    trunk: { x: p.x, z: p.z, scale: s },
    leaves: [
      { x: p.x, y: 1.45 * s, z: p.z, scale: s, rotY: p.rotY, color: green },
      { x: p.x, y: 2.25 * s, z: p.z, scale: s, rotY: p.rotY + 0.4, color: green },
      { x: p.x, y: 2.95 * s, z: p.z, scale: s, rotY: p.rotY + 0.8, color: green },
    ],
  };
}

/** 베인 나무의 그루터기 (나무 줄기 굵기에 맞춰) */
export function stumpOf(p: ScatterProp): PartInstance {
  const s = p.scale * (p.kind === 'pineTree' ? 0.55 : 0.65);
  return { x: p.x, z: p.z, scale: [s, p.scale * 0.7, s], rotY: p.rotY };
}

export interface TreeGeometries {
  trunk: THREE.BufferGeometry;
  canopy: THREE.BufferGeometry;
  canopyTop: THREE.BufferGeometry;
  pineTrunk: THREE.BufferGeometry;
  pineCone1: THREE.BufferGeometry;
  pineCone2: THREE.BufferGeometry;
  pineCone3: THREE.BufferGeometry;
}

/** 쓰러지는 나무·다시 자라는 나무·베고 있는 나무 */
export function TreeEffects({
  falling,
  growing,
  chopping = [],
  geometries,
}: {
  falling: readonly TreeFx[];
  growing: readonly TreeFx[];
  chopping?: readonly TreeFx[];
  geometries: TreeGeometries;
}) {
  return (
    <group>
      {chopping.map((c) => (
        <ChoppingTree key={c.key} prop={c.prop} geometries={geometries} />
      ))}
      {falling.map((f) => (
        <FallingTree key={f.key} prop={f.prop} geometries={geometries} />
      ))}
      {growing.map((g) => (
        <GrowingTree key={g.key} prop={g.prop} geometries={geometries} />
      ))}
    </group>
  );
}

/** 나무 모양 하나 (원점 = 나무 밑동) */
function TreeShape({ prop, geometries }: { prop: ScatterProp; geometries: TreeGeometries }) {
  const parts = treePartsOf(prop);
  const round = prop.kind === 'roundTree';
  const leafGeos = round ? [geometries.canopy, geometries.canopyTop] : [geometries.pineCone1, geometries.pineCone2, geometries.pineCone3];
  const local = (it: PartInstance) => {
    const sc = it.scale ?? 1;
    return {
      position: [it.x - prop.x, it.y ?? 0, it.z - prop.z] as [number, number, number],
      rotation: [0, it.rotY ?? 0, 0] as [number, number, number],
      scale: (Array.isArray(sc) ? sc : [sc, sc, sc]) as [number, number, number],
    };
  };
  return (
    <group>
      <mesh geometry={round ? geometries.trunk : geometries.pineTrunk} {...local(parts.trunk)} castShadow>
        <meshStandardMaterial color={palette.trunk} flatShading roughness={0.9} />
      </mesh>
      {parts.leaves.map((leaf, i) => (
        <mesh key={i} geometry={leafGeos[i]} {...local(leaf)} castShadow>
          <meshStandardMaterial color={leaf.color ?? '#7cbf6b'} flatShading roughness={0.9} />
        </mesh>
      ))}
    </group>
  );
}

/** 0~1 의사 난수 (id 로 정해서 모두의 화면에서 같은 쪽으로 쓰러진다) */
function hash01(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return ((h >>> 0) % 10000) / 10000;
}

const LEAF_COUNT = 10;
const leafGeometry = new THREE.IcosahedronGeometry(0.1, 0);

function FallingTree({ prop, geometries }: { prop: ScatterProp; geometries: TreeGeometries }) {
  const tilt = useRef<THREE.Group>(null);
  const leaves = useRef<THREE.Group>(null);
  const start = useRef<number | null>(null);
  const heading = hash01(prop.id) * Math.PI * 2;
  // 쓰러지는 방향(월드) → 기울이는 축은 그 방향에 수직
  const dir = useMemo(() => new THREE.Vector3(Math.sin(heading), 0, Math.cos(heading)), [heading]);
  const axis = useMemo(() => new THREE.Vector3(dir.z, 0, -dir.x), [dir]);
  const leafColor = prop.kind === 'roundTree' ? pick(palette.leaf, prop.variant) : pick(palette.pine, prop.variant);
  const seeds = useMemo(
    () =>
      Array.from({ length: LEAF_COUNT }, (_, i) => {
        const a = heading + (hash01(`${prop.id}:${i}`) - 0.5) * 2.4;
        const sp = 1.2 + hash01(`${prop.id}:s${i}`) * 1.6;
        return { vx: Math.sin(a) * sp, vz: Math.cos(a) * sp, vy: 2 + hash01(`${prop.id}:y${i}`) * 2.2, spin: 3 + i };
      }),
    [heading, prop.id],
  );

  useEffect(() => {
    const d = Math.hypot(localPose.x - prop.x, localPose.z - prop.z);
    if (d < FALL_SOUND_RANGE) playSfx('treeFall');
  }, [prop.x, prop.z]);

  useFrame(({ clock }) => {
    if (start.current === null) start.current = clock.elapsedTime;
    const t = (clock.elapsedTime - start.current) * 1000;
    if (tilt.current) {
      // 잠깐 부르르 → 점점 빨리 기울어 쓰러짐 → 땅에 닿으면 작아지며 사라짐
      const shake = t < 250 ? Math.sin(t * 0.08) * 0.05 : 0;
      const k = Math.min(1, Math.max(0, (t - 200) / 750));
      tilt.current.quaternion.setFromAxisAngle(axis, shake + k * k * 1.45);
      const fade = t < 1000 ? 1 : Math.max(0, 1 - (t - 1000) / 400);
      tilt.current.scale.setScalar(fade);
    }
    if (leaves.current) {
      // 땅에 닿는 순간(약 0.95초)부터 잎이 흩어진다
      const lt = (t - 950) / 1000;
      leaves.current.visible = lt > 0;
      if (lt > 0) {
        const landX = dir.x * 2.2 * prop.scale;
        const landZ = dir.z * 2.2 * prop.scale;
        leaves.current.children.forEach((m, i) => {
          const sd = seeds[i];
          m.position.set(landX + sd.vx * lt, Math.max(0.05, 0.5 + sd.vy * lt - 4.5 * lt * lt), landZ + sd.vz * lt);
          m.rotation.set(sd.spin * lt, sd.spin * lt * 0.7, 0);
          m.scale.setScalar(Math.max(0, 1 - lt * 2));
        });
      }
    }
  });

  return (
    <group position={[prop.x, 0, prop.z]}>
      <group ref={tilt}>
        <TreeShape prop={prop} geometries={geometries} />
      </group>
      <group ref={leaves} visible={false}>
        {seeds.map((_, i) => (
          <mesh key={i} geometry={leafGeometry}>
            <meshStandardMaterial color={leafColor} flatShading roughness={0.9} />
          </mesh>
        ))}
      </group>
    </group>
  );
}

const CHIP_COUNT = 6;
const CHIP_MS = 520;
const chipGeometry = new THREE.BoxGeometry(0.09, 0.05, 0.07);

/**
 * 베고 있는 나무 (업데이트 7+): 도끼가 닿을 때마다 부르르 흔들리고 나무 조각이 튄다.
 * 시작 시각은 화면에 나타난 때 — 도끼질 동작·소리(Avatar 의 ChopThuds)와 같은 때에 시작한다.
 */
function ChoppingTree({ prop, geometries }: { prop: ScatterProp; geometries: TreeGeometries }) {
  const sway = useRef<THREE.Group>(null);
  const chips = useRef<THREE.Group>(null);
  const start = useRef<number | null>(null);
  const lastHit = useRef(0);
  const hitAt = useRef(-Infinity);
  const seeds = useMemo(
    () =>
      Array.from({ length: CHIP_COUNT }, (_, i) => {
        const a = hash01(`${prop.id}:c${i}`) * Math.PI * 2;
        const sp = 0.8 + hash01(`${prop.id}:v${i}`) * 1.2;
        return { vx: Math.sin(a) * sp, vz: Math.cos(a) * sp, vy: 1.6 + hash01(`${prop.id}:u${i}`) * 1.4, spin: 6 + i * 2 };
      }),
    [prop.id],
  );
  const axis = useMemo(() => {
    const a = hash01(prop.id) * Math.PI * 2;
    return new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
  }, [prop.id]);

  useFrame(({ clock }) => {
    if (start.current === null) start.current = clock.elapsedTime;
    const now = (clock.elapsedTime - start.current) * 1000;
    const { hits, jolt } = chopHitState(now);
    if (hits > lastHit.current) {
      lastHit.current = hits;
      hitAt.current = now;
    }
    if (sway.current) {
      const wobble = Math.sin(now * 0.06) * 0.045 * jolt;
      sway.current.quaternion.setFromAxisAngle(axis, wobble);
    }
    if (chips.current) {
      const ct = (now - hitAt.current) / CHIP_MS;
      chips.current.visible = ct >= 0 && ct < 1;
      if (ct >= 0 && ct < 1) {
        const lt = ct * (CHIP_MS / 1000);
        chips.current.children.forEach((m, i) => {
          const sd = seeds[(i + lastHit.current) % CHIP_COUNT];
          m.position.set(sd.vx * lt, Math.max(0.03, 0.55 + sd.vy * lt - 4.9 * lt * lt), sd.vz * lt);
          m.rotation.set(sd.spin * lt, sd.spin * lt * 0.6, 0);
          m.scale.setScalar(1 - ct * 0.6);
        });
      }
    }
  });

  return (
    <group position={[prop.x, 0, prop.z]}>
      <group ref={sway}>
        <TreeShape prop={prop} geometries={geometries} />
      </group>
      <group ref={chips} visible={false}>
        {seeds.map((_, i) => (
          <mesh key={i} geometry={chipGeometry}>
            <meshStandardMaterial color={i % 2 ? '#d9b27c' : '#c79a62'} flatShading roughness={0.9} />
          </mesh>
        ))}
      </group>
    </group>
  );
}

function GrowingTree({ prop, geometries }: { prop: ScatterProp; geometries: TreeGeometries }) {
  const ref = useRef<THREE.Group>(null);
  const start = useRef<number | null>(null);
  useFrame(({ clock }) => {
    if (start.current === null) start.current = clock.elapsedTime;
    const k = Math.min(1, ((clock.elapsedTime - start.current) * 1000) / GROW_MS);
    // 작게 → 살짝 넘쳤다가 원래 크기 (뿅)
    const c = 1.7;
    const e = 1 + (c + 1) * Math.pow(k - 1, 3) + c * Math.pow(k - 1, 2);
    if (ref.current) ref.current.scale.setScalar(0.15 + 0.85 * e);
  });
  return (
    <group position={[prop.x, 0, prop.z]}>
      <group ref={ref} scale={0.15}>
        <TreeShape prop={prop} geometries={geometries} />
      </group>
    </group>
  );
}
