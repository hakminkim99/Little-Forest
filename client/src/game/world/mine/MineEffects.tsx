import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { GATHER_SPOTS, gatherSpotSpace, isOreRockKind, MINE_SPACE, type GatherSpot, type OreRockKind } from '@little-forest/shared';
import { palette } from '../../theme/palette';
import { useActivityStore } from '../../../activity/activityStore';
import { playSfx } from '../../../sound/soundscape';
import { localPose } from '../../interaction/interactables';
import { localMining, mineCrackState, newlyBroken, pruneBreaks, ROCK_BREAK_MS, type RockBreak } from './miningState';

/**
 * 광산의 캐기 연출 (업데이트 3-C). 화면 표시만 하고 결과(보상·바위 상태)는 서버가 정한다.
 * - 곡괭이가 바위에 닿을 때마다(내가 캘 때): 작은 돌 조각과 불꽃이 튀고 "땅!"
 * - 바위가 "사라짐"으로 바뀐 순간(누가 캤든 같은 광산 안 모두): 회색·광석 색 조각이 튀어 오르고 먼지가 퍼지며 "와그작"
 *   (소리는 가까이 있을 때만). 이미 캐져 있던 바위(처음 받은 상태)는 연출하지 않는다.
 * 조각은 미리 만들어 둔 메시 묶음을 돌려 쓴다 (매번 새로 만들지 않음).
 */
const POOL = 48;
/** 부서지는 소리가 들리는 거리 */
const BREAK_HEAR_DIST = 12;
const GRAVITY = 9;

interface Particle {
  alive: boolean;
  start: number;
  life: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  spin: number;
  size: number;
  /** 먼지: 떨어지지 않고 커지며 옅어진다 */
  dust: boolean;
}

