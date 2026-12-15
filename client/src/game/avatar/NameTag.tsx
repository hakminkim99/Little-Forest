import { useEffect, useMemo } from 'react';
import * as THREE from 'three';

interface NameTagProps {
  name: string;
  height: number;
  highlight?: boolean;
  /** 연결이 잠깐 끊김 → 흐리게 + "연결 중…" */
  away?: boolean;
  /** 업데이트 10: 이름 위에 작게 쓰는 칭호 ("🌱 새싹 수집가", '' = 없음) */
  title?: string;
}

const FONT_PX = 30; // 캔버스에 그릴 글자 크기 (고해상도 화면에서도 선명하도록 크게 그림)
const SCREEN_SCALE = 0.00075; // 화면 높이 대비 크기 (거리와 상관없이 같은 크기로 보임)

/**
 * 머리 위 이름표. 글자를 캔버스에 그려 스프라이트로 띄운다.
 * (HTML 오버레이 대신 이 방식을 쓰면 추가 React 루트가 없고, 8명이 있어도 가볍다)
 */
export function NameTag({ name, height, highlight = false, away = false, title = '' }: NameTagProps) {
  const label = away ? `${name} · 연결 중…` : name;
  const { texture, aspect, lines } = useMemo(() => drawTag(label, highlight, title), [label, highlight, title]);
  useEffect(() => () => texture.dispose(), [texture]);

  const h = (FONT_PX + 24) * SCREEN_SCALE * (lines === 2 ? TITLE_TAG_RATIO : 1);
  const center = useMemo(() => new THREE.Vector2(0.5, lines === 2 ? 1 / TITLE_TAG_RATIO / 2 : 0.5), [lines]);
  return (
    // 칭호가 있으면 위로 늘어난 만큼 올려서 이름 줄은 같은 높이에 있게
    <sprite position={[0, height, 0]} center={center} scale={[h * aspect, h, 1]} renderOrder={20}>
      <spriteMaterial map={texture} sizeAttenuation={false} depthTest={false} depthWrite={false} transparent opacity={away ? 0.55 : 1} />
    </sprite>
  );
}

/** 칭호 줄이 있을 때 전체 높이 / 이름 줄 높이 */
const TITLE_TAG_RATIO = 1.62;
const TITLE_FONT_PX = 20;

function drawTag(name: string, highlight: boolean, title = ''): { texture: THREE.CanvasTexture; aspect: number; lines: 1 | 2 } {
  const ratio = 2;
  const font = `800 ${FONT_PX * ratio}px ui-rounded, 'Apple SD Gothic Neo', 'Malgun Gothic', 'Noto Sans KR', sans-serif`;
  const titleFont = `800 ${TITLE_FONT_PX * ratio}px ui-rounded, 'Apple SD Gothic Neo', 'Malgun Gothic', 'Noto Sans KR', sans-serif`;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d')!;
  ctx.font = font;
  const nameW = Math.ceil(ctx.measureText(name).width);
  ctx.font = titleFont;
  const titleW = title ? Math.ceil(ctx.measureText(title).width) + 24 * ratio : 0;
  const padX = 20 * ratio;
  const h = (FONT_PX + 24) * ratio;
  const w = Math.max(nameW + padX * 2, titleW);
  const fullH = title ? Math.round(h * TITLE_TAG_RATIO) : h;
  canvas.width = w;
  canvas.height = fullH;
  if (title) {
    // 위쪽: 작은 칭호 리본
    const th = fullH - h - 4 * ratio;
    ctx.fillStyle = 'rgba(255, 236, 196, 0.95)';
    roundRect(ctx, (w - titleW) / 2, 0, titleW, th, th / 2);
    ctx.fill();
    ctx.font = titleFont;
    ctx.fillStyle = '#b8692b';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(title, w / 2, th / 2 + ratio);
    ctx.translate(0, fullH - h);
  }
  // 이름 칸은 가운데에 원래 너비로
  const nameBoxW = nameW + padX * 2;
  ctx.translate((w - nameBoxW) / 2, 0);
  return finishTag(ctx, canvas, name, highlight, nameBoxW, h, ratio, title ? 2 : 1);
}

function finishTag(
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  name: string,
  highlight: boolean,
  w: number,
  h: number,
  ratio: number,
  lines: 1 | 2,
): { texture: THREE.CanvasTexture; aspect: number; lines: 1 | 2 } {
  const font = `800 ${FONT_PX * ratio}px ui-rounded, 'Apple SD Gothic Neo', 'Malgun Gothic', 'Noto Sans KR', sans-serif`;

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
  return { texture, aspect: canvas.width / canvas.height, lines };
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
