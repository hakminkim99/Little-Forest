/**
 * 배경음악 (업데이트 5단계) — 음원 파일 없이 WebAudio 로 합성하는 오리지널 곡.
 *
 * 곡: "작은 숲의 오후" — F 장조, 4/4, 72 BPM, 16마디(64박 ≈ 53초)를 자연스럽게 반복.
 *  - A(1~8마디): 부드러운 피아노가 노래하는 주제 (반복할 때마다 피아노 ↔ 칼림바로 번갈아)
 *  - B(9~16마디): 칼림바가 조금 높게 대답, 마림바가 살랑이는 분산화음
 *  - 따뜻한 패드가 화음을, 은은한 저음이 바닥을, 작은 벨이 몇 마디마다 반짝
 *  - 마지막 마디는 C7sus4 → 처음 F 로 풀리며 이어져 반복 이음매가 매끄럽다
 *
 * 재생: AudioContext.currentTime 기준으로 음표를 미리(약 0.6초) 예약한다.
 *  - 타이머는 하나(setInterval)만 쓰고, 시각은 "곡 시작 시각 + 박 위치"로 매번 계산 → 오래 반복해도 밀리지 않음
 *  - 음표가 끝나면 노드를 연결 해제 (메모리 누수 없음)
 *  - 음악 전용 볼륨(버스) → 부드럽게 깎는 컴프레서 → 출력 (자연 소리·효과음 볼륨과 따로)
 * AudioContext 는 soundscape.ts 가 만든 것 하나를 같이 쓴다.
 */
import { DEFAULT_MUSIC_VOLUME, clampMusicVolume } from '@little-forest/shared';
import { getSoundContext } from './soundscape';

// ───────────── 곡 ─────────────

export const MUSIC_BPM = 72;
export const MUSIC_BEATS_PER_BAR = 4;
export const MUSIC_BARS = 16;
export const MUSIC_LOOP_BEATS = MUSIC_BARS * MUSIC_BEATS_PER_BAR;
const SPB = 60 / MUSIC_BPM; // 한 박의 초
/** 한 바퀴 길이 (초) */
export const MUSIC_LOOP_SECONDS = MUSIC_LOOP_BEATS * SPB;

export type Instrument = 'piano' | 'kalimba' | 'marimba' | 'bell' | 'pad' | 'bass';
export interface MusicNote {
  /** 곡 안의 박 위치 (0..64) */
  beat: number;
  /** MIDI 음 번호 (60 = 가운데 도) */
  midi: number;
  /** 길이 (박) */
  dur: number;
  inst: Instrument;
  /** 세기 0..1 */
  vel: number;
  /** A 부분 주제 — 반복마다 피아노/칼림바를 번갈아 쓴다 */
  theme?: boolean;
}

// 음 이름 → MIDI
const N: Record<string, number> = {
  F2: 41, G2: 43, A2: 45, Bb2: 46, C3: 48, D3: 50, E3: 52, F3: 53, G3: 55, A3: 57, Bb3: 58,
  C4: 60, D4: 62, E4: 64, F4: 65, G4: 67, A4: 69, Bb4: 70, C5: 72, D5: 74, E5: 76, F5: 77, G5: 79, A5: 81, C6: 84, D6: 86, E6: 88, F6: 89,
};

