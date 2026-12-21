import { create } from 'zustand';

/**
 * 업데이트 11: 느린 기기 화질 자동 낮추기 — 화질 단계표와 저장.
 *
 * 화질은 "단계(level)" 하나로 정한다. 0 이 가장 좋고, 숫자가 클수록 가볍다.
 *  1) 먼저 화면 해상도(픽셀 비율)를 기기 최대값(최대 2)에서 1 까지 조금씩 낮추고
 *  2) 그래도 느리면 그림자 지도를 2048 → 1024 → 512 로 줄이고
 *  3) 마지막 단계는 해상도 0.8 + 그림자 끄기
 *
 * 업데이트 16(빛·색감과 살아 있는 자연): 화면 효과 세기(fx)도 단계마다 정한다.
 *  - fx 2 = 전부 (빛 번짐 + 반딧불이·나비 많이 + 물결 반짝임)
 *  - fx 1 = 빛 번짐 끄기, 반딧불이·나비 줄이기 (해상도를 다 낮춘 뒤 바로 다음 단계부터)
 *  - fx 0 = 반딧불이·나비·물결 반짝임도 끄기 (가장 가벼운 마지막 단계)
 *
 * 안티에일리어싱(계단 현상 줄이기)은 게임 도중에 바꿀 수 없어서(캔버스를 새로 만들어야 함),
 * 지난번 접속에서 그림자까지 낮춰야 했던 기기면 다음 접속부터 끄고 시작한다.
 * 이 기록은 내 브라우저에만 저장한다 (DB 와 상관없음).
 *
 * 업데이트 25-D(휴대폰 화질): 휴대폰(터치 기기)은 해상도를 1.5 아래로 내리지 않고 그림자·효과를 먼저 줄인다.
 * 저장한 단계는 그대로 믿지 않고 한 단계 위에서 시작하며, 하루가 지나면 처음부터. 안티에일리어싱도 다시 켤 기회가 있다.
 */
export interface QualityLevel {
  dpr: number;
  /** 햇빛 그림자 지도 크기 (0 = 그림자 끄기) */
  shadow: number;
  /** 화면 효과 세기: 2 = 전부, 1 = 빛 번짐 끄고 생물 줄이기, 0 = 효과 끄기 */
  fx: FxLevel;
}

export type FxLevel = 0 | 1 | 2;

const DPR_STEPS = [2, 1.75, 1.5, 1.25, 1];
export const FULL_SHADOW = 2048;

/** 업데이트 25-D: 휴대폰(터치 기기)은 해상도를 이보다 낮추지 않는다 (dpr 3 화면에서 1·0.8 은 흐릿하다) */
export const TOUCH_MIN_DPR = 1.5;

/** 기기 최대 픽셀 비율(maxDpr)에 맞춘 단계표 (touch: 휴대폰·태블릿 — 업데이트 25-D) */
export function buildQualityLevels(maxDpr: number, opts: { touch?: boolean } = {}): QualityLevel[] {
  const max = Math.max(1, Math.min(maxDpr || 1, 2));
  if (opts.touch) return buildTouchLevels(max);
  const dprs = DPR_STEPS.filter((d) => d <= max + 0.01);
  if (dprs[0] < max - 0.01) dprs.unshift(max);
  return [
    ...dprs.map((dpr) => ({ dpr, shadow: FULL_SHADOW, fx: 2 as const })),
    // 업데이트 16: 해상도를 다 낮췄는데도 느리면, 그림자보다 먼저 빛 번짐을 끈다
    { dpr: 1, shadow: FULL_SHADOW, fx: 1 },
    { dpr: 1, shadow: 1024, fx: 1 },
    { dpr: 1, shadow: 512, fx: 1 },
    { dpr: 0.8, shadow: 0, fx: 0 },
  ];
}

/**
 * 업데이트 25-D: 휴대폰 단계표 — 해상도는 하한(1.5, 기기 최대가 더 낮으면 그 값)까지만,
 * 그다음은 빛 번짐 끄기 → 그림자 1024 → 512 → 그림자·효과 끄기 (해상도는 그대로).
 */
function buildTouchLevels(max: number): QualityLevel[] {
  const floor = Math.min(TOUCH_MIN_DPR, max);
  const dprs = DPR_STEPS.filter((d) => d <= max + 0.01 && d >= floor - 0.01);
  if (!dprs.length || dprs[0] < max - 0.01) dprs.unshift(max);
  const low = dprs[dprs.length - 1];
  return [
    ...dprs.map((dpr) => ({ dpr, shadow: FULL_SHADOW, fx: 2 as const })),
    { dpr: low, shadow: FULL_SHADOW, fx: 1 },
    { dpr: low, shadow: 1024, fx: 1 },
    { dpr: low, shadow: 512, fx: 1 },
    { dpr: low, shadow: 0, fx: 0 },
  ];
}

/** 업데이트 25-D: "부드럽게" 설정이 시작하는(그리고 그보다 위로 올라가지 않는) 단계 = 그림자 1024 인 첫 단계 */
export function smoothLevel(levels: readonly QualityLevel[]): number {
  const i = levels.findIndex((l) => l.shadow > 0 && l.shadow < FULL_SHADOW);
  return i >= 0 ? i : levels.length - 1;
}

