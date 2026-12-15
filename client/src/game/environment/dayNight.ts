import * as THREE from 'three';
import { palette } from '../theme/palette';

/**
 * 업데이트 7-A: 아침·낮·밤.
 * 기준은 내 컴퓨터 시계 (주민 인사말과 같은 기준). 서버·DB 와는 상관없고, 화면 모습만 바뀐다.
 *  - 🌅 아침 5~11시 / ☀️ 낮 11~18시 / 🌙 밤 18시~다음 날 5시
 *  - 시간대가 시작되고 30분 동안 앞 시간대에서 천천히 바뀐다 (갑자기 깜깜해지지 않게)
 */
export const DAY_PHASES = ['morning', 'day', 'night'] as const;
export type DayPhase = (typeof DAY_PHASES)[number];

export const PHASE_START: Record<DayPhase, number> = { morning: 5, day: 11, night: 18 };
/** 앞 시간대에서 바뀌는 데 걸리는 시간 (시간 단위) */
export const PHASE_FADE_HOURS = 0.5;

export const PHASE_INFO: Record<DayPhase, { emoji: string; name: string }> = {
  morning: { emoji: '🌅', name: '아침' },
  day: { emoji: '☀️', name: '낮' },
  night: { emoji: '🌙', name: '밤' },
};

const PREV: Record<DayPhase, DayPhase> = { morning: 'night', day: 'morning', night: 'day' };

/** 0~24 (소수점 = 분) 로 바꾼 시각 */
export function hourOf(date: Date): number {
  return date.getHours() + date.getMinutes() / 60 + date.getSeconds() / 3600;
}

export function phaseAt(hour: number): DayPhase {
  const h = ((hour % 24) + 24) % 24;
  if (h >= PHASE_START.morning && h < PHASE_START.day) return 'morning';
  if (h >= PHASE_START.day && h < PHASE_START.night) return 'day';
  return 'night';
}

/** 시간대마다 얼마나 섞였는지 (합 = 1). 시간대가 막 시작됐을 때만 두 시간대가 섞인다 */
export function phaseWeights(hour: number): Record<DayPhase, number> {
  const h = ((hour % 24) + 24) % 24;
  const phase = phaseAt(h);
  const elapsed = (((h - PHASE_START[phase]) % 24) + 24) % 24;
  const w: Record<DayPhase, number> = { morning: 0, day: 0, night: 0 };
  if (elapsed >= PHASE_FADE_HOURS) {
    w[phase] = 1;
    return w;
  }
  const x = elapsed / PHASE_FADE_HOURS;
  const t = x * x * (3 - 2 * x); // 부드럽게
  w[phase] = t;
  w[PREV[phase]] = 1 - t;
  return w;
}

/** 고정한 시간대면 그 시간대만, 자동이면 시계를 따른다 */
export function weightsFor(mode: TimeMode, hour: number): Record<DayPhase, number> {
  if (mode === 'auto') return phaseWeights(hour);
  return { morning: 0, day: 0, night: 0, [mode]: 1 };
}

export type TimeMode = 'auto' | DayPhase;
export const TIME_MODES: readonly TimeMode[] = ['auto', ...DAY_PHASES];
export function isTimeMode(v: unknown): v is TimeMode {
  return typeof v === 'string' && (TIME_MODES as readonly string[]).includes(v);
}

/** 가장 많이 섞인 시간대 (음악·안내용) */
export function dominantPhase(w: Record<DayPhase, number>): DayPhase {
  return DAY_PHASES.reduce((best, p) => (w[p] > w[best] ? p : best), DAY_PHASES[0]);
}

// ───────────── 시간대별 모습 ─────────────

export interface SceneLook {
  skyTop: THREE.Color;
  skyHorizon: THREE.Color;
  fog: THREE.Color;
  sunColor: THREE.Color;
  sunIntensity: number;
  /** 해(밤에는 달빛)가 비추는 방향 (빛의 위치) */
  sunPos: THREE.Vector3;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemiIntensity: number;
  ambientIntensity: number;
  cloudColor: THREE.Color;
  cloudGlow: number;
  /** 별·달이 보이는 정도 0..1 */
  stars: number;
  /** 가로등·창문 불빛 0..1 */
  glow: number;
  /** 업데이트 16: 해(달) 쪽 하늘에 번지는 빛 색과 세기 */
  sunGlow: THREE.Color;
  sunGlowStrength: number;
  /** 업데이트 16: 먼 곳 안개가 시작·끝나는 거리 (m) */
  fogNear: number;
  fogFar: number;
  /** 업데이트 16: 밝은 곳에서 빛이 번지는 세기 (빛 번짐 효과가 켜진 기기에서만) */
  bloom: number;
}

