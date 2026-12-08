import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { roundRect } from './NameTag';

const FONT_PX = 26;
const SCREEN_SCALE = 0.00075; // 이름표와 같은 비율 (거리와 상관없이 같은 크기)
const MAX_LINE_PX = 300; // 한 줄 최대 너비 (캔버스 기준, 배율 제외)
const MAX_LINES = 3;

/**
 * 머리 위 채팅 말풍선. 이름표 바로 위에 아래쪽을 맞춰 띄우고, until 이 지나면 작아지며 사라진다.
 * 메시지는 서버가 이미 정리(제어 문자 제거·길이 제한)한 글자만 들어온다.
 */
export function ChatBubble({ text, until, height }: { text: string; until: number; height: number }) {
  const { texture, aspect, lines } = useMemo(() => drawChat(text), [text]);
  useEffect(() => () => texture.dispose(), [texture]);
  const sprite = useRef<THREE.Sprite>(null);
  const age = useRef(0);
  useEffect(() => {
    age.current = 0;
  }, [text, until]);

  const h = (FONT_PX * 1.3 * lines + 30) * SCREEN_SCALE;
  useFrame((_, dt) => {
    const s = sprite.current;
    if (!s) return;
    age.current += dt;
    const left = until - Date.now();
    const grow = Math.min(1, age.current / 0.15);
    const shrink = Math.max(0, Math.min(1, left / 250));
    const k = Math.min(grow, shrink);
    s.visible = k > 0;
    s.scale.set(h * aspect * k, h * k, 1);
  });

  return (
    <sprite ref={sprite} position={[0, height + 0.16, 0]} center={[0.5, 0]} scale={[0.0001, 0.0001, 1]} renderOrder={22}>
      <spriteMaterial map={texture} sizeAttenuation={false} depthTest={false} depthWrite={false} transparent />
    </sprite>
  );
}

function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  let line = '';
  // 한글은 띄어쓰기 없이도 길 수 있어서 글자 단위로 자른다
  for (const ch of Array.from(text)) {
    const next = line + ch;
    if (ctx.measureText(next).width > maxWidth && line) {
      lines.push(line);
      line = ch.trimStart();
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  if (lines.length > MAX_LINES) {
    const kept = lines.slice(0, MAX_LINES);
    kept[MAX_LINES - 1] = kept[MAX_LINES - 1].slice(0, -1) + '…';
    return kept;
  }
  return lines;
}

function drawChat(text: string): { texture: THREE.CanvasTexture; aspect: number; lines: number } {
  const ratio = 2;
  const font = `700 ${FONT_PX * ratio}px ui-rounded, 'Apple SD Gothic Neo', 'Malgun Gothic', 'Noto Sans KR', sans-serif`;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d')!;
  ctx.font = font;
  const lines = wrap(ctx, text, MAX_LINE_PX * ratio);
  const lineH = FONT_PX * 1.3 * ratio;
  const padX = 16 * ratio;
  const padY = 9 * ratio;
  const tail = 12 * ratio;
  const textW = Math.max(...lines.map((l) => ctx.measureText(l).width));
  const w = Math.ceil(textW + padX * 2);
  const boxH = Math.ceil(lineH * lines.length + padY * 2);
  const h = boxH + tail;
  canvas.width = w;
  canvas.height = h;

  const border = 3 * ratio;
  ctx.fillStyle = '#c9a27c';
  roundRect(ctx, 0, 0, w, boxH, 18 * ratio);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(w / 2 - tail, boxH - 2);
  ctx.lineTo(w / 2, h);
  ctx.lineTo(w / 2 + tail, boxH - 2);
  ctx.fill();
  ctx.fillStyle = '#fffdf6';
  roundRect(ctx, border, border, w - border * 2, boxH - border * 2, 16 * ratio);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(w / 2 - tail + border * 1.6, boxH - border - 1);
  ctx.lineTo(w / 2, h - border * 2.2);
  ctx.lineTo(w / 2 + tail - border * 1.6, boxH - border - 1);
  ctx.fill();

  ctx.font = font;
  ctx.fillStyle = '#5a4332';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  lines.forEach((l, i) => ctx.fillText(l, w / 2, padY + lineH * (i + 0.5) + ratio));

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return { texture, aspect: w / h, lines: lines.length };
}