/** 마디별 화음: [패드 음들, 저음 근음, 저음 5음, 마림바 분산화음] */
const CHORDS: [string[], string, string, string[]][] = [
  [['F3', 'A3', 'C4'], 'F2', 'C3', ['F4', 'A4', 'C5', 'A4']], //  1 F
  [['E3', 'A3', 'C4'], 'A2', 'E3', ['E4', 'A4', 'C5', 'G4']], //  2 Am7
  [['D3', 'F3', 'A3'], 'Bb2', 'F3', ['D4', 'F4', 'A4', 'F4']], //  3 Bbmaj7
  [['E3', 'G3', 'C4'], 'C3', 'G2', ['E4', 'G4', 'C5', 'G4']], //  4 C
  [['F3', 'A3', 'C4'], 'F2', 'C3', ['F4', 'A4', 'C5', 'A4']], //  5 F
  [['F3', 'A3', 'C4'], 'D3', 'A2', ['D4', 'F4', 'A4', 'C5']], //  6 Dm7
  [['F3', 'Bb3', 'D4'], 'G2', 'D3', ['G4', 'Bb4', 'D5', 'Bb4']], //  7 Gm7
  [['E3', 'Bb3', 'C4'], 'C3', 'G2', ['E4', 'G4', 'Bb4', 'G4']], //  8 C7
  [['D3', 'F3', 'A3'], 'Bb2', 'F3', ['D4', 'F4', 'A4', 'F4']], //  9 Bbmaj7
  [['E3', 'G3', 'C4'], 'C3', 'G2', ['E4', 'G4', 'C5', 'G4']], // 10 C
  [['E3', 'G3', 'C4'], 'A2', 'E3', ['E4', 'A4', 'C5', 'A4']], // 11 Am7
  [['F3', 'A3', 'C4'], 'D3', 'A2', ['F4', 'A4', 'D5', 'A4']], // 12 Dm7
  [['F3', 'Bb3', 'D4'], 'G2', 'D3', ['G4', 'Bb4', 'D5', 'Bb4']], // 13 Gm7
  [['E3', 'G3', 'C4'], 'C3', 'G2', ['E4', 'G4', 'C5', 'E5']], // 14 C
  [['E3', 'A3', 'C4'], 'F2', 'C3', ['F4', 'A4', 'C5', 'E5']], // 15 Fmaj7
  [['F3', 'Bb3', 'C4'], 'C3', 'G2', ['F4', 'G4', 'Bb4', 'C5']], // 16 C7sus4 → 처음 F 로
];

/** 멜로디: 마디별 [박, 음, 길이] (직접 만든 선율) */
const MELODY: [number, string, number][][] = [
  // A — 피아노(반복마다 칼림바)로 천천히 노래
  [[0, 'C5', 1.5], [1.5, 'A4', 0.5], [2, 'F4', 1], [3, 'G4', 1]],
  [[0, 'A4', 1.5], [1.5, 'C5', 0.5], [2, 'E5', 2]],
  [[0, 'D5', 1], [1, 'C5', 0.5], [1.5, 'Bb4', 0.5], [2, 'A4', 2]],
  [[0, 'G4', 1], [1, 'A4', 0.5], [1.5, 'Bb4', 0.5], [2, 'C5', 2]],
  [[0, 'F5', 1.5], [1.5, 'E5', 0.5], [2, 'C5', 1], [3, 'A4', 1]],
  [[0, 'D5', 1.5], [1.5, 'C5', 0.5], [2, 'A4', 2]],
  [[0, 'Bb4', 1], [1, 'A4', 0.5], [1.5, 'G4', 0.5], [2, 'F4', 1], [3, 'G4', 1]],
  [[0, 'G4', 1], [1, 'Bb4', 1], [2, 'C5', 2]],
  // B — 칼림바가 조금 높게 대답
  [[0, 'D5', 0.5], [0.5, 'F5', 0.5], [1, 'A5', 1], [2, 'F5', 1], [3, 'D5', 1]],
  [[0, 'E5', 0.5], [0.5, 'G5', 0.5], [1, 'E5', 1], [2, 'C5', 2]],
  [[0, 'C5', 0.5], [0.5, 'E5', 0.5], [1, 'G5', 1], [2, 'E5', 1], [3, 'C5', 1]],
  [[0, 'F5', 1.5], [1.5, 'E5', 0.5], [2, 'D5', 2]],
  [[0, 'Bb4', 0.5], [0.5, 'D5', 0.5], [1, 'F5', 1], [2, 'D5', 1], [3, 'Bb4', 1]],
  [[0, 'C5', 1], [1, 'E5', 1], [2, 'G5', 2]],
  [[0, 'A5', 1.5], [1.5, 'G5', 0.5], [2, 'F5', 1], [3, 'E5', 1]],
  [[0, 'F5', 2], [2, 'E5', 1], [3, 'D5', 1]],
];

/** 작은 벨: [마디, 박, 음] — 구절의 시작과 끝에서만 반짝 */
const BELLS: [number, number, string][] = [
  [0, 0, 'C6'], [4, 0, 'A5'], [7, 3, 'E6'], [8, 0, 'D6'], [12, 0, 'D6'], [14, 2, 'C6'], [15, 3.5, 'F6'],
];

