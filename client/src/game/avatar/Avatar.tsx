import { forwardRef, useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { CHOP_SWINGS, JUMP_DURATION_MS, JUMP_HEIGHT, JUMP_LAND_SQUASH_MS, bobberDistanceFor, fishingWaterAt, type Emote } from '@little-forest/shared';
import { AVATAR_MODELS, AVATAR_TAG_HEIGHT } from './avatarRegistry';
import type { AvatarMotionRef, FurniturePose, ModelAppearance } from './types';
import { NameTag } from './NameTag';
import { plusBadge } from './swordLook';
import type { AvatarGear } from './types';

/** 업데이트 23-D: 이름표 옆 칼 강화 표시 ("구름 +7", 마검 "구름 ✨+10") */
function withPlus(name: string, gear: AvatarGear | undefined): string {
  const badge = gear ? plusBadge(gear.weapon, gear.plus ?? 0) : '';
  return badge ? `${name} ${badge}` : name;
}
import { EmoteBubble } from './EmoteBubble';
import { ChatBubble } from './ChatBubble';
import { useNamesVisible } from '../../photo/photoStore';
import type { ChatBubble as ChatBubbleData } from '../../social/socialStore';
import { playSfx } from '../../sound/soundscape';
import { CHOP_SWING_S } from './useAvatarAnimation';
import { CHOP_HIT_AT } from '../world/props/chopState';
import { CoinToss } from './CoinToss';
import { DizzyMark, HpBar } from './CombatOverlays';

interface AvatarProps {
  appearance: ModelAppearance;
  motionRef: AvatarMotionRef;
  /** 머리 위 이름표 표시 */
  showName?: boolean;
  /** 내 캐릭터인지 (이름표 색이 다름) */
  isLocal?: boolean;
  /** 머리 위 감정 표현 */
  emote?: Emote | '';
  /** 연결이 잠깐 끊긴 플레이어 (이름표가 흐려짐) */
  away?: boolean;
  /** 머리 위 채팅 말풍선 */
  chat?: ChatBubbleData | null;
  /** 활동·행동 (낚시, 물 주기, 주민의 깡총 등) */
  action?: string;
  /** 가구에 앉거나 누운 자세 (업데이트 4단계, 없으면 서 있음) */
  furniture?: FurniturePose | null;
  /** 업데이트 8-3B: 기절 (HP 0) — 털썩 주저앉고 머리 위에 💫 */
  dizzy?: boolean;
  /** 업데이트 8-3B: 머리 위 작은 HP 바 (모험의 숲의 다른 사람만, 없으면 안 보임) */
  hpRatio?: number | null;
  /** 업데이트 10: 이름표 위 칭호 ("🌱 새싹 수집가", '' = 없음) */
  title?: string;
}

/** 업데이트 8-3B: 기절해 주저앉을 때 모델을 내리는 높이 (다리를 앞으로 뻗은 만큼) */
const DIZZY_DROP = 0.3;

/** 앉기·눕기 자세로 들어가고 나오는 빠르기 */
const SEAT_BLEND_RATE = 8;
/** 누웠을 때 이름표 높이 (얼굴 위로 조금) */
const LYING_TAG_ABOVE = 0.95;

/**
 * 캐릭터 공통 껍데기: 모델 + 발밑 그림자 + 이름표.
 * 내 캐릭터와 다른 플레이어 캐릭터가 모두 이 컴포넌트를 쓴다.
 */
export function Avatar({ appearance, motionRef, showName = true, isLocal = false, emote = '', away = false, chat = null, action = '', furniture = null, dizzy = false, hpRatio = null, title = '' }: AvatarProps) {
  const Model = AVATAR_MODELS[appearance.species];
  const tagHeight = AVATAR_TAG_HEIGHT[appearance.species];
  // 업데이트 18: 사진 모드에서 "이름표 끔"
  const namesVisible = useNamesVisible();
  // 감정 표현을 애니메이션에 전달 (ref 라서 리렌더 없음)
  useEffect(() => {
    motionRef.current.emote = emote;
  }, [emote, motionRef]);
  useEffect(() => {
    motionRef.current.action = action;
  }, [action, motionRef]);
  useEffect(() => {
    motionRef.current.furniture = furniture?.use ?? '';
  }, [furniture, motionRef]);
  useEffect(() => {
    motionRef.current.dizzy = dizzy;
  }, [dizzy, motionRef]);
  const dizzyBlend = useRef(0);
  const furnitureRef = useRef(furniture);
  furnitureRef.current = furniture;
  // 가구 자세 섞임 (0 = 서 있음, 1 = 앉음/누움). 일어날 때는 마지막 자세에서 부드럽게 빠져나온다
  const seatBlend = useRef({ w: 0, use: '' as '' | 'sit' | 'lie', y: 0, offset: 0 });
  const seat = useRef<THREE.Group>(null);
  const tags = useRef<THREE.Group>(null);
  const fishing = action === 'fishing' || action === 'fishBite';
  const lift = useRef<THREE.Group>(null);
  const squash = useRef<THREE.Group>(null);
  const shadow = useRef<THREE.Mesh>(null);
  // 점프 (업데이트 3단계): 모델·이름표·말풍선 묶음만 들어 올리고, 발밑 그림자는 땅에 남아 작고 옅어진다.
  // 걷기·대기·감정 동작은 모델 안쪽(root·팔다리)에서 그대로 움직이므로 서로 겹치지 않는다.
  useFrame((_, rawDt) => {
    const m = motionRef.current;
    const y = m.jumpY ?? 0;
    // 앉기·눕기: 모델만 가구 높이로 올리고(누우면 뒤로 눕혀) 앞뒤로 민다. 캐릭터 묶음(위치·카메라 기준)은 그대로
    const sb = seatBlend.current;
    const f = furnitureRef.current;
    if (f) {
      sb.use = f.use;
      sb.y = f.y;
      sb.offset = f.offset;
    }
    const want = f ? 1 : 0;
    sb.w += (want - sb.w) * (1 - Math.exp(-SEAT_BLEND_RATE * Math.min(rawDt, 0.1)));
    if (Math.abs(want - sb.w) < 1e-3) sb.w = want;
    const k = sb.w * sb.w * (3 - 2 * sb.w); // 부드러운 시작·끝
    dizzyBlend.current += ((m.dizzy ? 1 : 0) - dizzyBlend.current) * (1 - Math.exp(-6 * Math.min(rawDt, 0.1)));
    if (seat.current) {
      seat.current.position.set(0, sb.y * k - DIZZY_DROP * dizzyBlend.current, sb.offset * k);
      // 누울 때: 발을 축으로 뒤로 90° → 얼굴은 위, 머리는 머리판 쪽(캐릭터 -z)
      seat.current.rotation.x = sb.use === 'lie' ? (-Math.PI / 2) * k : 0;
    }
    if (tags.current) tags.current.position.y = (sb.use === 'lie' ? sb.y + LYING_TAG_ABOVE - tagHeight : sb.y) * k;
    if (lift.current) lift.current.position.y = y;
    if (squash.current) {
      const [sy, sxz] = jumpSquash(m.jumpElapsed ?? Infinity);
      squash.current.scale.set(sxz, sy, sxz);
    }
    if (shadow.current) {
      const kj = Math.min(1, Math.max(0, y) / JUMP_HEIGHT);
      shadow.current.scale.setScalar(1 - 0.35 * kj);
      // 가구 위에 있으면 바닥 그림자는 지운다 (가구가 대신 그림자를 받는다)
      (shadow.current.material as THREE.MeshBasicMaterial).opacity = (1 - 0.45 * kj) * (1 - k);
    }
  });
  return (
    <group>
      <ContactShadow ref={shadow} />
      <group ref={lift}>
        <group ref={seat}>
          <group ref={squash}>
            <Model appearance={appearance} motionRef={motionRef} />
          </group>
        </group>
        {fishing && <FishingLine bite={action === 'fishBite'} />}
        {action === 'water' && <WaterDrops />}
        {/* 나무 베기: 내 캐릭터가 도끼를 내려칠 때마다 쿵 (다른 사람 도끼 소리는 내지 않는다) */}
        {action === 'chop' && isLocal && <ChopThuds />}
        {/* 분수에 동전 던지기 (업데이트 1): 모두의 화면에서 동전이 포물선으로 날아가 퐁 */}
        {action === 'throwCoin' && <CoinToss isLocal={isLocal} />}
        {/* 이름표·말풍선: 앉으면 같이 올라가고, 누우면 얼굴 위로 내려온다 (눕지는 않음) */}
        <group ref={tags}>
          {showName && namesVisible && <NameTag name={withPlus(appearance.name, appearance.gear)} height={tagHeight} highlight={isLocal} away={away} title={title} />}
          {chat && <ChatBubble key={chat.id} text={chat.text} until={chat.until} height={tagHeight} />}
          {/* 채팅 말풍선이 떠 있으면 감정 말풍선은 옆으로 비켜 선다 */}
          {emote && <EmoteBubble emote={emote} height={tagHeight} beside={Boolean(chat)} />}
          {dizzy && <DizzyMark height={tagHeight} />}
          {hpRatio !== null && <HpBar height={tagHeight} ratio={hpRatio} />}
        </group>
      </group>
    </group>
  );
}

/**
 * 점프 중 몸 늘어남·착지 눌림 [세로 배율, 가로 배율] (부피가 대략 유지되도록).
 * - 뛰어오르는 처음: 살짝 길쭉하게 → 꼭대기에서 원래대로
 * - 착지 직후 JUMP_LAND_SQUASH_MS 동안: 납작하게 눌렸다가 통 하고 돌아옴
 */
function jumpSquash(elapsed: number): [number, number] {
  let amount = 0; // + = 늘어남, − = 눌림
  if (elapsed >= 0 && elapsed < JUMP_DURATION_MS) {
    const t = elapsed / JUMP_DURATION_MS;
    amount = 0.1 * Math.max(0, 1 - t * 2.5);
  } else if (elapsed >= JUMP_DURATION_MS && elapsed < JUMP_DURATION_MS + JUMP_LAND_SQUASH_MS) {
    const k = (elapsed - JUMP_DURATION_MS) / JUMP_LAND_SQUASH_MS;
    amount = -0.16 * Math.sin(Math.PI * k) * (1 - 0.3 * k);
  }
  const sy = 1 + amount;
  return [sy, 1 / Math.sqrt(sy)];
}

let shadowTexture: THREE.CanvasTexture | null = null;

/** 동그랗고 흐릿한 발밑 그림자 텍스처 (한 번만 만들어 모든 캐릭터가 공유) */
function getShadowTexture(): THREE.CanvasTexture {
  if (shadowTexture) return shadowTexture;
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(70, 60, 50, 0.45)');
  g.addColorStop(1, 'rgba(70, 60, 50, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  shadowTexture = new THREE.CanvasTexture(canvas);
  return shadowTexture;
}

const ContactShadow = forwardRef<THREE.Mesh>(function ContactShadow(_, ref) {
  const texture = useMemo(getShadowTexture, []);
  return (
    <mesh ref={ref} rotation-x={-Math.PI / 2} position-y={0.03} renderOrder={1}>
      <planeGeometry args={[1.1, 1.1]} />
      <meshBasicMaterial map={texture} transparent depthWrite={false} />
    </mesh>
  );
});

/** 낚싯줄 + 찌. 캐릭터 기준 좌표 (정면 +z). 입질이 오면 찌가 톡톡 잠긴다. */
const worldPos = new THREE.Vector3();

function FishingLine({ bite }: { bite: boolean }) {
  const bobber = useRef<THREE.Group>(null);
  const root = useRef<THREE.Group>(null);
  /** 업데이트 22-C: 찌가 날아가는 거리 (바다는 모래 해변 너머 물 위까지). 처음 그릴 때 캐릭터 자리로 한 번 정한다 */
  const reach = useRef(0);
  const line = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0], 3));
    return g;
  }, []);
  const lineObj = useMemo(() => new THREE.Line(line, new THREE.LineBasicMaterial({ color: '#f4efe4', transparent: true, opacity: 0.8 })), [line]);
  const start = useRef(performance.now());
  useEffect(() => () => {
    line.dispose();
    (lineObj.material as THREE.Material).dispose();
  }, [line, lineObj]);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    // 던진 직후 0.4초 동안 찌가 날아가는 느낌
    const k = Math.min(1, (performance.now() - start.current) / 400);
    if (reach.current === 0 && root.current) {
      root.current.getWorldPosition(worldPos);
      reach.current = bobberDistanceFor(fishingWaterAt(worldPos.x, worldPos.z), worldPos.x, worldPos.z);
    }
    const extra = Math.max(0, (reach.current || 2.4) - 2.4);
    const dip = bite ? -0.12 + Math.sin(t * 18) * 0.06 : Math.sin(t * 2) * 0.02;
    const bx = 0.29;
    const bz = 0.9 + (1.5 + extra) * k;
    const by = 0.05 + dip + (1 - k) * Math.sin(k * Math.PI) * (0.8 + extra * 0.25);
    if (bobber.current) bobber.current.position.set(bx, by, bz);
    const pos = line.attributes.position as THREE.BufferAttribute;
    pos.setXYZ(0, 0.29, 1.36, 1.5);
    pos.setXYZ(1, bx, by + 0.08, bz);
    pos.needsUpdate = true;
  });
  return (
    <group ref={root}>
      <primitive object={lineObj} />
      <group ref={bobber}>
        <mesh position-y={0.06}>
          <sphereGeometry args={[0.07, 10, 8]} />
          <meshStandardMaterial color="#e8574a" roughness={0.5} />
        </mesh>
        <mesh position-y={0.0}>
          <sphereGeometry args={[0.065, 10, 8]} />
          <meshStandardMaterial color="#fbf7ee" roughness={0.5} />
        </mesh>
      </group>
    </group>
  );
}

