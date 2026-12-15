import { describe, expect, it } from 'vitest';
import { PHOTO_FILTERS, PHOTO_FILTER_INFO, applyFilter, filterPixel, isPhotoFilter, photoFileName, photoSize } from './photoFilters';

describe('업데이트 18: 사진 필터', () => {
  it('기본은 그대로, 흑백은 회색, 모든 값은 0~255', () => {
    expect(filterPixel('none', 10, 20, 30)).toEqual([10, 20, 30]);
    const [r, g, b] = filterPixel('mono', 200, 40, 90);
    expect(r).toBe(g);
    expect(g).toBe(b);
    for (const f of PHOTO_FILTERS) {
      const samples: [number, number, number][] = [
        [0, 0, 0],
        [255, 255, 255],
        [255, 0, 128],
      ];
      for (const [r0, g0, b0] of samples) {
        for (const v of filterPixel(f, r0, g0, b0)) {
          expect(v).toBeGreaterThanOrEqual(0);
          expect(v).toBeLessThanOrEqual(255);
        }
      }
    }
  });

  it('따뜻하게는 빨강을 올리고 파랑을 내린다, 시원하게는 반대', () => {
    const [wr, , wb] = filterPixel('warm', 100, 100, 100);
    expect(wr).toBeGreaterThan(100);
    expect(wb).toBeLessThan(100);
    const [cr, , cb] = filterPixel('cool', 100, 100, 100);
    expect(cr).toBeLessThan(100);
    expect(cb).toBeGreaterThan(100);
  });

  it('이미지 데이터 전체에 (투명도는 그대로)', () => {
    const data = new Uint8ClampedArray([200, 40, 90, 77, 10, 20, 30, 255]);
    applyFilter(data, 'mono');
    expect(data[0]).toBe(data[1]);
    expect(data[3]).toBe(77);
    expect(data[7]).toBe(255);
  });

  it('사진 크기·파일 이름', () => {
    expect(photoSize(1000, 500)).toEqual({ width: 1000, height: 500 });
    expect(photoSize(4096, 2048)).toEqual({ width: 2048, height: 1024 });
    expect(photoFileName(new Date(2026, 11, 15, 9, 5, 7))).toBe('little-forest-2026-12-15-090507.png');
    expect(isPhotoFilter('film')).toBe(true);
    expect(isPhotoFilter('x')).toBe(false);
    for (const f of PHOTO_FILTERS) expect(PHOTO_FILTER_INFO[f].name).toBeTruthy();
  });
});
