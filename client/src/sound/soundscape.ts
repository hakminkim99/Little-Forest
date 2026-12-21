/**
 * 잔잔한 자연 소리와 효과음 — 소리 파일 없이 WebAudio 로 그때그때 만든다 (복사한 음원 없음).
 * - 바람: 걸러 낸 잡음이 천천히 커졌다 작아졌다
 * - 새소리: 몇 초마다 짧은 지저귐
 * - 물소리: 연못·시냇물에 가까울수록 커진다
 * - 효과음: 줍기, 첨벙, 입질, 물 주기, 대화
 * 브라우저 정책 때문에 사용자가 처음 클릭/키를 누른 뒤에 시작한다. 설정의 soundOn 이 꺼져 있으면 조용히.
 */
import { POND, RIVER } from '@little-forest/shared';

export type Sfx = 'pickup' | 'splash' | 'bite' | 'water' | 'talk' | 'plant' | 'cast' | 'chop' | 'treeFall' | 'coinToss' | 'coinPlop' | 'pickHit' | 'rockBreak' | 'munch' | 'levelUp' | 'dig' | 'treasure' | 'ball' | 'hideTick' | 'hideDing' | 'hideFanfare' | 'bugCatch' | 'portal' | 'enhanceHammer' | 'enhanceSuccess' | 'enhanceFail' | 'magicSword' | 'wishSparkle';

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let waterGain: GainNode | null = null;
let enabled = true;
let started = false;
let birdTimer: ReturnType<typeof setTimeout> | null = null;
let noiseBuffer: AudioBuffer | null = null;

const MASTER_VOLUME = 0.55;

function getNoise(c: AudioContext): AudioBuffer {
  if (noiseBuffer) return noiseBuffer;
  const len = c.sampleRate * 3;
  const buf = c.createBuffer(1, len, c.sampleRate);
  const data = buf.getChannelData(0);
  // 부드러운 갈색 잡음 (바람·물소리에 어울림)
  let last = 0;
  for (let i = 0; i < len; i++) {
    const white = Math.random() * 2 - 1;
    last = (last + 0.02 * white) / 1.02;
    data[i] = last * 3.5;
  }
  noiseBuffer = buf;
  return buf;
}

function loopNoise(c: AudioContext, dest: AudioNode): AudioBufferSourceNode {
  const src = c.createBufferSource();
  src.buffer = getNoise(c);
  src.loop = true;
  src.connect(dest);
  src.start();
  return src;
}

/** 이미 만든 소리 장치 (배경음악이 같이 쓴다 — 새로 만들지 않음). 아직 사용자 동작 전이면 null */
export function getSoundContext(): AudioContext | null {
  return ctx;
}

/** 처음 사용자 동작 때 한 번 부른다 */
export function startSoundscape(): void {
  if (started) {
    void ctx?.resume();
    return;
  }
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return;
  started = true;
  ctx = new AC();
  master = ctx.createGain();
  master.gain.value = enabled ? MASTER_VOLUME : 0;
  master.connect(ctx.destination);

  // 바람: 낮은 대역 잡음 + 아주 느린 크기 변화
  const windFilter = ctx.createBiquadFilter();
  windFilter.type = 'lowpass';
  windFilter.frequency.value = 420;
  const windGain = ctx.createGain();
  windGain.gain.value = 0.05;
  windFilter.connect(windGain).connect(master);
  loopNoise(ctx, windFilter);
  const lfo = ctx.createOscillator();
  lfo.frequency.value = 0.07;
  const lfoDepth = ctx.createGain();
  lfoDepth.gain.value = 0.03;
  lfo.connect(lfoDepth).connect(windGain.gain);
  lfo.start();

  // 물소리: 높은 대역 잡음, 크기는 위치에 따라 (updateListener)
  const waterFilter = ctx.createBiquadFilter();
  waterFilter.type = 'bandpass';
  waterFilter.frequency.value = 1400;
  waterFilter.Q.value = 0.6;
  waterGain = ctx.createGain();
  waterGain.gain.value = 0;
  waterFilter.connect(waterGain).connect(master);
  loopNoise(ctx, waterFilter);

  scheduleBird();
}