function buildSong(): MusicNote[] {
  const notes: MusicNote[] = [];
  CHORDS.forEach(([pad, root, fifth, arp], bar) => {
    const b0 = bar * MUSIC_BEATS_PER_BAR;
    // 패드: 마디 내내 (조금 겹쳐서 화음이 이어지게)
    for (const n of pad) notes.push({ beat: b0, midi: N[n], dur: 4.3, inst: 'pad', vel: 0.55 });
    // 저음: 근음 2박 + 5음 2박 (마지막 마디는 근음 길게)
    notes.push({ beat: b0, midi: N[root], dur: bar === 15 ? 4 : 2, inst: 'bass', vel: 0.75 });
    if (bar !== 15) notes.push({ beat: b0 + 2, midi: N[fifth], dur: 2, inst: 'bass', vel: 0.55 });
    // 마림바: A 는 듬성듬성(2·4박), B 는 살랑살랑(엇박 분산화음)
    const offsets = bar < 8 ? [1, 3] : [0.5, 1.5, 2.5, 3.5];
    offsets.forEach((o, i) => notes.push({ beat: b0 + o, midi: N[arp[i % arp.length]], dur: 0.5, inst: 'marimba', vel: bar < 8 ? 0.45 : 0.55 }));
    // 멜로디
    for (const [beat, n, dur] of MELODY[bar]) {
      notes.push({ beat: b0 + beat, midi: N[n], dur, inst: bar < 8 ? 'piano' : 'kalimba', vel: 0.8, theme: bar < 8 });
    }
  });
  for (const [bar, beat, n] of BELLS) notes.push({ beat: bar * MUSIC_BEATS_PER_BAR + beat, midi: N[n], dur: 2, inst: 'bell', vel: 0.6 });
  return notes.sort((a, b) => a.beat - b.beat);
}

/** 곡 전체 음표 (박 순서) */
export const SONG: readonly MusicNote[] = buildSong();

const freq = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

// ───────────── 악기 (합성) ─────────────

/** 음표마다의 최대 크기 — 여러 악기가 겹쳐도 버스·컴프레서에서 깨지지 않도록 작게 */
const LEVEL: Record<Instrument, number> = { piano: 0.2, kalimba: 0.19, marimba: 0.1, bell: 0.05, pad: 0.045, bass: 0.16 };

/** 배음 하나: [기본음 대비 배수, 파형, 크기, 사그라드는 시간(초)] */
type Overtone = [ratio: number, type: OscillatorType, amp: number, decay: number];
interface Voice {
  partials: Overtone[];
  attack: number;
  /** 길이 뒤 여운 (초) */
  release: number;
  /** true = 길이 동안 유지 (패드), false = 치자마자 줄어듦 (건반·타악) */
  sustain: boolean;
  detune?: number;
}

const VOICES: Record<Instrument, Voice> = {
  // 부드러운 피아노: 세모파 + 옥타브 위 사인파가 먼저 사그라든다
  piano: { partials: [[1, 'triangle', 1, 1.6], [2, 'sine', 0.22, 0.5], [3, 'sine', 0.05, 0.3]], attack: 0.01, release: 0.9, sustain: false },
  // 칼림바: 맑은 사인파 + 금속 같은 높은 배음이 아주 짧게
  kalimba: { partials: [[1, 'sine', 1, 0.9], [5.4, 'sine', 0.12, 0.08], [2, 'sine', 0.1, 0.25]], attack: 0.004, release: 0.6, sustain: false },
  // 마림바: 나무 느낌 — 4배음이 짧게 톡
  marimba: { partials: [[1, 'sine', 1, 0.45], [4, 'sine', 0.25, 0.06]], attack: 0.005, release: 0.35, sustain: false },
  // 작은 벨: 맑고 길게 울리는 비정수 배음
  bell: { partials: [[1, 'sine', 1, 2.2], [2.76, 'sine', 0.35, 0.9], [5.4, 'sine', 0.12, 0.4]], attack: 0.003, release: 2, sustain: false },
  // 따뜻한 패드: 살짝 어긋난 세모파 두 개를 천천히
  pad: { partials: [[1, 'triangle', 1, 0], [1, 'triangle', 0.8, 0], [0.5, 'sine', 0.35, 0]], attack: 1.4, release: 1.6, sustain: true, detune: 7 },
  // 은은한 저음: 사인파 + 약한 세모파
  bass: { partials: [[1, 'sine', 1, 0], [1, 'triangle', 0.25, 0]], attack: 0.06, release: 0.5, sustain: true },
};