interface LookDef {
  skyTop: string;
  skyHorizon: string;
  fog: string;
  sunColor: string;
  sunIntensity: number;
  sunPos: [number, number, number];
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  ambientIntensity: number;
  cloudColor: string;
  cloudGlow: number;
  stars: number;
  glow: number;
  sunGlow: string;
  sunGlowStrength: number;
  fogNear: number;
  fogFar: number;
  bloom: number;
}

export const LOOKS: Record<DayPhase, LookDef> = {
  // 맑은 하늘에 분홍빛 지평선, 낮고 노르스름한 아침 햇살 (동쪽에서)
  morning: {
    skyTop: '#a3d8f2',
    skyHorizon: '#ffd9cc',
    fog: '#f8e2da',
    sunColor: '#ffe0b0',
    sunIntensity: 2.05,
    sunPos: [-30, 22, 20],
    hemiSky: '#fff0e8',
    hemiGround: '#b8daa0',
    hemiIntensity: 1.15,
    ambientIntensity: 0.22,
    cloudColor: '#fff4ef',
    cloudGlow: 0.3,
    stars: 0,
    glow: 0,
    // 아침: 옅은 물안개, 동쪽 하늘이 살구빛으로 번진다
    sunGlow: '#ffd1a8',
    sunGlowStrength: 0.55,
    fogNear: 24,
    fogFar: 115,
    bloom: 0.32,
  },
  // 지금까지의 "따뜻한 오후" 그대로
  day: {
    skyTop: palette.skyTop,
    skyHorizon: palette.skyHorizon,
    fog: palette.fog,
    sunColor: palette.sun,
    sunIntensity: 2.3,
    sunPos: [24, 34, 16],
    hemiSky: palette.hemiSky,
    hemiGround: palette.hemiGround,
    hemiIntensity: 1.25,
    ambientIntensity: 0.2,
    cloudColor: palette.cloud,
    cloudGlow: 0.25,
    stars: 0,
    glow: 0,
    sunGlow: '#fff4dc',
    sunGlowStrength: 0.35,
    fogNear: 34,
    fogFar: 140,
    bloom: 0.22,
  },
  // 짙은 남색 하늘, 푸르스름한 달빛. 길·캐릭터는 알아볼 수 있을 만큼은 밝게
  night: {
    skyTop: '#0c1530',
    skyHorizon: '#2a3463',
    fog: '#1d2546',
    sunColor: '#b7c6ff',
    sunIntensity: 0.75,
    sunPos: [-22, 40, -20],
    hemiSky: '#7d90cc',
    hemiGround: '#33463e',
    hemiIntensity: 0.7,
    ambientIntensity: 0.2,
    cloudColor: '#56608a',
    cloudGlow: 0.05,
    stars: 1,
    glow: 1,
    // 밤: 달 쪽 하늘이 푸르스름하게 밝고, 불빛·반딧불이가 더 많이 번진다
    sunGlow: '#7d8fd6',
    sunGlowStrength: 0.4,
    fogNear: 26,
    fogFar: 120,
    bloom: 0.75,
  },
};

/**
 * 업데이트 16: 노을. 시간대(아침·낮·밤)를 새로 만들지 않고, 자동 모드일 때 해 질 녘(16:30~19:00)에만
 * 위 모습 위에 노을빛을 덧칠한다 (음악·안내 문구는 그대로).
 */
export const DUSK_LOOK: LookDef = {
  skyTop: '#6f8fd0',
  skyHorizon: '#ffb07a',
  fog: '#f2b9a0',
  sunColor: '#ffb070',
  sunIntensity: 1.7,
  sunPos: [18, 13, -34],
  hemiSky: '#ffd6bf',
  hemiGround: '#a7b98a',
  hemiIntensity: 1.05,
  ambientIntensity: 0.2,
  cloudColor: '#ffc2a6',
  cloudGlow: 0.45,
  stars: 0,
  glow: 0.35,
  sunGlow: '#ff9a5c',
  sunGlowStrength: 1,
  fogNear: 26,
  fogFar: 120,
  bloom: 0.45,
};

