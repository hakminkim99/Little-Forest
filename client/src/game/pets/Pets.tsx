import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import type * as THREE from 'three';
import { PET_SCALE, approachHeight, groundHeightAt, movementOptionsFor, type PetKind } from '@little-forest/shared';
import { useNetworkStore, type NetPlayer } from '../../net/networkStore';
import { BIRD_PETS, PetModel, createPetRig, type PetRig } from './PetModel';
import { SELF_POSE_KEY, ownerPoses } from './ownerPoses';
import { newPetSim, stepPet, type PetSim } from './petFollow';

/**
 * 업데이트 6-1B: 데리고 다니는 반려동물들.
 * 나와 같은 공간(마을 / 같은 집 안 / 광산)에 있는 주인의 반려동물만 그린다 (다른 플레이어와 같은 규칙)
 * → 주인이 집·광산에 들어가면 반려동물도 같이 들어간 것처럼 보인다.
 * 어떤 반려동물인지는 서버가 정한 값(PlayerState.pet), 위치는 각 화면이 주인을 보고 따라가게 그린다.
 */
export function Pets() {
  const players = useNetworkStore((s) => s.players);
  const selfSpace = useNetworkStore((s) => s.selfSpace);
  return (
    <>
      {players
        .filter((p) => p.pet && p.space === selfSpace)
        .map((p) => (
          // 종류가 바뀌면 새로 (새 반려동물은 주인 곁에 바로 나타난다)
          <FollowingPet key={`${p.sessionId}:${p.pet}`} owner={p} kind={p.pet as PetKind} />
        ))}
    </>
  );
}

function FollowingPet({ owner, kind }: { owner: NetPlayer; kind: PetKind }) {
  const group = useRef<THREE.Group>(null);
  const sim = useRef<PetSim>(newPetSim());
  const rig = useRef<PetRig>(createPetRig()).current;
  const y = useRef(0);
  const move = useMemo(() => movementOptionsFor(owner.space), [owner.space]);
  const key = owner.isSelf ? SELF_POSE_KEY : owner.sessionId;
  const seated = owner.furnitureAction !== '';
  const fishing = owner.action === 'fishing' || owner.action === 'fishBite';
  const bird = BIRD_PETS.includes(kind);

  useFrame(({ clock }, dt) => {
    const g = group.current;
    const pose = ownerPoses.get(key);
    if (!g) return;
    if (!pose) {
      g.visible = false;
      return;
    }
    const s = sim.current;
    const first = !s.placed;
    stepPet(s, { x: pose.x, z: pose.z, rotY: pose.rotY, speed: pose.speed, seated, fishing }, dt, move);
    const ground = groundHeightAt(s.x, s.z);
    y.current = first ? ground : approachHeight(y.current, ground, dt);
    g.position.set(s.x, y.current, s.z);
    g.rotation.y = s.rotY;
    g.visible = true;
    animate(rig, s, clock.elapsedTime, bird);
  });

  return (
    <group ref={group} visible={false}>
      <group scale={PET_SCALE}>
        <PetModel kind={kind} rig={rig} />
      </group>
    </group>
  );
}

/** 걷기(다리 흔들기·통통), 앉기, 두리번, 꼬리 흔들기 */
function animate(rig: PetRig, s: PetSim, t: number, bird: boolean) {
  const walk = Math.min(1, s.speed / 2.5);
  const phase = t * (bird ? 16 : 13);
  rig.legs.forEach((leg, i) => {
    if (!leg) return;
    leg.rotation.x = Math.sin(phase + (i % 2 ? Math.PI : 0)) * 0.7 * walk;
  });
  const body = rig.body;
  if (body) {
    const baseY = body.userData.baseY ?? (body.userData.baseY = body.position.y);
    const sit = s.pose === 'sit' && walk < 0.05;
    const bob = Math.abs(Math.sin(phase)) * 0.06 * walk;
    // 앉으면: 네 발 동물은 뒤로 살짝 기울며 내려앉고, 새는 납작하게
    const sitDrop = sit ? (bird ? 0.14 : 0.12) : 0;
    body.position.y += (baseY + bob - sitDrop - body.position.y) * 0.25;
    body.rotation.x += ((sit && !bird ? -0.35 : 0) - body.rotation.x) * 0.15;
    body.rotation.z = bird ? Math.sin(phase) * 0.12 * walk : 0;
  }
  const head = rig.head;
  if (head) {
    const look = s.pose === 'look' && walk < 0.05 ? Math.sin(t * 1.8) * 0.6 : 0;
    head.rotation.y += (look - head.rotation.y) * 0.12;
    head.rotation.x = s.pose === 'sit' && !bird ? 0.3 : Math.sin(t * 2.2) * 0.04;
  }
  const tail = rig.tail;
  if (tail) {
    const wag = s.pose === 'wag' ? 0.7 : walk > 0.1 ? 0.35 : 0.08;
    tail.rotation.y = Math.sin(t * 16) * wag;
  }
}
