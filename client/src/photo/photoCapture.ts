import { addAfterEffect } from '@react-three/fiber';
import type * as THREE from 'three';
import { applyFilter, photoFileName, photoSize, type PhotoFilter } from './photoFilters';

/**
 * 업데이트 18: 3D 화면을 사진으로.
 * 캔버스는 그린 뒤 화면에 내보내면 비워진다(preserveDrawingBuffer 를 켜면 늘 느려진다).
 * 그래서 R3F 가 한 프레임을 다 그린 "바로 뒤"(addAfterEffect)에 2D 캔버스로 복사한다 — 빛 번짐까지 그대로 담긴다.
 */
let gl: THREE.WebGLRenderer | null = null;

export function registerPhotoRenderer(renderer: THREE.WebGLRenderer | null): void {
  gl = renderer;
}

export function photoCanvasElement(): HTMLCanvasElement | null {
  return gl?.domElement ?? null;
}

/** 다음 프레임을 그린 직후의 화면을 2D 캔버스로 */
function grabFrame(): Promise<HTMLCanvasElement> {
  return new Promise((resolve, reject) => {
    const renderer = gl;
    if (!renderer) return reject(new Error('no renderer'));
    const timeout = setTimeout(() => {
      stop();
      reject(new Error('timeout'));
    }, 2000);
    const stop = addAfterEffect(() => {
      stop();
      clearTimeout(timeout);
      try {
        const src = renderer.domElement;
        const size = photoSize(src.width, src.height);
        const out = document.createElement('canvas');
        out.width = size.width;
        out.height = size.height;
        const ctx = out.getContext('2d');
        if (!ctx) throw new Error('no 2d');
        ctx.drawImage(src, 0, 0, size.width, size.height);
        resolve(out);
      } catch (e) {
        reject(e);
      }
    });
  });
}

export interface PhotoOptions {
  filter: PhotoFilter;
  /** 아래쪽에 마을 이름·날짜를 적은 흰 액자 */
  frame: boolean;
  caption: string;
  date: Date;
}

/** 사진 찍기 → PNG Blob */
export async function takePhoto(opts: PhotoOptions): Promise<{ blob: Blob; fileName: string }> {
  const shot = await grabFrame();
  const ctx0 = shot.getContext('2d')!;
  if (opts.filter !== 'none') {
    const img = ctx0.getImageData(0, 0, shot.width, shot.height);
    applyFilter(img.data, opts.filter);
    ctx0.putImageData(img, 0, 0);
  }
  const out = opts.frame ? framed(shot, opts.caption) : shot;
  const blob = await new Promise<Blob>((resolve, reject) => out.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob'))), 'image/png'));
  return { blob, fileName: photoFileName(opts.date) };
}

const FONT = `ui-rounded, 'Apple SD Gothic Neo', 'Malgun Gothic', 'Noto Sans KR', sans-serif`;
const BRAND = '🌿 LITTLE FOREST';

/**
 * 폴라로이드처럼: 둘레에 하얀 테두리, 아래에 글.
 * 가로 사진은 한 줄(왼쪽 이름 · 오른쪽 날짜), 세로 사진처럼 좁으면 두 줄로 (글자가 겹치지 않게)
 */
function framed(photo: HTMLCanvasElement, caption: string): HTMLCanvasElement {
  const unit = Math.max(photo.width, photo.height);
  const pad = Math.round(unit * 0.025);
  const fontPx = Math.round(unit * 0.027);
  const smallPx = Math.round(fontPx * 0.85);
  // 한 줄에 들어가는지 먼저 재 본다
  const probe = document.createElement('canvas').getContext('2d')!;
  probe.font = `700 ${fontPx}px ${FONT}`;
  const brandW = probe.measureText(BRAND).width;
  probe.font = `600 ${smallPx}px ${FONT}`;
  const captionW = probe.measureText(caption).width;
  const oneLine = brandW + captionW + fontPx * 1.5 <= photo.width;
  const bottom = oneLine ? Math.round(unit * 0.075) : Math.round(unit * 0.11);

  const out = document.createElement('canvas');
  out.width = photo.width + pad * 2;
  out.height = photo.height + pad + bottom;
  const ctx = out.getContext('2d')!;
  ctx.fillStyle = '#fffaf0';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(photo, pad, pad);
  ctx.strokeStyle = 'rgba(107, 79, 58, 0.18)';
  ctx.lineWidth = Math.max(1, Math.round(unit / 900));
  ctx.strokeRect(pad, pad, photo.width, photo.height);
  ctx.textBaseline = 'middle';
  const top = photo.height + pad;
  if (oneLine) {
    ctx.font = `700 ${fontPx}px ${FONT}`;
    ctx.fillStyle = '#6b4f3a';
    ctx.textAlign = 'left';
    ctx.fillText(BRAND, pad, top + bottom / 2);
    ctx.font = `600 ${smallPx}px ${FONT}`;
    ctx.fillStyle = '#9a7a60';
    ctx.textAlign = 'right';
    ctx.fillText(caption, out.width - pad, top + bottom / 2);
  } else {
    ctx.textAlign = 'center';
    ctx.font = `700 ${fontPx}px ${FONT}`;
    ctx.fillStyle = '#6b4f3a';
    ctx.fillText(BRAND, out.width / 2, top + bottom * 0.36);
    // 날짜 줄이 그래도 길면 글자를 줄인다
    const fit = Math.min(1, (photo.width - pad) / Math.max(captionW, 1));
    ctx.font = `600 ${Math.max(10, Math.floor(smallPx * fit))}px ${FONT}`;
    ctx.fillStyle = '#9a7a60';
    ctx.fillText(caption, out.width / 2, top + bottom * 0.7);
  }
  return out;
}