/** 해 질 녘 노을이 얼마나 짙은지 0..1 (16:30 부터 짙어져 17:30~18:00 가장 짙고, 19:00 에 사라진다) */
export function duskAmount(hour: number): number {
  const h = ((hour % 24) + 24) % 24;
  const smooth = (a: number, b: number, x: number) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  return smooth(16.5, 17.5, h) * (1 - smooth(18, 19, h));
}

/** 고정한 시간대면 노을 없음 (고른 모습 그대로), 자동이면 시계를 따른다 */
export function duskFor(mode: TimeMode, hour: number): number {
  return mode === 'auto' ? duskAmount(hour) : 0;
}

export function createLook(): SceneLook {
  return {
    skyTop: new THREE.Color(),
    skyHorizon: new THREE.Color(),
    fog: new THREE.Color(),
    sunColor: new THREE.Color(),
    sunIntensity: 0,
    sunPos: new THREE.Vector3(),
    hemiSky: new THREE.Color(),
    hemiGround: new THREE.Color(),
    hemiIntensity: 0,
    ambientIntensity: 0,
    cloudColor: new THREE.Color(),
    cloudGlow: 0,
    stars: 0,
    glow: 0,
    sunGlow: new THREE.Color(),
    sunGlowStrength: 0,
    fogNear: 0,
    fogFar: 0,
    bloom: 0,
  };
}

const tmp = new THREE.Color();
const COLOR_KEYS = ['skyTop', 'skyHorizon', 'fog', 'sunColor', 'hemiSky', 'hemiGround', 'cloudColor', 'sunGlow'] as const;
const NUMBER_KEYS = ['sunIntensity', 'hemiIntensity', 'ambientIntensity', 'cloudGlow', 'stars', 'glow', 'sunGlowStrength', 'fogNear', 'fogFar', 'bloom'] as const;

/** 시간대 비율대로 섞은 모습을 out 에 적는다. dusk(0..1)만큼 노을빛을 덧칠한다 */
export function blendLook(out: SceneLook, w: Record<DayPhase, number>, dusk = 0): SceneLook {
  for (const k of COLOR_KEYS) out[k].setRGB(0, 0, 0);
  for (const k of NUMBER_KEYS) out[k] = 0;
  out.sunPos.set(0, 0, 0);
  for (const p of DAY_PHASES) {
    const f = w[p];
    if (!f) continue;
    const d = LOOKS[p];
    for (const k of COLOR_KEYS) {
      tmp.set(d[k]);
      out[k].r += tmp.r * f;
      out[k].g += tmp.g * f;
      out[k].b += tmp.b * f;
    }
    for (const k of NUMBER_KEYS) out[k] += d[k] * f;
    out.sunPos.x += d.sunPos[0] * f;
    out.sunPos.y += d.sunPos[1] * f;
    out.sunPos.z += d.sunPos[2] * f;
  }
  if (dusk > 0) {
    const d = DUSK_LOOK;
    for (const k of COLOR_KEYS) out[k].lerp(tmp.set(d[k]), dusk);
    for (const k of NUMBER_KEYS) out[k] += (d[k] - out[k]) * dusk;
    out.sunPos.x += (d.sunPos[0] - out.sunPos.x) * dusk;
    out.sunPos.y += (d.sunPos[1] - out.sunPos.y) * dusk;
    out.sunPos.z += (d.sunPos[2] - out.sunPos.z) * dusk;
  }
  return out;
}

/** a 를 b 쪽으로 t 만큼 (0..1) 옮긴다. 시간대를 손으로 바꿨을 때 부드럽게 바뀌게 */
export function approachLook(a: SceneLook, b: SceneLook, t: number): SceneLook {
  for (const k of COLOR_KEYS) a[k].lerp(b[k], t);
  for (const k of NUMBER_KEYS) a[k] += (b[k] - a[k]) * t;
  a.sunPos.lerp(b.sunPos, t);
  return a;
}

export function copyLook(a: SceneLook, b: SceneLook): SceneLook {
  return approachLook(a, b, 1);
}

/**
 * 지금 화면에 쓰는 모습 (매 프레임 DayNightDriver 가 적고, 조명·하늘·구름·별이 읽는다).
 * 처음에는 낮 모습 — 드라이버가 첫 프레임에 바로 맞춘다.
 */
export const sceneLook: SceneLook = blendLook(createLook(), { morning: 0, day: 1, night: 0 });