// ───────────── 재생기 ─────────────

/** 미리 예약해 두는 시간 (초) — 탭이 잠깐 느려져도 끊기지 않게 */
export const LOOKAHEAD_SECONDS = 0.6;
/** 예약 타이머 간격 (ms) — 타이머는 이것 하나뿐 */
export const SCHEDULER_INTERVAL_MS = 120;
export const FADE_IN_SECONDS = 2.5;
export const FADE_OUT_SECONDS = 1.2;
/** 볼륨 100% 일 때 음악 버스 크기 (자연 소리 전체 크기 0.55 와 비슷한 수준) */
export const MUSIC_MAX_GAIN = 0.6;

export interface Timers {
  setInterval: (fn: () => void, ms: number) => unknown;
  clearInterval: (id: unknown) => void;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (id: unknown) => void;
}
const realTimers: Timers = {
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (id) => clearInterval(id as ReturnType<typeof setInterval>),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
};

export type MusicState = 'stopped' | 'playing' | 'stopping';

/**
 * 곡 하나를 반복 재생한다. play/stop 을 몇 번 불러도 소리는 한 벌만 난다.
 */
export class MusicPlayer {
  private bus: GainNode;
  private tone: BiquadFilterNode;
  private limiter: DynamicsCompressorNode;
  private state: MusicState = 'stopped';
  private interval: unknown = null;
  private stopTimer: unknown = null;
  private startAt = 0;
  private nextIndex = 0;
  private loop = 0;
  private volume = DEFAULT_MUSIC_VOLUME;
  /** 아직 소리를 내거나 기다리는 발음 노드 (끝나면 빠짐) */
  readonly active = new Set<OscillatorNode>();

  constructor(
    private ctx: AudioContext,
    destination: AudioNode = ctx.destination,
    private timers: Timers = realTimers,
  ) {
    this.bus = ctx.createGain();
    this.bus.gain.value = 0;
    // 살짝 어둡게 (귀에 날카롭지 않도록) → 겹쳐도 깨지지 않게 부드럽게 눌러 줌
    this.tone = ctx.createBiquadFilter();
    this.tone.type = 'lowpass';
    this.tone.frequency.value = 5200;
    this.limiter = ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -14;
    this.limiter.knee.value = 12;
    this.limiter.ratio.value = 4;
    this.limiter.attack.value = 0.01;
    this.limiter.release.value = 0.3;
    this.bus.connect(this.tone).connect(this.limiter).connect(destination);
  }

  get context(): AudioContext {
    return this.ctx;
  }
  get playbackState(): MusicState {
    return this.state;
  }
  get isPlaying(): boolean {
    return this.state === 'playing';
  }
  get currentVolume(): number {
    return this.volume;
  }

  /** 재생 (페이드 인). 이미 재생 중이면 아무것도 하지 않고 false. 끄는 중이면 다시 살려서 이어 재생 */
  play(): boolean {
    if (this.state === 'playing') return false;
    const now = this.ctx.currentTime;
    if (this.state === 'stopping') {
      // 빠르게 껐다 켜기: 새로 시작하지 않고 같은 곡을 이어서 → 겹쳐 재생되지 않음
      if (this.stopTimer !== null) this.timers.clearTimeout(this.stopTimer);
      this.stopTimer = null;
      this.rampTo(this.volume * MUSIC_MAX_GAIN, FADE_IN_SECONDS / 2);
      this.state = 'playing';
      return true;
    }
    this.state = 'playing';
    this.startAt = now + 0.15;
    this.nextIndex = 0;
    this.loop = 0;
    this.bus.gain.cancelScheduledValues(now);
    this.bus.gain.setValueAtTime(0, now);
    this.bus.gain.linearRampToValueAtTime(this.volume * MUSIC_MAX_GAIN, now + FADE_IN_SECONDS);
    this.tick();
    this.interval = this.timers.setInterval(() => this.tick(), SCHEDULER_INTERVAL_MS);
    return true;
  }

