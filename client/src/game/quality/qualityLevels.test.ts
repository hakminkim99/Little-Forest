import { describe, expect, it, vi } from 'vitest';
import { applyShadowSize, buildQualityLevels, critterCount, FULL_SHADOW, isLowLevel, loadSavedQuality, QUALITY_STORAGE_KEY, SAVED_QUALITY_TTL_MS, saveQuality, smoothLevel, startAntialias, startLevelFor, TOUCH_MIN_DPR } from './qualityLevels';

const mem = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, v),
  removeItem: (k: string) => void mem.delete(k),
});

describe('느린 기기 화질 자동 낮추기 (업데이트 11)', () => {
  it('해상도를 먼저 낮추고, 그다음 그림자를 줄이고, 마지막엔 그림자를 끈다', () => {
    const levels = buildQualityLevels(2);
    expect(levels.map((l) => l.dpr)).toEqual([2, 1.75, 1.5, 1.25, 1, 1, 1, 1, 0.8]);
    expect(levels.map((l) => l.shadow)).toEqual([2048, 2048, 2048, 2048, 2048, 2048, 1024, 512, 0]);
    // 점점 가벼워지기만 한다
    for (let i = 1; i < levels.length; i++) {
      expect(levels[i].dpr).toBeLessThanOrEqual(levels[i - 1].dpr);
      expect(levels[i].shadow).toBeLessThanOrEqual(levels[i - 1].shadow);
      expect(levels[i].fx).toBeLessThanOrEqual(levels[i - 1].fx);
    }
  });

  it('기기 픽셀 비율에 맞춘다 (최대 2, 1 보다 작으면 1)', () => {
    expect(buildQualityLevels(3)[0].dpr).toBe(2);
    expect(buildQualityLevels(1)[0]).toEqual({ dpr: 1, shadow: FULL_SHADOW, fx: 2 });
    expect(buildQualityLevels(0.5)[0].dpr).toBe(1);
    expect(buildQualityLevels(1.6).map((l) => l.dpr).slice(0, 3)).toEqual([1.6, 1.5, 1.25]);
  });

  it('그림자를 줄인 단계부터 "느린 기기"', () => {
    const levels = buildQualityLevels(2);
    expect(levels.map((_, i) => isLowLevel(levels, i))).toEqual([false, false, false, false, false, false, true, true, true]);
  });

  it('저장한 단계·안티에일리어싱을 다시 읽는다. 이상한 값은 기본값', () => {
    mem.clear();
    expect(loadSavedQuality()).toEqual({ level: 0, antialias: true });
    saveQuality({ level: 5, antialias: false });
    expect(loadSavedQuality()).toEqual({ level: 5, antialias: false });
    mem.set(QUALITY_STORAGE_KEY, '{망가짐');
    expect(loadSavedQuality()).toEqual({ level: 0, antialias: true });
    mem.set(QUALITY_STORAGE_KEY, JSON.stringify({ level: -3 }));
    expect(loadSavedQuality()).toEqual({ level: 0, antialias: true });
  });

  it('업데이트 16: 해상도를 다 낮춘 다음 빛 번짐을 끄고(fx 1), 마지막 단계는 효과를 끈다(fx 0)', () => {
    expect(buildQualityLevels(2).map((l) => l.fx)).toEqual([2, 2, 2, 2, 2, 1, 1, 1, 0]);
    expect(buildQualityLevels(1).map((l) => l.fx)).toEqual([2, 1, 1, 1, 0]);
    expect([critterCount(60, 2), critterCount(60, 1), critterCount(60, 0)]).toEqual([60, 24, 0]);
  });

  it('그림자 크기 적용: 크기가 바뀌면 지도를 버리고, 0 이면 그림자를 끈다', () => {
    const dispose = vi.fn();
    const light = {
      castShadow: true,
      shadow: { mapSize: { x: 2048, y: 2048, set(x: number, y: number) { this.x = x; this.y = y; } }, map: { dispose } as { dispose(): void } | null },
    };
    applyShadowSize(light, 1024, 2048);
    expect([light.castShadow, light.shadow.mapSize.x, light.shadow.map, dispose.mock.calls.length]).toEqual([true, 1024, null, 1]);
    applyShadowSize(light, 2048, 1024); // 실내 조명처럼 최대값이 있으면 그 이상은 키우지 않는다
    expect(light.shadow.mapSize.x).toBe(1024);
    applyShadowSize(light, 0, 2048);
    expect(light.castShadow).toBe(false);
  });
});

