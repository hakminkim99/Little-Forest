import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  LOOKS,
  PHASE_FADE_HOURS,
  blendLook,
  createLook,
  dominantPhase,
  duskAmount,
  duskFor,
  hourOf,
  isTimeMode,
  phaseAt,
  phaseWeights,
  weightsFor,
} from './dayNight';

const sum = (w: Record<string, number>) => Object.values(w).reduce((a, b) => a + b, 0);
const luminance = (c: THREE.Color) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;

describe('아침·낮·밤 (업데이트 7-A)', () => {
  it('아침 5~11시, 낮 11~18시, 밤 18시~다음 날 5시', () => {
    expect(phaseAt(4.99)).toBe('night');
    expect(phaseAt(5)).toBe('morning');
    expect(phaseAt(10.9)).toBe('morning');
    expect(phaseAt(11)).toBe('day');
    expect(phaseAt(17.99)).toBe('day');
    expect(phaseAt(18)).toBe('night');
    expect(phaseAt(23.5)).toBe('night');
    expect(phaseAt(0)).toBe('night');
    expect(phaseAt(24 + 7)).toBe('morning');
  });

  it('시간대가 막 시작되면 30분 동안 앞 시간대에서 천천히 바뀐다 (비율 합은 늘 1)', () => {
    for (let h = 0; h < 24; h += 0.05) expect(sum(phaseWeights(h))).toBeCloseTo(1, 6);
    expect(phaseWeights(18)).toEqual({ morning: 0, day: 1, night: 0 });
    const mid = phaseWeights(18 + PHASE_FADE_HOURS / 2);
    expect(mid.night).toBeCloseTo(0.5, 6);
    expect(mid.day).toBeCloseTo(0.5, 6);
    expect(phaseWeights(18 + PHASE_FADE_HOURS)).toEqual({ morning: 0, day: 0, night: 1 });
    expect(phaseWeights(5.1).night).toBeGreaterThan(0);
    expect(phaseWeights(5.1).morning).toBeGreaterThan(0);
    expect(phaseWeights(12)).toEqual({ morning: 0, day: 1, night: 0 });
    // 밤으로 바뀌는 동안 밤 비율은 계속 커지기만 한다
    let prev = -1;
    for (let h = 18; h <= 18 + PHASE_FADE_HOURS; h += 0.02) {
      const n = phaseWeights(h).night;
      expect(n).toBeGreaterThanOrEqual(prev);
      prev = n;
    }
  });

  it('설정으로 고정하면 시계와 상관없이 그 시간대, 자동이면 시계를 따른다', () => {
    expect(weightsFor('night', 12)).toEqual({ morning: 0, day: 0, night: 1 });
    expect(weightsFor('day', 23)).toEqual({ morning: 0, day: 1, night: 0 });
    expect(weightsFor('auto', 23)).toEqual({ morning: 0, day: 0, night: 1 });
    expect(dominantPhase(weightsFor('auto', 18.4))).toBe('night');
    expect(dominantPhase(weightsFor('auto', 18.1))).toBe('day');
    expect(isTimeMode('auto')).toBe(true);
    expect(isTimeMode('evening')).toBe(false);
    expect(isTimeMode(null)).toBe(false);
  });

  it('밤은 하늘·조명이 확실히 어둡고 별·불빛이 켜진다. 낮 모습은 원래 마을 그대로', () => {
    const day = blendLook(createLook(), weightsFor('day', 0));
    const night = blendLook(createLook(), weightsFor('night', 0));
    const morning = blendLook(createLook(), weightsFor('morning', 0));
    expect(luminance(night.skyTop)).toBeLessThan(luminance(day.skyTop) * 0.2);
    expect(luminance(night.fog)).toBeLessThan(luminance(day.fog) * 0.2);
    expect(night.sunIntensity + night.hemiIntensity).toBeLessThan((day.sunIntensity + day.hemiIntensity) * 0.5);
    // 그래도 길·캐릭터를 알아볼 만큼은 밝게
    expect(night.hemiIntensity + night.ambientIntensity).toBeGreaterThan(0.6);
    expect([night.stars, night.glow, day.stars, day.glow, morning.glow]).toEqual([1, 1, 0, 0, 0]);
    expect(day.skyTop.getHexString()).toBe(new THREE.Color(LOOKS.day.skyTop).getHexString());
    expect(day.sunPos.toArray()).toEqual([24, 34, 16]);
    // 아침 해는 동쪽(-x)에서 낮게
    expect(morning.sunPos.y).toBeLessThan(day.sunPos.y);
  });

  it('바뀌는 중간에는 두 모습의 중간', () => {
    const half = blendLook(createLook(), phaseWeights(18 + PHASE_FADE_HOURS / 2));
    expect(half.glow).toBeCloseTo(0.5, 6);
    expect(half.sunIntensity).toBeCloseTo((LOOKS.day.sunIntensity + LOOKS.night.sunIntensity) / 2, 6);
  });

  it('업데이트 16: 자동 모드에서만 해 질 녘(16:30~19:00) 노을빛이 덧칠된다', () => {
    expect(duskAmount(12)).toBe(0);
    expect(duskAmount(16.4)).toBe(0);
    expect(duskAmount(17.6)).toBe(1);
    expect(duskAmount(19.1)).toBe(0);
    expect(duskAmount(17)).toBeGreaterThan(0);
    expect(duskFor('day', 17.6)).toBe(0);
    expect(duskFor('auto', 17.6)).toBe(1);
    const noon = blendLook(createLook(), weightsFor('auto', 17.6));
    const dusk = blendLook(createLook(), weightsFor('auto', 17.6), duskFor('auto', 17.6));
    // 노을: 지평선이 더 붉고, 해 둘레 빛이 가장 진하고, 해가 낮다
    expect(dusk.skyHorizon.r - dusk.skyHorizon.b).toBeGreaterThan(noon.skyHorizon.r - noon.skyHorizon.b);
    expect(dusk.sunGlowStrength).toBe(1);
    expect(dusk.sunPos.y).toBeLessThan(noon.sunPos.y);
  });

  it('업데이트 16: 먼 곳 안개는 아침에 가장 가깝고, 빛 번짐은 밤에 가장 세다', () => {
    const at = (m: 'morning' | 'day' | 'night') => blendLook(createLook(), weightsFor(m, 0));
    expect(at('morning').fogNear).toBeLessThan(at('day').fogNear);
    expect(at('night').bloom).toBeGreaterThan(at('day').bloom);
    for (const m of ['morning', 'day', 'night'] as const) expect(at(m).fogFar).toBeGreaterThan(at(m).fogNear + 50);
  });

  it('시각을 분까지 소수로 바꾼다', () => {
    expect(hourOf(new Date(2026, 11, 14, 18, 30, 0))).toBeCloseTo(18.5, 6);
  });
});
