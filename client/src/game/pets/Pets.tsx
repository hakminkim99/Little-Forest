import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { PET_SCALE, isHideSeekSpace, approachHeight, groundHeightAt, movementOptionsFor, petReactionLine, type PetKind } from '@little-forest/shared';
import { usePetReactionStore, type PetReactionView } from '../../pets/petReactionStore';
import { useNetworkStore, type NetPlayer } from '../../net/networkStore';
import { BIRD_PETS, PetModel, createPetRig, type PetRig } from './PetModel';
import { SELF_POSE_KEY, ownerPoses, petPoses } from './ownerPoses';
import { newPetSim, startFetch, stepPet, type PetSim } from './petFollow';
import { playSfx } from '../../sound/soundscape';
import { palette } from '../theme/palette';
import { NameTag } from '../avatar/NameTag';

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
        // 업데이트 20-C: 숨바꼭질 숲에서는 반려동물이 따라다니지 않는다 (숨은 사람 곁에 있으면 들키므로)
        .filter((p) => p.pet && p.space === selfSpace && !isHideSeekSpace(selfSpace))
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
  // 업데이트 6-1C: 서버가 보낸 반응 (말풍선은 React 로, 폴짝·꼬리는 useFrame 에서)
  const reaction = usePetReactionStore((s) => s.byOwner[owner.sessionId]);
  const shown = reaction && reaction.kind === kind ? reaction : null;
  const hop = useRef<{ seq: number; t: number }>({ seq: shown?.seq ?? 0, t: -1 });
  // 업데이트 19-A: 빙글빙글(spin)·냠냠(nibble) 타이머 (-1 = 쉬는 중)
  const fx = useRef({ spin: -1, nibble: -1, dig: -1 });
  const ball = useRef<THREE.Mesh>(null);
  const dust = useRef<THREE.Group>(null);
  // 이 반려동물이 나타나기 전에 온 반응은 다시 보여 주지 않는다
  const firstSeq = useRef(shown?.seq ?? 0).current;
  const sessionId = owner.sessionId;
  useEffect(() => () => void petPoses.delete(sessionId), [sessionId]);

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
    const ownerNow = { x: pose.x, z: pose.z, rotY: pose.rotY, speed: pose.speed, seated, fishing };
    stepPet(s, ownerNow, dt, move);
    const ground = groundHeightAt(s.x, s.z);
    y.current = first ? ground : approachHeight(y.current, ground, dt);
    // 새 반응: 꼬리 흔들기·폴짝은 한동안, 하트·울음소리도 살짝 꼬리를 흔든다
    if (shown && shown.seq !== hop.current.seq) {
      const r = shown.reaction;
      hop.current = { seq: shown.seq, t: HOP_REACTIONS.has(r) ? 0 : -1 };
      fx.current.spin = r === 'spin' ? 0 : -1;
      fx.current.nibble = r === 'eat' || r === 'love' ? 0 : -1;
      s.pose = r === 'sit' ? 'sit' : 'wag';
      s.poseLeft = r === 'wag' ? 2 : r === 'sit' ? 3.5 : 1.2;
      // 업데이트 19-B: 땅 파기(dig)는 고개를 숙이고 흙먼지, 공놀이(fetch)는 같은 seed 로 같은 모습
      fx.current.dig = r === 'dig' ? 0 : -1;
      if (r === 'dig' && owner.isSelf) playSfx('dig');
      if (r === 'fetch' && shown.seed !== undefined && s.placed && !s.fetch) {
        startFetch(s, ownerNow, kind, shown.seed, move);
        if (owner.isSelf) playSfx('ball');
      }
    }
    // 공 (공놀이 중에만 보인다): 그려진 반려동물과 별개로 세상 좌표에 놓는다
    const bm = ball.current;
    if (bm) {
      const f = s.fetch;
      bm.visible = !!f;
      if (f) {
        bm.position.set(f.ball.x, groundHeightAt(f.ball.x, f.ball.z) + f.ball.y, f.ball.z);
        bm.rotation.x += dt * 9;
      }
    }
    let jump = 0;
    if (hop.current.t >= 0) {
      hop.current.t += dt;
      const k = hop.current.t / 0.45;
      // 두 번 폴짝
      jump = k < 2 ? Math.abs(Math.sin(k * Math.PI)) * 0.28 : 0;
      if (k >= 2) hop.current.t = -1;
    }
    g.position.set(s.x, y.current + jump, s.z);
    const pp = petPoses.get(sessionId);
    if (pp) {
      pp.x = s.x;
      pp.z = s.z;
    } else petPoses.set(sessionId, { x: s.x, z: s.z });
    let spinAngle = 0;
    if (fx.current.spin >= 0) {
      fx.current.spin += dt;
      const k = fx.current.spin / 0.9;
      spinAngle = Math.min(1, k) * Math.PI * 2;
      if (k >= 1) fx.current.spin = -1;
    }
    g.rotation.y = s.rotY + spinAngle;
    g.visible = true;
    animate(rig, s, clock.elapsedTime, bird);
    // 땅 파기: 앞발로 사각사각 (고개를 숙이고 까딱) + 흙먼지
    const dg = dust.current;
    if (fx.current.dig >= 0) {
      fx.current.dig += dt;
      const t = fx.current.dig;
      if (rig.head) rig.head.rotation.x = 0.6 + Math.sin(t * 24) * 0.18;
      if (dg) {
        dg.visible = true;
        dg.children.forEach((c, i) => {
          const k = (t * 1.4 + i * 0.25) % 1;
          c.position.set(Math.sin(i * 2.1) * 0.16 * (0.4 + k), 0.06 + k * 0.28, 0.32 + Math.cos(i * 2.1) * 0.1);
          c.scale.setScalar(0.07 * (1 - k * 0.6));
        });
      }
      if (t > 1.6) {
        fx.current.dig = -1;
        if (dg) dg.visible = false;
      }
    }
    // 냠냠: 고개를 까딱까딱
    if (fx.current.nibble >= 0) {
      fx.current.nibble += dt;
      if (rig.head) rig.head.rotation.x = 0.35 + Math.sin(fx.current.nibble * 22) * 0.22;
      if (fx.current.nibble > 1.1) fx.current.nibble = -1;
    }
  });

  return (
    <>
      <mesh ref={ball} visible={false} castShadow>
        <sphereGeometry args={[0.12, 14, 10]} />
        <meshStandardMaterial color={palette.petBall} roughness={0.6} />
      </mesh>
    <group ref={group} visible={false}>
      <group ref={dust} visible={false}>
        {[0, 1, 2, 3].map((i) => (
          <mesh key={i}>
            <sphereGeometry args={[1, 8, 6]} />
            <meshBasicMaterial color={palette.digDust} transparent opacity={0.7} />
          </mesh>
        ))}
      </group>
      <group scale={PET_SCALE}>
        <PetModel kind={kind} rig={rig} />
      </group>
      {owner.petName && <PetNameTag name={owner.petName} />}
      {shown && shown.seq !== firstSeq && <PetBubble key={shown.seq} view={shown} />}
    </group>
    </>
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

/** 이 반응에서는 폴짝 뛴다 (hop 은 원래부터, 업데이트 19-A: 큰 하트·하트 샤워·한마디도) */
const HOP_REACTIONS: ReadonlySet<string> = new Set(['hop', 'love', 'shower', 'special']);
/** 반려동물 이름표가 보이는 거리 (이보다 멀면 숨긴다) */
const PET_NAME_RANGE = 14;

/** 업데이트 19-A: 반려동물 머리 위 작은 이름표 (이름을 지은 반려동물만, 주인 이름표보다 작게) */
function PetNameTag({ name }: { name: string }) {
  const group = useRef<THREE.Group>(null);
  const { camera } = useThree();
  const world = useMemo(() => new THREE.Vector3(), []);
  useFrame(() => {
    const g = group.current;
    if (!g) return;
    g.getWorldPosition(world);
    g.visible = world.distanceTo(camera.position) < PET_NAME_RANGE;
  });
  return (
    <group ref={group} scale={0.6}>
      <NameTag name={name} height={0.95} />
    </group>
  );
}

const BUBBLE_SIZE = 0.085;
const BUBBLE_SECONDS = 1.8;

/** 업데이트 6-1C: 반려동물 머리 위 반응 말풍선 (💕 또는 울음소리). 잠깐 톡 튀어나왔다가 사라진다 */
function PetBubble({ view }: { view: PetReactionView }) {
  const { texture, aspect } = useMemo(() => drawPetBubble(petReactionLine(view.kind, view.reaction)), [view.kind, view.reaction]);
  useEffect(() => () => texture.dispose(), [texture]);
  const sprite = useRef<THREE.Sprite>(null);
  const age = useRef(0);
  useFrame((_, dt) => {
    const sp = sprite.current;
    if (!sp) return;
    age.current += dt;
    const t = age.current;
    const out = t > BUBBLE_SECONDS ? Math.max(0, 1 - (t - BUBBLE_SECONDS) / 0.25) : 1;
    const pop = t < 0.2 ? Math.sin((t / 0.2) * (Math.PI / 2)) * 1.2 : 1 + 0.2 * Math.exp(-(t - 0.2) * 10);
    const scale = BUBBLE_SIZE * Math.min(pop, 1.2) * out;
    sp.scale.set(scale * aspect, scale, 1);
    sp.visible = out > 0;
    sp.position.y = 0.75 + t * 0.08;
  });
  return (
    <sprite ref={sprite} position={[0, 0.75, 0]} scale={[0.0001, 0.0001, 1]} renderOrder={21}>
      <spriteMaterial map={texture} sizeAttenuation={false} depthTest={false} depthWrite={false} transparent />
    </sprite>
  );
}

function drawPetBubble(text: string): { texture: THREE.CanvasTexture; aspect: number } {
  const font = (px: number) => `bold ${px}px 'Pretendard', 'Apple SD Gothic Neo', 'Malgun Gothic', 'Apple Color Emoji', 'Segoe UI Emoji', sans-serif`;
  const h = 120;
  const measure = document.createElement('canvas').getContext('2d')!;
  measure.font = font(40);
  // 짧은 글(💕·울음소리)은 예전 크기 그대로, 긴 글(♥5 한마디)은 말풍선을 옆으로 늘린다
  const w = Math.min(520, Math.max(192, Math.ceil(measure.measureText(text).width) + 56));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ffb8c6';
  ctx.beginPath();
  ctx.roundRect(4, 4, w - 8, h - 30, 40);
  ctx.moveTo(w / 2 - 12, h - 28);
  ctx.lineTo(w / 2, h - 6);
  ctx.lineTo(w / 2 + 12, h - 28);
  ctx.fill();
  ctx.fillStyle = '#fffaf5';
  ctx.beginPath();
  ctx.roundRect(10, 10, w - 20, h - 42, 34);
  ctx.fill();
  ctx.fillStyle = '#6b4a3a';
  ctx.font = font(40);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, w / 2, (h - 26) / 2 + 2);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return { texture, aspect: w / (h * 0.8) };
}
