/**
 * 업데이트 18: 사진 찍기 모드의 필터.
 * - 화면 미리 보기: 캔버스에 CSS filter (빠르고, 휴대폰 사파리에서도 된다)
 * - 저장할 사진: 같은 느낌을 픽셀 계산으로 (사파리의 2D 캔버스는 ctx.filter 를 지원하지 않는 버전이 있다)
 */
export const PHOTO_FILTERS = ['none', 'warm', 'cool', 'mono', 'film'] as const;
export type PhotoFilter = (typeof PHOTO_FILTERS)[number];

export const PHOTO_FILTER_INFO: Record<PhotoFilter, { name: string; emoji: string; css: string }> = {
  none: { name: '기본', emoji: '🌿', css: '' },
  warm: { name: '따뜻하게', emoji: '🌅', css: 'sepia(0.22) saturate(1.25) brightness(1.04)' },
  cool: { name: '시원하게', emoji: '🌊', css: 'saturate(1.1) hue-rotate(-12deg) brightness(1.03)' },
  mono: { name: '흑백', emoji: '🖤', css: 'grayscale(1) contrast(1.08)' },
  film: { name: '옛날 사진', emoji: '🎞️', css: 'sepia(0.6) contrast(0.92) brightness(1.06) saturate(0.85)' },
};

export function isPhotoFilter(v: unknown): v is PhotoFilter {
  return typeof v === 'string' && (PHOTO_FILTERS as readonly string[]).includes(v);
}

const clamp = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v);

/** 픽셀 하나 (r, g, b: 0~255) → 필터를 입힌 색. 테스트할 수 있게 따로 둔다 */
export function filterPixel(filter: PhotoFilter, r: number, g: number, b: number): [number, number, number] {
  switch (filter) {
    case 'none':
      return [r, g, b];
    case 'warm':
      return [clamp(r * 1.08 + 10), clamp(g * 1.02 + 4), clamp(b * 0.88)];
    case 'cool':
      return [clamp(r * 0.92), clamp(g * 1.01 + 2), clamp(b * 1.1 + 10)];
    case 'mono': {
      const y = 0.299 * r + 0.587 * g + 0.114 * b;
      const c = clamp((y - 128) * 1.08 + 128);
      return [c, c, c];
    }
    case 'film': {
      const sr = 0.393 * r + 0.769 * g + 0.189 * b;
      const sg = 0.349 * r + 0.686 * g + 0.168 * b;
      const sb = 0.272 * r + 0.534 * g + 0.131 * b;
      // 원래 색 40% + 세피아 60%, 대비를 조금 낮추고 밝게
      const mix = (o: number, s: number) => clamp(((o * 0.4 + s * 0.6 - 128) * 0.9 + 128) * 1.04);
      return [mix(r, sr), mix(g, sg), mix(b, sb)];
    }
  }
}

/** 이미지 데이터 전체에 필터 (제자리에서 바꾼다) */
export function applyFilter(data: Uint8ClampedArray, filter: PhotoFilter): void {
  if (filter === 'none') return;
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b] = filterPixel(filter, data[i], data[i + 1], data[i + 2]);
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
  }
}

/** 저장할 사진 크기: 긴 쪽을 maxSide 이하로 (비율 유지) */
export function photoSize(width: number, height: number, maxSide = 2048): { width: number; height: number } {
  const scale = Math.min(1, maxSide / Math.max(width, height, 1));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** 사진 파일 이름: little-forest-2026-12-15-1530.png (내 기기 시각) */
export function photoFileName(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `little-forest-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.png`;
}