  /** 정지. 기본은 페이드 아웃 뒤 정지, fade=false 면 바로 */
  stop(fade = true): void {
    if (this.state === 'stopped') return;
    if (!fade) {
      this.finishStop();
      return;
    }
    if (this.state === 'stopping') return;
    this.state = 'stopping';
    this.rampTo(0, FADE_OUT_SECONDS);
    this.stopTimer = this.timers.setTimeout(() => this.finishStop(), FADE_OUT_SECONDS * 1000 + 80);
  }

  /** 크기 0..1 (범위 밖은 맞춰 넣음). 재생 중이면 부드럽게 바뀐다 */
  setVolume(v: number): void {
    this.volume = clampMusicVolume(v);
    if (this.state === 'playing') {
      const now = this.ctx.currentTime;
      this.bus.gain.cancelScheduledValues(now);
      this.bus.gain.setTargetAtTime(this.volume * MUSIC_MAX_GAIN, now, 0.08);
    }
  }

  /** 완전히 정리 (화면을 떠날 때) */
  dispose(): void {
    this.finishStop();
    this.bus.disconnect();
    this.tone.disconnect();
    this.limiter.disconnect();
  }

  // ── 내부 ──

  private rampTo(target: number, seconds: number) {
    const now = this.ctx.currentTime;
    const g = this.bus.gain;
    g.cancelScheduledValues(now);
    g.setValueAtTime(g.value, now);
    g.linearRampToValueAtTime(target, now + seconds);
  }

  private finishStop() {
    if (this.interval !== null) this.timers.clearInterval(this.interval);
    if (this.stopTimer !== null) this.timers.clearTimeout(this.stopTimer);
    this.interval = null;
    this.stopTimer = null;
    this.state = 'stopped';
    const now = this.ctx.currentTime;
    this.bus.gain.cancelScheduledValues(now);
    this.bus.gain.setValueAtTime(0, now);
    for (const o of [...this.active]) {
      try {
        o.stop(now);
      } catch {
        /* 이미 멈춘 노드 */
      }
      this.release(o);
    }
  }

  /** 예약 시각이 된 음표들을 미리 예약한다 */
  private tick() {
    if (this.state === 'stopped') return;
    const now = this.ctx.currentTime;
    const horizon = now + LOOKAHEAD_SECONDS;
    // 탭이 오래 멈췄다 돌아와 한참 지났으면 지금 위치로 건너뛴다 (밀린 음표를 한꺼번에 내지 않음)
    const elapsed = now - this.startAt;
    if (elapsed > this.timeOf(this.loop, this.nextIndex) - this.startAt + 1) {
      const beats = elapsed / SPB;
      this.loop = Math.floor(beats / MUSIC_LOOP_BEATS);
      const inLoop = beats - this.loop * MUSIC_LOOP_BEATS;
      const idx = SONG.findIndex((n) => n.beat >= inLoop);
      if (idx < 0) {
        this.loop++;
        this.nextIndex = 0;
      } else this.nextIndex = idx;
    }
    for (let guard = 0; guard < SONG.length * 2; guard++) {
      const t = this.timeOf(this.loop, this.nextIndex);
      if (t > horizon) break;
      if (t >= now - 0.02) this.playNote(SONG[this.nextIndex], t, this.loop);
      this.nextIndex++;
      if (this.nextIndex >= SONG.length) {
        this.nextIndex = 0;
        this.loop++;
      }
    }
  }

  private timeOf(loop: number, index: number): number {
    return this.startAt + (loop * MUSIC_LOOP_BEATS + SONG[index].beat) * SPB;
  }

  private playNote(n: MusicNote, t: number, loop: number) {
    // A 부분 주제는 반복마다 피아노 ↔ 칼림바 (같은 선율도 질리지 않게)
    const inst: Instrument = n.theme && loop % 2 === 1 ? 'kalimba' : n.inst;
    const v = VOICES[inst];
    const peak = LEVEL[inst] * n.vel;
    const f = freq(n.midi);
    const dur = n.dur * SPB;
    const end = t + dur + v.release;
    v.partials.forEach(([ratio, type, amp, decay], i) => {
      const o = this.ctx.createOscillator();
      o.type = type;
      o.frequency.setValueAtTime(f * ratio, t);
      if (v.detune) o.detune.setValueAtTime(i === 0 ? -v.detune : i === 1 ? v.detune : 0, t);
      const g = this.ctx.createGain();
      const a = Math.max(0.0001, peak * amp);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(a, t + v.attack);
      if (v.sustain) {
        g.gain.setValueAtTime(a, t + Math.max(v.attack, dur));
        g.gain.exponentialRampToValueAtTime(0.0001, end);
      } else {
        // 치자마자 줄어드는 소리: 배음마다 빠르기가 다르고, 길이가 끝나면 여운만
        g.gain.setTargetAtTime(0.0001, t + v.attack, Math.max(0.02, decay / 3));
        g.gain.setTargetAtTime(0.0001, t + dur, v.release / 4);
      }
      o.connect(g).connect(this.bus);
      o.start(t);
      o.stop(end + 0.05);
      this.active.add(o);
      o.onended = () => {
        this.release(o);
        g.disconnect();
      };
    });
  }

