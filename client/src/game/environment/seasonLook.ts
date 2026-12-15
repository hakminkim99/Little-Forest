import * as THREE from 'three';
import type { Season, Weather } from '@little-forest/shared';
import type { SceneLook } from './dayNight';

/**
 * 업데이트 10: 계절 색과 날씨 상태 (화면 모습만 — 서버·DB 와 상관없음).
 *
 * - 계절: 나뭇잎·소나무·잔디 재질의 셰이더가 같은 uniform 을 읽어 원래 색을 계절 색 쪽으로 섞는다
 *   (봄 = 살짝 분홍빛 새순 · 여름 = 짙은 초록 · 가을 = 주황 단풍 · 겨울 = 하얀 눈). 재질을 새로 만들지 않아 가볍다.
 * - 날씨: rain·snow 는 0..1 로 천천히 바뀌는 세기. 비·눈 알갱이(Weather.tsx)와 흐린 하늘(applyOvercast)이 읽는다.
 * DayNightDriver 가 매 프레임 stepSeasonWeather 로 목표 쪽으로 옮긴다.
 */
export type SeasonTintKind = 'leaf' | 'pine' | 'grass';

/** [색, 섞는 정도 0..1] */
type Tint = readonly [string, number];

export const SEASON_TINTS: Record<Season, Record<SeasonTintKind, Tint>> = {
  spring: { leaf: ['#ffc2d6', 0.22], pine: ['#7fcf7a', 0.05], grass: ['#b7e88d', 0.12] },
  summer: { leaf: ['#3e9b4b', 0.18], pine: ['#2f7d47', 0.1], grass: ['#69bd57', 0.14] },
  autumn: { leaf: ['#ec8a3a', 0.62], pine: ['#8a8a3c', 0.12], grass: ['#d9b45d', 0.36] },
  winter: { leaf: ['#f3f6fb', 0.58], pine: ['#f3f6fb', 0.42], grass: ['#f1f4f9', 0.72] },
};

/** 셰이더가 읽는 uniform (rgb = 색(선형), a = 섞는 정도) */
export const seasonUniforms: Record<SeasonTintKind, { value: THREE.Vector4 }> = {
  leaf: { value: new THREE.Vector4(1, 1, 1, 0) },
  pine: { value: new THREE.Vector4(1, 1, 1, 0) },
  grass: { value: new THREE.Vector4(1, 1, 1, 0) },
};

/** 지금 날씨 세기 (0..1) */
export const weatherState = { rain: 0, snow: 0 };
/** 업데이트 16: 지금 계절 (나비·반딧불이가 읽는다) */
export const seasonState: { season: Season } = { season: 'spring' };

/** 비가 오면 하늘이 얼마나 흐려지는지 */
const OVERCAST: Record<Weather, number> = { clear: 0, rain: 0.75, snow: 0.5 };

const tmpColor = new THREE.Color();
const tmpVec = new THREE.Vector4();

function tintTarget(kind: SeasonTintKind, season: Season, out: THREE.Vector4): THREE.Vector4 {
  const [hex, a] = SEASON_TINTS[season][kind];
  tmpColor.set(hex);
  return out.set(tmpColor.r, tmpColor.g, tmpColor.b, a);
}

/**
 * 계절 색·날씨 세기를 목표 쪽으로 옮긴다. instant 면 바로 맞춘다 (첫 프레임).
 * 계절은 약 3초, 날씨는 약 6초에 걸쳐 바뀐다.
 */
export function stepSeasonWeather(season: Season, weather: Weather, dt: number, instant = false): void {
  seasonState.season = season;
  const ks = instant ? 1 : 1 - Math.exp(-Math.min(dt, 0.1) * 1.2);
  for (const kind of ['leaf', 'pine', 'grass'] as const) seasonUniforms[kind].value.lerp(tintTarget(kind, season, tmpVec), ks);
  const kw = instant ? 1 : 1 - Math.exp(-Math.min(dt, 0.1) * 0.6);
  weatherState.rain += ((weather === 'rain' ? 1 : 0) - weatherState.rain) * kw;
  weatherState.snow += ((weather === 'snow' ? 1 : 0) - weatherState.snow) * kw;
}

/** 지금 날씨로 하늘이 흐린 정도 (0..1) */
export function overcastAmount(): number {
  return Math.min(1, weatherState.rain * OVERCAST.rain + weatherState.snow * OVERCAST.snow);
}

const gray = new THREE.Color();
const SKY_KEYS = ['skyTop', 'skyHorizon', 'fog', 'cloudColor'] as const;

/** 흐린 날: 하늘·안개·구름을 회색 쪽으로, 햇빛·별은 약하게 (밤이면 어두운 회색이 된다) */
export function applyOvercast(look: SceneLook, k: number): SceneLook {
  if (k <= 0.001) return look;
  for (const key of SKY_KEYS) {
    const c = look[key];
    const lum = (c.r * 0.3 + c.g * 0.59 + c.b * 0.11) * 0.88;
    gray.setRGB(lum, lum * 1.02, lum * 1.06);
    c.lerp(gray, k * 0.75);
  }
  look.sunIntensity *= 1 - 0.5 * k;
  look.hemiIntensity *= 1 - 0.12 * k;
  look.cloudGlow *= 1 - k;
  look.stars *= 1 - k;
  return look;
}

/**
 * 셰이더에 계절 색 섞기를 넣는다 (onBeforeCompile 안에서 부른다).
 * 인스턴스 색·정점 색이 칠해진 바로 뒤(color_fragment)에서 섞으므로 원래 색의 무늬는 남는다.
 */
export function injectSeasonTint(shader: THREE.WebGLProgramParametersWithUniforms, kind: SeasonTintKind): void {
  shader.uniforms.uSeasonTint = seasonUniforms[kind];
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nuniform vec4 uSeasonTint;')
    .replace('#include <color_fragment>', '#include <color_fragment>\n  diffuseColor.rgb = mix(diffuseColor.rgb, uSeasonTint.rgb, uSeasonTint.a);');
}
