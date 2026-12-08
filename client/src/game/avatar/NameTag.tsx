import { useEffect, useMemo } from 'react';
import * as THREE from 'three';

interface NameTagProps {
  name: string;
  height: number;
  highlight?: boolean;
  /** 연결이 잠깐 끊김 → 흐리게 + "연결 중…" */
  away?: boolean;
}

const FONT_PX = 30; // 캔버스에 그릴 글자 크기 (고해상도 화면에서도 선명하도록 크게 그림)
const SCREEN_SCALE = 0.00075; // 화면 높이 대비 크기 (거리와 상관없이 같은 크기로 보임)

/**
 * 머리 위 이름표. 글자를 캔버스에 그려 스프라이트로 띄운다.
 * (HTML 오버레이 대신 이 방식을 쓰면 추가 React 루트가 없고, 8명이 있어도 가볍다)
 */
export function NameTag({ name, height, highlight = false, away = false }: NameTagProps) {
  const label = away ? `${name} · 연결 중…` : name;
  const { texture, aspect } = useMemo(() => drawTag(label, highlight), [label, highlight]);
  useEffect(() => () => texture.dispose(), [texture]);

  const h = (FONT_PX + 24) * SCREEN_SCALE;
  return (
    <sprite position={[0, height, 0]} scale={[h * aspect, h, 1]} renderOrder={20}>
      <spriteMaterial map={texture} sizeAttenuation={false} depthTest={false} depthWrite={false} transparent opacity={away ? 0.55 : 1} />
    </sprite>
  );
}

function drawTag(name: string, highlight: boolean): { texture: THREE.CanvasTexture; aspect: number } {
  const ratio = 2;
  const font = `800 ${FONT_PX * ratio}px ui-rounded, 'Apple SD Gothic Neo', 'Malgun Gothic', 'Noto Sans KR', sans-serif`;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d')!;
  ctx.font = font;
  const textW = Math.ceil(ctx.measureText(name).width);
  const padX = 20 * ratio;
  const h = (FONT_PX + 24) * ratio;
  const w = textW + padX * 2;
  canvas.width = w;
  canvas.height = h;

  const border = 4 * ratio;
  ctx.fillStyle = highlight ? '#ffd28f' : '#ffffff';
  roundRect(ctx, 0, 0, w, h, h / 2);
  ctx.fill();
  ctx.fillStyle = highlight ? '#fff3d6' : 'rgba(255, 250, 240, 0.96)';
  roundRect(ctx, border, border, w - border * 2, h - border * 2, (h - border * 2) / 2);
  ctx.fill();

  ctx.font = font;
  ctx.fillStyle = '#6b4f3a';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(name, w / 2, h / 2 + ratio);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return { texture, aspect: w / h };
}

export function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