/** 이 단계면 "느린 기기" — 다음 접속부터 안티에일리어싱을 끄고 시작한다 */
export function isLowLevel(levels: readonly QualityLevel[], level: number): boolean {
  return (levels[level]?.shadow ?? FULL_SHADOW) < FULL_SHADOW;
}

export const QUALITY_STORAGE_KEY = 'lf.quality';

export interface SavedQuality {
  /** 지난번에 머문 단계 (다음 접속은 여기서 시작해 기다리는 시간을 줄인다) */
  level: number;
  /** 안티에일리어싱 켜기 */
  antialias: boolean;
  /** 업데이트 25-D: 저장한 시각 (ms). 옛 기록에는 없다 */
  at?: number;
}

/** 업데이트 25-D: 이만큼 지난 기록은 믿지 않고 처음(가장 좋은 단계·안티에일리어싱 켜기)부터 */
export const SAVED_QUALITY_TTL_MS = 24 * 60 * 60 * 1000;

function stale(saved: SavedQuality, now: number): boolean {
  return saved.at !== undefined && now - saved.at > SAVED_QUALITY_TTL_MS;
}

/**
 * 업데이트 25-D: 시작 단계 — 저장한 단계보다 한 단계 위에서 시작해 다시 맞춘다 (잠깐 끊겨 내려간 채로 굳지 않게).
 * 하루가 지난 기록이면 0. 옛 형식(시각 없음)도 한 단계 위.
 */
export function startLevelFor(saved: SavedQuality, now: number, levelCount: number): number {
  if (stale(saved, now)) return 0;
  return Math.max(0, Math.min(saved.level, levelCount - 1) - 1);
}

/** 업데이트 25-D: 이번 접속의 안티에일리어싱 — "선명하게" 면 켜기, 하루 지난 기록이면 다시 켜기 */
export function startAntialias(saved: SavedQuality, mode: QualityMode, now: number): boolean {
  if (mode === 'sharp') return true;
  if (stale(saved, now)) return true;
  return saved.antialias;
}

/** 업데이트 25-D: 화질 설정 — 자동 / 선명하게(자동 낮추기 안 함) / 부드럽게(가벼운 단계, 위로 안 올라감) */
export type QualityMode = 'auto' | 'sharp' | 'smooth';
export const QUALITY_MODES: readonly QualityMode[] = ['auto', 'sharp', 'smooth'];
export function isQualityMode(v: unknown): v is QualityMode {
  return typeof v === 'string' && (QUALITY_MODES as readonly string[]).includes(v);
}

export function loadSavedQuality(): SavedQuality {
  try {
    const raw = globalThis.localStorage?.getItem(QUALITY_STORAGE_KEY);
    if (raw) {
      const v = JSON.parse(raw) as Partial<SavedQuality>;
      const level = typeof v.level === 'number' && Number.isInteger(v.level) && v.level >= 0 && v.level < 20 ? v.level : 0;
      const at = typeof v.at === 'number' && Number.isFinite(v.at) ? { at: v.at } : {};
      return { level, antialias: v.antialias !== false, ...at };
    }
  } catch {
    // 저장이 막혔거나 망가진 값 — 기본값으로
  }
  return { level: 0, antialias: true };
}

export function saveQuality(q: SavedQuality): void {
  try {
    globalThis.localStorage?.setItem(QUALITY_STORAGE_KEY, JSON.stringify(q));
  } catch {
    // 사생활 보호 모드 등 — 이번 접속에서만 적용
  }
}

/** 지금 그림자 크기 (Lighting·실내 조명이 읽는다) */
interface QualityState {
  shadow: number;
  setShadow: (shadow: number) => void;
  /** 업데이트 16: 지금 화면 효과 세기 (빛 번짐·반딧불이·나비·물결 반짝임이 읽는다) */
  fx: FxLevel;
  setFx: (fx: FxLevel) => void;
}

export const useQualityStore = create<QualityState>((set, get) => ({
  shadow: FULL_SHADOW,
  setShadow: (shadow) => {
    if (get().shadow !== shadow) set({ shadow });
  },
  fx: 2,
  setFx: (fx) => {
    if (get().fx !== fx) set({ fx });
  },
}));

/** 효과 세기별 생물 수 (fx 2 = 전부, 1 = 절반쯤, 0 = 없음) */
export function critterCount(full: number, fx: FxLevel): number {
  return fx >= 2 ? full : fx === 1 ? Math.ceil(full * 0.4) : 0;
}

/** 그림자 빛 하나에 지금 그림자 크기를 적용한다 (크기가 바뀌면 그림자 지도를 버려 다음 그리기에서 새 크기로 만든다) */
export function applyShadowSize(light: { castShadow: boolean; shadow: { mapSize: { x: number; y: number; set(x: number, y: number): unknown }; map: { dispose(): void } | null } }, size: number, maxSize: number): void {
  const want = Math.min(size, maxSize);
  light.castShadow = want > 0;
  if (want > 0 && light.shadow.mapSize.x !== want) {
    light.shadow.mapSize.set(want, want);
    light.shadow.map?.dispose();
    light.shadow.map = null;
  }
}
