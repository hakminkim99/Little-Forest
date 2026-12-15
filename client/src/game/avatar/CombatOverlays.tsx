import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { palette } from '../theme/palette';

/**
 * 업데이트 8-3B: 캐릭터 머리 위 전투 표시.
 * - DizzyMark: 기절(HP 0) 중 머리 위에서 빙글 도는 💫
 * - HpBar: 모험의 숲에서 다른 사람 머리 위 작은 HP 바 (스프라이트라 늘 화면을 본다)
 */

const DIZZY_SIZE = 0.06;

export function DizzyMark({ height }: { height: number }) {
  const texture = useMemo(() => drawEmoji('💫'), []);
  useEffect(() => () => texture.dispose(), [texture]);
  const sprite = useRef<THREE.Sprite>(null);
  useFrame(({ clock }) => {
    const s = sprite.current;
    if (!s) return;
    const t = clock.elapsedTime;
    s.position.set(Math.cos(t * 4) * 0.18, height - 0.15 + Math.sin(t * 8) * 0.03, Math.sin(t * 4) * 0.18);
    (s.material as THREE.SpriteMaterial).rotation = t * 3;
  });
  return (
    <sprite ref={sprite} scale={[DIZZY_SIZE, DIZZY_SIZE, 1]} renderOrder={21}>
      <spriteMaterial map={texture} sizeAttenuation={false} depthTest={false} depthWrite={false} transparent />
    </sprite>
  );
}

const BAR_W = 0.7;
const BAR_H = 0.08;

/** 작은 HP 바. ratio = hp / maxHp (0..1) */
export function HpBar({ height, ratio }: { height: number; ratio: number }) {
  const r = Math.max(0.02, Math.min(1, ratio));
  return (
    <group position-y={height + 0.32}>
      <sprite scale={[BAR_W + 0.06, BAR_H + 0.05, 1]} renderOrder={18}>
        <spriteMaterial color={palette.monster.hpBack} transparent opacity={0.8} depthTest={false} depthWrite={false} />
      </sprite>
      {/* 왼쪽 끝을 맞추려고 기준점(center)을 옮긴다: 너비 r·W 인 스프라이트가 [-W/2, -W/2 + r·W] 를 덮게 */}
      <sprite scale={[BAR_W * r, BAR_H, 1]} center={[1 / (2 * r), 0.5]} renderOrder={19}>
        <spriteMaterial color={ratio > 0.3 ? palette.combat.hp : palette.combat.hpLow} depthTest={false} depthWrite={false} />
      </sprite>
    </group>
  );
}

export function drawEmoji(emoji: string): THREE.CanvasTexture {
  const size = 96;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.font = "72px 'Apple Color Emoji', 'Segoe UI Emoji', 'Noto Color Emoji', sans-serif";
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(emoji, size / 2, size / 2 + 4);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
