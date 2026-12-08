import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { EMOTE_INFO, type Emote } from '@little-forest/shared';

const SIZE = 0.075; // 화면 높이 대비 크기 (거리와 상관없이 같은 크기)
/** 말풍선은 잠깐만 보인다 (앉기·춤추기처럼 오래 가는 동작도 말풍선은 사라지고 동작만 남음) */
const VISIBLE_SECONDS = 3.2;

/**
 * 머리 위 감정 표현 말풍선. 이모지를 캔버스에 그려 스프라이트로 띄우고, 나타날 때 톡 튀어나온다.
 */
export function EmoteBubble({ emote, height, beside = false }: { emote: Emote; height: number; beside?: boolean }) {
  const texture = useMemo(() => drawBubble(EMOTE_INFO[emote].emoji), [emote]);
  useEffect(() => () => texture.dispose(), [texture]);
  const sprite = useRef<THREE.Sprite>(null);
  const age = useRef(0);

  useEffect(() => {
    age.current = 0;
  }, [emote]);

  useFrame((_, dt) => {
    const s = sprite.current;
    if (!s) return;
    age.current += dt;
    const t = age.current;
    if (t > VISIBLE_SECONDS) {
      // 작아지며 사라짐
      const out = Math.max(0, 1 - (t - VISIBLE_SECONDS) / 0.25);
      s.scale.set(SIZE * out, SIZE * 1.12 * out, 1);
      s.visible = out > 0;
      return;
    }
    s.visible = true;
    // 0.25초 동안 살짝 넘치게 커졌다가 제자리, 이후 둥실둥실
    const pop = t < 0.25 ? 1.25 * Math.sin((t / 0.25) * (Math.PI / 2)) : 1 + 0.25 * Math.exp(-(t - 0.25) * 10);
    const scale = SIZE * Math.min(pop, 1.25);
    s.scale.set(scale, scale * 1.12, 1);
    s.position.y = height + 0.45 + Math.sin(t * 2.4) * 0.04;
  });

  return (
    <sprite ref={sprite} position={[0, height + 0.45, 0]} center={beside ? [-1.6, 0.1] : [0.5, 0.5]} scale={[0.0001, 0.0001, 1]} renderOrder={21}>
      <spriteMaterial map={texture} sizeAttenuation={false} depthTest={false} depthWrite={false} transparent />
    </sprite>
  );
}

function drawBubble(emoji: string): THREE.CanvasTexture {
  const w = 128;
  const h = 144;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  // 동그란 말풍선 + 아래 꼬리
  ctx.fillStyle = '#ffd28f';
  ctx.beginPath();
  ctx.arc(w / 2, 62, 58, 0, Math.PI * 2);
  ctx.moveTo(w / 2 - 14, 112);
  ctx.lineTo(w / 2, 140);
  ctx.lineTo(w / 2 + 14, 112);
  ctx.fill();
  ctx.fillStyle = '#fffaf0';
  ctx.beginPath();
  ctx.arc(w / 2, 62, 51, 0, Math.PI * 2);
  ctx.fill();
  ctx.font = "64px 'Apple Color Emoji', 'Segoe UI Emoji', 'Noto Color Emoji', sans-serif";
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(emoji, w / 2, 66);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