  private release(o: OscillatorNode) {
    this.active.delete(o);
    o.onended = null;
    try {
      o.disconnect();
    } catch {
      /* 이미 해제됨 */
    }
  }
}

// ───────────── 게임과 연결 ─────────────
// 설정(켜기·크기) → applyMusicSettings, 첫 터치·키 → startMusic, 화면을 떠날 때 → stopMusic.

let player: MusicPlayer | null = null;
let wantOn = false;
let wantVolume = DEFAULT_MUSIC_VOLUME;
/** 사용자가 한 번이라도 누른 뒤인가 (브라우저 자동 재생 정책) */
let unlocked = false;
let visibilityHooked = false;

function hidden(): boolean {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden';
}

function ensurePlayer(): MusicPlayer | null {
  const ctx = getSoundContext();
  if (!ctx) return null;
  if (player && player.context !== ctx) {
    player.dispose();
    player = null;
  }
  if (!player) {
    player = new MusicPlayer(ctx);
    player.setVolume(wantVolume);
    // iOS 등에서 소리 장치가 잠깐 멈췄다가(전화·잠금) 다시 돌아오면 이어서
    ctx.addEventListener?.('statechange', sync);
  }
  return player;
}

/** 지금 상태에 맞게 재생/정지 */
function sync() {
  if (!unlocked) return;
  const p = ensurePlayer();
  if (!p) return;
  p.setVolume(wantVolume);
  const ctx = p.context;
  if (wantOn && !hidden() && ctx.state !== 'closed') p.play();
  else p.stop(true);
}

function onVisibility() {
  if (hidden()) {
    player?.stop(true); // 다른 탭·앱으로 가면 부드럽게 줄이고 멈춤
  } else if (unlocked) {
    // 돌아오면: 소리 장치가 멈춰 있으면 깨워 보고(허용되면), 아니면 다음 터치 때 startMusic 이 이어 줌
    const ctx = getSoundContext();
    if (ctx && ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
    sync();
  }
}

/** 첫 사용자 동작 뒤에 부른다 (startSoundscape 다음). 이미 재생 중이면 다시 시작하지 않는다 */
export function startMusic(): void {
  unlocked = true;
  if (!visibilityHooked && typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', stopMusic);
    visibilityHooked = true;
  }
  sync();
}

/** 설정이 바뀔 때마다 부른다 (같은 값이면 아무 일 없음) */
export function applyMusicSettings(on: boolean, volume: number): void {
  wantOn = on;
  wantVolume = clampMusicVolume(volume);
  if (player) player.setVolume(wantVolume);
  sync();
}

/** 슬라이더를 끄는 동안: 저장하지 않고 소리 크기만 바로 바꿔 들려준다 */
export function previewMusicVolume(volume: number): void {
  wantVolume = clampMusicVolume(volume);
  player?.setVolume(wantVolume);
}

/** 화면을 떠날 때: 예약 타이머·노드 정리 (stopSoundscape 보다 먼저) */
export function stopMusic(): void {
  if (visibilityHooked) {
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('pagehide', stopMusic);
    visibilityHooked = false;
  }
  if (player) {
    player.context.removeEventListener?.('statechange', sync);
    player.dispose();
  }
  player = null;
  unlocked = false;
}

/** 테스트·디버그용: 지금 재생 상태 */
export function musicStatus(): { state: MusicState | 'none'; volume: number; wantOn: boolean; unlocked: boolean } {
  return { state: player?.playbackState ?? 'none', volume: wantVolume, wantOn, unlocked };
}
