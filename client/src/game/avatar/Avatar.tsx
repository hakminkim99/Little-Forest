import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { Emote } from '@little-forest/shared';
import { AVATAR_MODELS, AVATAR_TAG_HEIGHT } from './avatarRegistry';
import type { AvatarMotionRef, ModelAppearance } from './types';
import { NameTag } from './NameTag';
import { EmoteBubble } from './EmoteBubble';
import { ChatBubble } from './ChatBubble';
import type { ChatBubble as ChatBubbleData } from '../../social/socialStore';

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
}

/**
 * 캐릭터 공통 껍데기: 모델 + 발밑 그림자 + 이름표.
 * 내 캐릭터와 다른 플레이어 캐릭터가 모두 이 컴포넌트를 쓴다.
 */
export function Avatar({ appearance, motionRef, showName = true, isLocal = false, emote = '', away = false, chat = null, action = '' }: AvatarProps) {
  const Model = AVATAR_MODELS[appearance.species];
  const tagHeight = AVATAR_TAG_HEIGHT[appearance.species];
  // 감정 표현을 애니메이션에 전달 (ref 라서 리렌더 없음)
  useEffect(() => {
    motionRef.current.emote = emote;
  }, [emote, motionRef]);
  useEffect(() => {
    motionRef.current.action = action;
  }, [action, motionRef]);
  const fishing = action === 'fishing' || action === 'fishBite';
  return (
    <group>
      <Model appearance={appearance} motionRef={motionRef} />
      <ContactShadow />
      {fishing && <FishingLine bite={action === 'fishBite'} />}
      {action === 'water' && <WaterDrops />}
      {showName && <NameTag name={appearance.name} height={tagHeight} highlight={isLocal} away={away} />}
      {chat && <ChatBubble key={chat.id} text={chat.text} until={chat.until} height={tagHeight} />}
      {/* 채팅 말풍선이 떠 있으면 감정 말풍선은 옆으로 비켜 선다 */}
      {emote && <EmoteBubble emote={emote} height={tagHeight} beside={Boolean(chat)} />}
    </group>
  );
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

function ContactShadow() {
  const texture = useMemo(getShadowTexture, []);
  return (
    <mesh rotation-x={-Math.PI / 2} position-y={0.03} renderOrder={1}>
      <planeGeometry args={[1.1, 1.1]} />
      <meshBasicMaterial map={texture} transparent depthWrite={false} />
    </mesh>
  );
}

/** 낚싯줄 + 찌. 캐릭터 기준 좌표 (정면 +z). 입질이 오면 찌가 톡톡 잠긴다. */
function FishingLine({ bite }: { bite: boolean }) {
  const bobber = useRef<THREE.Group>(null);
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
    const dip = bite ? -0.12 + Math.sin(t * 18) * 0.06 : Math.sin(t * 2) * 0.02;
    const bx = 0.29;
    const bz = 0.9 + 1.5 * k;
    const by = 0.05 + dip + (1 - k) * Math.sin(k * Math.PI) * 0.8;
    if (bobber.current) bobber.current.position.set(bx, by, bz);
    const pos = line.attributes.position as THREE.BufferAttribute;
    pos.setXYZ(0, 0.29, 1.36, 1.5);
    pos.setXYZ(1, bx, by + 0.08, bz);
    pos.needsUpdate = true;
  });
  return (
    <group>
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