/** space: 이 공간의 광석 바위만 (업데이트 24-B: 깊은 광산도 같은 연출) */
export function MineEffects({ space = MINE_SPACE }: { space?: string }) {
  const rocks = useMemo(() => GATHER_SPOTS.filter((s) => isOreRockKind(s.kind) && gatherSpotSpace(s) === space), [space]);
  const rockMap = useMemo(() => new Map(rocks.map((s) => [s.id, s])), [rocks]);
  const rockIds = useMemo(() => new Set(rocks.map((s) => s.id)), [rocks]);
  const meshes = useRef<(THREE.Mesh | null)[]>([]);
  const parts = useRef<Particle[]>(
    Array.from({ length: POOL }, () => ({ alive: false, start: 0, life: 0, pos: new THREE.Vector3(), vel: new THREE.Vector3(), spin: 0, size: 0, dust: false })),
  );
  const breaks = useRef<readonly RockBreak[]>([]);
  const lastHit = useRef({ spotId: '', stage: 0 });
  const geo = useMemo(() => ({ chip: new THREE.DodecahedronGeometry(1, 0), dust: new THREE.IcosahedronGeometry(1, 0) }), []);

  /** 빈 조각 하나를 골라 쏘아 보낸다 */
  const spawn = (now: number, at: THREE.Vector3, opts: { color: string; speed: number; up: number; size: number; life: number; dust?: boolean; toward?: { x: number; z: number } }) => {
    const i = parts.current.findIndex((p) => !p.alive);
    if (i < 0) return;
    const p = parts.current[i];
    const a = Math.random() * Math.PI * 2;
    let vx = Math.cos(a) * opts.speed * (0.4 + Math.random() * 0.6);
    let vz = Math.sin(a) * opts.speed * (0.4 + Math.random() * 0.6);
    if (opts.toward) {
      // 곡괭이가 닿은 쪽(캐는 사람 쪽)으로 더 튄다
      const dx = opts.toward.x - at.x;
      const dz = opts.toward.z - at.z;
      const len = Math.hypot(dx, dz) || 1;
      vx = vx * 0.5 + (dx / len) * opts.speed;
      vz = vz * 0.5 + (dz / len) * opts.speed;
    }
    Object.assign(p, { alive: true, start: now, life: opts.life, spin: (Math.random() - 0.5) * 14, size: opts.size * (0.7 + Math.random() * 0.6), dust: !!opts.dust });
    p.pos.copy(at);
    p.vel.set(vx, opts.up * (0.6 + Math.random() * 0.6), vz);
    const m = meshes.current[i];
    if (m) {
      m.geometry = opts.dust ? geo.dust : geo.chip;
      const mat = m.material as THREE.MeshStandardMaterial;
      mat.color.set(opts.color);
      mat.emissive.set(opts.color === palette.mineLantern ? opts.color : '#000000');
      mat.opacity = opts.dust ? 0.5 : 1;
      m.visible = true;
    }
  };

  const burstAt = (now: number, spot: GatherSpot) => {
    const kind = spot.kind as OreRockKind;
    const at = new THREE.Vector3(spot.x, 0.45, spot.z);
    for (let k = 0; k < 10; k++) {
      const color = k % 3 === 0 && kind !== 'stoneRock' ? palette.ore[kind] : palette.mineRock[k % palette.mineRock.length];
      spawn(now, at, { color, speed: 2.4, up: 3.6, size: 0.09, life: 0.8 });
    }
    for (let k = 0; k < 6; k++) spawn(now, new THREE.Vector3(spot.x, 0.2, spot.z), { color: '#cbbfb2', speed: 0.9, up: 0.5, size: 0.22, life: ROCK_BREAK_MS / 1000, dust: true });
  };

  // 바위가 "사라짐"으로 바뀌면 부서지는 연출 (처음 받은 상태는 건너뛴다)
  useEffect(() => {
    let prev: ReadonlySet<string> | null = null;
    return useActivityStore.subscribe((s) => {
      const next = s.gatherDepleted;
      if (next === prev) return;
      const broken = newlyBroken(prev, next, rockIds);
      prev = next;
      const now = performance.now();
      for (const id of broken) {
        const spot = rockMap.get(id);
        if (!spot) continue;
        breaks.current = [...breaks.current, { spotId: id, at: now }];
        burstAt(now, spot);
        if (Math.hypot(localPose.x - spot.x, localPose.z - spot.z) <= BREAK_HEAR_DIST) playSfx('rockBreak');
      }
    });
    // spawn·burstAt 은 refs 만 쓰므로 처음 한 번만 구독한다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rockIds, rockMap]);

  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.05);
    const now = performance.now();
    breaks.current = pruneBreaks(breaks.current, now);

    // 내가 캐는 바위: 곡괭이가 닿을 때마다(금이 하나 늘 때) 조각·불꽃·"땅!"
    const spot = localMining.spotId ? rockMap.get(localMining.spotId) : undefined;
    if (spot) {
      const { stage } = mineCrackState(now - localMining.startedAt);
      if (lastHit.current.spotId !== spot.id) lastHit.current = { spotId: spot.id, stage: 0 };
      if (stage > lastHit.current.stage) {
        lastHit.current.stage = stage;
        playSfx('pickHit');
        const at = new THREE.Vector3(spot.x, 0.55, spot.z);
        const toward = { x: localPose.x, z: localPose.z };
        for (let k = 0; k < 4; k++) spawn(now, at, { color: palette.mineRock[k % palette.mineRock.length], speed: 1.6, up: 2.2, size: 0.05, life: 0.45, toward });
        for (let k = 0; k < 3; k++) spawn(now, at, { color: palette.mineLantern, speed: 2.2, up: 1.8, size: 0.025, life: 0.3, toward });
      }
    } else if (lastHit.current.spotId) {
      lastHit.current = { spotId: '', stage: 0 };
    }

    // 조각 움직이기
    parts.current.forEach((p, i) => {
      const m = meshes.current[i];
      if (!p.alive || !m) return;
      const k = (now - p.start) / 1000 / p.life;
      if (k >= 1) {
        p.alive = false;
        m.visible = false;
        return;
      }
      if (p.dust) {
        p.pos.addScaledVector(p.vel, dt);
        p.vel.multiplyScalar(1 - dt * 2.5);
        m.scale.setScalar(p.size * (1 + k * 2.2));
        (m.material as THREE.MeshStandardMaterial).opacity = 0.45 * (1 - k);
      } else {
        p.vel.y -= GRAVITY * dt;
        p.pos.addScaledVector(p.vel, dt);
        if (p.pos.y < p.size) {
          // 바닥에 닿으면 통 튀고 멈춘다
          p.pos.y = p.size;
          p.vel.set(p.vel.x * 0.4, Math.abs(p.vel.y) * 0.25, p.vel.z * 0.4);
        }
        m.rotation.x += p.spin * dt;
        m.rotation.z += p.spin * 0.7 * dt;
        m.scale.setScalar(p.size * (k > 0.75 ? (1 - k) / 0.25 : 1));
      }
      m.position.copy(p.pos);
    });
  });

  return (
    <group>
      {Array.from({ length: POOL }, (_, i) => (
        <mesh key={i} ref={(m) => void (meshes.current[i] = m)} visible={false} geometry={geo.chip}>
          <meshStandardMaterial flatShading roughness={0.8} transparent emissiveIntensity={1.5} depthWrite />
        </mesh>
      ))}
    </group>
  );
}