function scheduleBird(): void {
  birdTimer = setTimeout(() => {
    // 광산 안에서는 새소리 대신 물방울 소리 (업데이트 3-C)
    if (enabled && ctx?.state === 'running' && !cave) chirp();
    scheduleBird();
  }, 3500 + Math.random() * 7000);
}

/** 광산 동굴 안인지 (업데이트 3-C): 새소리를 멈추고 2~6초마다 물방울 소리 */
let cave = false;
let dripTimer: ReturnType<typeof setTimeout> | null = null;

export function setCaveAmbience(on: boolean): void {
  if (cave === on) return;
  cave = on;
  if (dripTimer) clearTimeout(dripTimer);
  dripTimer = null;
  if (on) scheduleDrip();
}

function scheduleDrip(): void {
  dripTimer = setTimeout(() => {
    if (enabled && ctx?.state === 'running' && cave) drip();
    if (cave) scheduleDrip();
  }, 2000 + Math.random() * 4000);
}

/** 똑… (동굴 천장에서 떨어지는 물방울) */
function drip(): void {
  if (!ctx || !master) return;
  const t = ctx.currentTime;
  const f = 1100 + Math.random() * 500;
  tone(f, f * 1.9, t, 0.07, 0.035, 'sine');
  tone(f * 1.9, f * 1.7, t + 0.06, 0.2, 0.012, 'sine');
}

/** 짧은 새 지저귐 2~4번 */
function chirp(): void {
  if (!ctx || !master) return;
  const base = 2300 + Math.random() * 1400;
  const count = 2 + Math.floor(Math.random() * 3);
  const t0 = ctx.currentTime;
  for (let i = 0; i < count; i++) {
    const t = t0 + i * (0.12 + Math.random() * 0.05);
    tone(base * (1 + Math.random() * 0.15), base * 1.35, t, 0.08, 0.018, 'sine');
  }
}

/** 주파수가 f0 → f1 로 미끄러지는 짧은 소리 */
function tone(f0: number, f1: number, t: number, dur: number, vol: number, type: OscillatorType): void {
  if (!ctx || !master) return;
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(f0, t);
  o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + dur + 0.02);
}