/** 물뿌리개에서 떨어지는 물방울 */
function WaterDrops() {
  const drops = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    const g = drops.current;
    if (!g) return;
    const t = clock.elapsedTime;
    g.children.forEach((c, i) => {
      const p = (t * 1.6 + i / g.children.length) % 1;
      c.position.set(0.32 + Math.sin(i * 2.1) * 0.05, 0.95 - p * 0.9, 1.15 + p * 0.15);
      c.scale.setScalar(1 - p * 0.5);
    });
  });
  return (
    <group ref={drops}>
      {Array.from({ length: 6 }, (_, i) => (
        <mesh key={i}>
          <sphereGeometry args={[0.035, 6, 5]} />
          <meshStandardMaterial color="#8fd0f0" transparent opacity={0.8} />
        </mesh>
      ))}
    </group>
  );
}

/** 도끼를 내려치는 순간(한 번의 0.6~0.75 구간)마다 쿵 소리. 동작 시간(2초) 동안 세 번 */
function ChopThuds() {
  const start = useRef<number | null>(null);
  const played = useRef(0);
  useFrame(({ clock }) => {
    if (start.current === null) start.current = clock.elapsedTime;
    const since = clock.elapsedTime - start.current;
    const hitAt = (n: number) => n * CHOP_SWING_S + CHOP_SWING_S * CHOP_HIT_AT;
    if (played.current < CHOP_SWINGS && since >= hitAt(played.current)) {
      played.current += 1;
      playSfx('chop');
    }
  });
  return null;
}