describe('업데이트 25-D: 휴대폰 단계표와 저장값 다시 믿기', () => {
  it('휴대폰은 해상도를 1.5 아래로 내리지 않고, 그다음 효과·그림자를 줄인다', () => {
    const levels = buildQualityLevels(3, { touch: true });
    expect(levels.map((l) => l.dpr)).toEqual([2, 1.75, 1.5, 1.5, 1.5, 1.5, 1.5]);
    expect(levels.map((l) => l.shadow)).toEqual([2048, 2048, 2048, 2048, 1024, 512, 0]);
    expect(levels.map((l) => l.fx)).toEqual([2, 2, 2, 1, 1, 1, 0]);
    expect(Math.min(...levels.map((l) => l.dpr))).toBe(TOUCH_MIN_DPR);
    // 기기 최대가 1.5 보다 낮으면 그 값이 하한
    expect(new Set(buildQualityLevels(1, { touch: true }).map((l) => l.dpr))).toEqual(new Set([1]));
    expect(buildQualityLevels(1.25, { touch: true })[0].dpr).toBe(1.25);
  });

  it('컴퓨터 단계표는 예전과 같다', () => {
    expect(buildQualityLevels(2, { touch: false })).toEqual(buildQualityLevels(2));
  });

  it('부드럽게 = 그림자 1024 인 첫 단계', () => {
    expect(buildQualityLevels(2)[smoothLevel(buildQualityLevels(2))]).toEqual({ dpr: 1, shadow: 1024, fx: 1 });
    expect(buildQualityLevels(3, { touch: true })[smoothLevel(buildQualityLevels(3, { touch: true }))]).toEqual({ dpr: 1.5, shadow: 1024, fx: 1 });
  });

  it('저장한 단계보다 한 단계 위에서 시작하고, 하루가 지나면 처음부터. 옛 형식도 읽는다', () => {
    const now = 1_000_000_000;
    expect(startLevelFor({ level: 5, antialias: false, at: now - 1000 }, now, 9)).toBe(4);
    expect(startLevelFor({ level: 0, antialias: true, at: now }, now, 9)).toBe(0);
    expect(startLevelFor({ level: 8, antialias: false, at: now - SAVED_QUALITY_TTL_MS - 1 }, now, 9)).toBe(0);
    expect(startLevelFor({ level: 20, antialias: true }, now, 9)).toBe(7);
    mem.clear();
    mem.set(QUALITY_STORAGE_KEY, JSON.stringify({ level: 3, antialias: false }));
    expect(loadSavedQuality()).toEqual({ level: 3, antialias: false });
    saveQuality({ level: 2, antialias: true, at: now });
    expect(loadSavedQuality()).toEqual({ level: 2, antialias: true, at: now });
  });

  it('꺼진 안티에일리어싱도 다시 켜질 수 있다 (선명하게·하루 지남)', () => {
    const now = 1_000_000_000;
    const off = { level: 7, antialias: false, at: now - 1000 };
    expect(startAntialias(off, 'auto', now)).toBe(false);
    expect(startAntialias(off, 'sharp', now)).toBe(true);
    expect(startAntialias({ ...off, at: now - SAVED_QUALITY_TTL_MS - 1 }, 'auto', now)).toBe(true);
  });
});