/** 잡음을 짧게 (첨벙, 졸졸) */
function burst(t: number, dur: number, freq: number, vol: number): void {
  if (!ctx || !master) return;
  const src = ctx.createBufferSource();
  src.buffer = getNoise(ctx);
  const f = ctx.createBiquadFilter();
  f.type = 'bandpass';
  f.frequency.setValueAtTime(freq, t);
  f.frequency.exponentialRampToValueAtTime(freq * 0.5, t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(master);
  src.start(t, Math.random() * 2);
  src.stop(t + dur + 0.05);
}

export function playSfx(kind: Sfx): void {
  if (!ctx || !master || !enabled || ctx.state !== 'running') return;
  const t = ctx.currentTime;
  switch (kind) {
    case 'pickup': // 톡! 맑은 두 음
      tone(880, 900, t, 0.12, 0.08, 'triangle');
      tone(1320, 1340, t + 0.09, 0.18, 0.07, 'triangle');
      break;
    case 'splash':
      burst(t, 0.45, 1800, 0.35);
      tone(1046, 1050, t + 0.2, 0.15, 0.06, 'triangle');
      tone(1568, 1570, t + 0.32, 0.25, 0.06, 'triangle');
      break;
    case 'cast':
      tone(600, 300, t, 0.25, 0.03, 'sine');
      burst(t + 0.35, 0.25, 1500, 0.18);
      break;
    case 'bugCatch': // 사락~ 퐁! (업데이트 22-C: 곤충을 살짝 잡아 병에 쏙)
      burst(t, 0.18, 3200, 0.08);
      tone(700, 1100, t + 0.12, 0.12, 0.07, 'sine');
      tone(1400, 1420, t + 0.24, 0.2, 0.06, 'triangle');
      break;
    case 'bite': // 퐁퐁
      tone(520, 380, t, 0.1, 0.09, 'sine');
      tone(520, 380, t + 0.16, 0.1, 0.09, 'sine');
      break;
    case 'water':
      burst(t, 0.9, 2600, 0.12);
      break;
    case 'plant':
      burst(t, 0.18, 500, 0.2);
      burst(t + 0.22, 0.18, 450, 0.18);
      break;
    case 'chop': // 쿵! 나무에 도끼가 박히는 낮은 소리
      tone(170, 70, t, 0.18, 0.16, 'triangle');
      burst(t, 0.12, 900, 0.22);
      break;
    case 'treeFall': // 우지끈… 쿠웅
      burst(t, 0.5, 700, 0.18);
      tone(110, 45, t + 0.35, 0.45, 0.18, 'sine');
      break;
    case 'coinToss': // 휙~ 띵 (동전을 튕겨 던지는 소리)
      burst(t, 0.12, 2400, 0.06);
      tone(1900, 2300, t + 0.02, 0.12, 0.05, 'triangle');
      break;
    case 'coinPlop': // 퐁! + 반짝 (분수에 떨어진 동전)
      tone(520, 180, t, 0.16, 0.12, 'sine');
      burst(t + 0.02, 0.18, 1500, 0.07);
      tone(1760, 1800, t + 0.22, 0.2, 0.04, 'triangle');
      tone(2350, 2400, t + 0.32, 0.25, 0.035, 'triangle');
      break;
    case 'pickHit': // 땅! 곡괭이가 바위에 닿는 소리 (업데이트 3-C)
      tone(2100, 1500, t, 0.09, 0.06, 'triangle');
      burst(t, 0.07, 3200, 0.12);
      break;
    case 'rockBreak': // 와그작 (바위가 부서짐)
      burst(t, 0.35, 900, 0.24);
      burst(t + 0.07, 0.3, 520, 0.2);
      tone(150, 60, t, 0.28, 0.12, 'triangle');
      break;
    case 'munch': // 냠냠 (업데이트 19-A: 반려동물 간식)
      tone(420, 300, t, 0.07, 0.07, 'triangle');
      tone(440, 320, t + 0.13, 0.07, 0.07, 'triangle');
      tone(620, 760, t + 0.3, 0.14, 0.05, 'sine');
      break;
    case 'dig': // 사각사각 (업데이트 19-B: 반려동물이 땅을 판다)
      for (let i = 0; i < 4; i++) burst(t + i * 0.12, 0.09, 1800 + (i % 2) * 500, 0.07);
      break;
    case 'treasure': // 띠링~ 반짝 (보물을 주웠다)
      tone(1047, 1080, t, 0.12, 0.06, 'triangle');
      tone(1319, 1350, t + 0.09, 0.12, 0.06, 'triangle');
      tone(1568, 1600, t + 0.18, 0.12, 0.06, 'triangle');
      tone(2093, 2120, t + 0.28, 0.35, 0.05, 'sine');
      break;
    case 'ball': // 휙~ 통통 (공놀이)
      burst(t, 0.1, 1500, 0.07);
      tone(300, 180, t + 0.8, 0.09, 0.08, 'sine');
      tone(280, 170, t + 1.15, 0.07, 0.05, 'sine');
      break;
    case 'levelUp': // 띠링 (업데이트 19-A: 친밀도 단계가 오름)
      tone(784, 800, t, 0.14, 0.07, 'triangle');
      tone(988, 1000, t + 0.1, 0.14, 0.07, 'triangle');
      tone(1319, 1340, t + 0.2, 0.3, 0.07, 'triangle');
      break;
    // 업데이트 20-C: 숨바꼭질
    case 'hideTick': // 똑 (세는 동안 마지막 몇 초)
      tone(520, 500, t, 0.06, 0.05, 'sine');
      break;
    case 'hideDing': // 찾았다! 띠링
      tone(880, 900, t, 0.12, 0.07, 'triangle');
      tone(1175, 1190, t + 0.1, 0.22, 0.07, 'triangle');
      break;
    case 'hideFanfare': // 한 판 끝! 팡파르
      tone(523, 530, t, 0.14, 0.07, 'triangle');
      tone(659, 665, t + 0.12, 0.14, 0.07, 'triangle');
      tone(784, 790, t + 0.24, 0.14, 0.07, 'triangle');
      tone(1047, 1060, t + 0.36, 0.4, 0.08, 'triangle');
      break;
    // 업데이트 23-C: 포탈로 슝 (위로 올라가는 반짝 소리)
    case 'portal':
      tone(440, 1320, t, 0.45, 0.06, 'sine');
      tone(660, 1760, t + 0.08, 0.4, 0.04, 'triangle');
      break;
    // 업데이트 23-D: 칼 강화
    case 'enhanceHammer': // 땅! (망치가 모루에)
      tone(1900, 1300, t, 0.1, 0.07, 'triangle');
      burst(t, 0.06, 3600, 0.09);
      break;
    case 'enhanceSuccess': // 띠링~
      tone(988, 1000, t, 0.12, 0.07, 'triangle');
      tone(1319, 1330, t + 0.1, 0.14, 0.07, 'triangle');
      tone(1976, 2000, t + 0.22, 0.35, 0.05, 'sine');
      break;
    case 'enhanceFail': // 퐁… (가볍게, 무섭지 않게)
      tone(520, 300, t, 0.22, 0.07, 'sine');
      break;
    case 'wishSparkle': // 업데이트 24-C: 분수가 다이아를 돌려줄 때 — 위로 오르는 반짝반짝
      tone(1175, 1190, t, 0.12, 0.05, 'triangle');
      tone(1568, 1590, t + 0.08, 0.12, 0.05, 'triangle');
      tone(2093, 2120, t + 0.16, 0.14, 0.05, 'triangle');
      tone(2637, 2680, t + 0.24, 0.4, 0.045, 'sine');
      tone(3136, 3200, t + 0.34, 0.45, 0.03, 'sine');
      break;
    case 'magicSword': // 마검 탄생 팡파르 + 반짝
      tone(523, 530, t, 0.14, 0.07, 'triangle');
      tone(659, 665, t + 0.12, 0.14, 0.07, 'triangle');
      tone(784, 790, t + 0.24, 0.14, 0.07, 'triangle');
      tone(1047, 1060, t + 0.36, 0.5, 0.08, 'triangle');
      tone(2093, 2140, t + 0.5, 0.5, 0.04, 'sine');
      tone(2637, 2700, t + 0.62, 0.45, 0.03, 'sine');
      break;
    case 'talk': // 뾰로롱
      tone(660 + Math.random() * 120, 760, t, 0.07, 0.05, 'sine');
      tone(780 + Math.random() * 120, 900, t + 0.07, 0.07, 0.045, 'sine');
      break;
  }
}

/** 내 위치로 물소리 크기 조절 (매 프레임 불러도 가볍다) */
export function updateListener(x: number, z: number): void {
  if (!ctx || !waterGain) return;
  let d = Math.hypot(x - POND.x, z - POND.z) - POND.waterRadius;
  for (const p of RIVER.points) d = Math.min(d, Math.hypot(x - p.x, z - p.z) - RIVER.width / 2);
  const vol = Math.max(0, 1 - d / 9) * 0.09;
  waterGain.gain.setTargetAtTime(vol, ctx.currentTime, 0.5);
}

export function setSoundEnabled(on: boolean): void {
  enabled = on;
  if (ctx && master) master.gain.setTargetAtTime(on ? MASTER_VOLUME : 0, ctx.currentTime, 0.3);
}

export function stopSoundscape(): void {
  if (birdTimer) clearTimeout(birdTimer);
  setCaveAmbience(false);
  birdTimer = null;
  void ctx?.close();
  ctx = null;
  master = null;
  waterGain = null;
  started = false;
}
