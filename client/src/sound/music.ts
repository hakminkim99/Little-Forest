/**
 * 배경음악 (업데이트 5단계, 업데이트 7-B 시간대별 곡) — 음원 파일 없이 WebAudio 로 합성하는 오리지널 곡.
 * 곡 데이터는 songs.ts: 🌅 아침 "이슬 맺힌 아침" / ☀️ 낮 "작은 숲의 오후" / 🌙 밤 "반딧불 자장가".
 *
 * 재생: AudioContext.currentTime 기준으로 음표를 미리(약 0.6초) 예약한다.
 *  - 타이머는 하나(setInterval)만 쓰고, 시각은 "곡 시작 시각 + 박 위치"로 매번 계산 → 오래 반복해도 밀리지 않음
 *  - 음표가 끝나면 노드를 연결 해제 (메모리 누수 없음)
 *  - 음악 전용 볼륨(버스) → 부드럽게 깎는 컴프레서 → 출력 (자연 소리·효과음 볼륨과 따로)
 *  - 시간대가 바뀌면 지금 곡은 천천히 작아지고 새 곡이 천천히 커지며 이어진다 (크로스페이드)
 * AudioContext 는 soundscape.ts 가 만든 것 하나를 같이 쓴다.
 */
import { DEFAULT_MUSIC_VOLUME, clampMusicVolume } from '@little-forest/shared';
import { getSoundContext } from './soundscape';
import { AFTERNOON, type Instrument, type MusicNote, type Song } from './songs';
import type { DayPhase } from '../game/environment/dayNight';
import { FileMusicPlayer, decodeMusicFile, loadMusicFile, musicFileState } from './fileMusic';
import { MUSIC_PLAYLIST, trackFor, type MusicPlace, type MusicPlaylist } from './musicPlaylist';

export type { Instrument, MusicNote, Song } from './songs';

// ───────────── 곡 (낮 곡 기준 값 — 예전 이름 그대로 둠) ─────────────

export const MUSIC_BPM = AFTERNOON.bpm;
export const MUSIC_BEATS_PER_BAR = AFTERNOON.beatsPerBar;
export const MUSIC_BARS = AFTERNOON.bars;
export const MUSIC_LOOP_BEATS = AFTERNOON.loopBeats;
/** 한 바퀴 길이 (초) */
export const MUSIC_LOOP_SECONDS = MUSIC_LOOP_BEATS * (60 / MUSIC_BPM);
/** 낮 곡 음표 (박 순서) */
export const SONG: readonly MusicNote[] = AFTERNOON.notes;

/** 곡 한 바퀴 길이 (초) */
export function loopSeconds(song: Song): number {
  return song.loopBeats * (60 / song.bpm);
}

const freq = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

// ───────────── 악기 (합성) ─────────────

/** 음표마다의 최대 크기 — 여러 악기가 겹쳐도 버스·컴프레서에서 깨지지 않도록 작게 */
const LEVEL: Record<Instrument, number> = { piano: 0.2, kalimba: 0.19, marimba: 0.1, bell: 0.05, pad: 0.045, bass: 0.16, musicbox: 0.17, chirp: 0.035 };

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
  /** 소리가 나자마자 이 배수만큼 음이 위로 미끄러진다 (새소리) */
  glide?: number;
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
  // 업데이트 7-B 오르골: 맑은 사인파 + 금속 빗살 같은 높은 배음이 빨리 사그라든다
  musicbox: { partials: [[1, 'sine', 1, 1.5], [2, 'sine', 0.28, 0.5], [3, 'sine', 0.1, 0.25], [4.2, 'sine', 0.05, 0.12]], attack: 0.003, release: 1.2, sustain: false },
  // 업데이트 7-B 새소리: 아주 짧고 높은 음이 위로 휙
  chirp: { partials: [[1, 'sine', 1, 0.12]], attack: 0.01, release: 0.08, sustain: false, glide: 1.3 },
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
/** 시간대가 바뀌어 곡이 바뀔 때: 앞 곡이 작아지고 새 곡이 커지는 시간 */
export const CROSSFADE_SECONDS = 4;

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
 * 곡을 바꿀 때는 새 MusicPlayer 를 만들어 크로스페이드한다 (한 재생기는 한 곡만).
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
  /** 한 박의 초 */
  private readonly spb: number;
  /** 아직 소리를 내거나 기다리는 발음 노드 (끝나면 빠짐) */
  readonly active = new Set<OscillatorNode>();

  constructor(
    private ctx: AudioContext,
    destination: AudioNode = ctx.destination,
    private timers: Timers = realTimers,
    readonly song: Song = AFTERNOON,
  ) {
    this.spb = 60 / song.bpm;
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

  /** 볼륨 설정을 곡 크기에 맞춘 버스 크기 */
  private target(): number {
    return this.volume * MUSIC_MAX_GAIN * this.song.level;
  }

  /** 재생 (페이드 인). 이미 재생 중이면 아무것도 하지 않고 false. 끄는 중이면 다시 살려서 이어 재생 */
  play(fadeSeconds = FADE_IN_SECONDS): boolean {
    if (this.state === 'playing') return false;
    const now = this.ctx.currentTime;
    if (this.state === 'stopping') {
      // 빠르게 껐다 켜기: 새로 시작하지 않고 같은 곡을 이어서 → 겹쳐 재생되지 않음
      if (this.stopTimer !== null) this.timers.clearTimeout(this.stopTimer);
      this.stopTimer = null;
      this.rampTo(this.target(), fadeSeconds / 2);
      this.state = 'playing';
      return true;
    }
    this.state = 'playing';
    this.startAt = now + 0.15;
    this.nextIndex = 0;
    this.loop = 0;
    this.bus.gain.cancelScheduledValues(now);
    this.bus.gain.setValueAtTime(0, now);
    this.bus.gain.linearRampToValueAtTime(this.target(), now + fadeSeconds);
    this.tick();
    this.interval = this.timers.setInterval(() => this.tick(), SCHEDULER_INTERVAL_MS);
    return true;
  }

  /** 정지. 기본은 페이드 아웃 뒤 정지, fade=false 면 바로 */
  stop(fade = true, fadeSeconds = FADE_OUT_SECONDS): void {
    if (this.state === 'stopped') return;
    if (!fade) {
      this.finishStop();
      return;
    }
    if (this.state === 'stopping') return;
    this.state = 'stopping';
    this.rampTo(0, fadeSeconds);
    this.stopTimer = this.timers.setTimeout(() => this.finishStop(), fadeSeconds * 1000 + 80);
  }

  /** 크기 0..1 (범위 밖은 맞춰 넣음). 재생 중이면 부드럽게 바뀐다 */
  setVolume(v: number): void {
    this.volume = clampMusicVolume(v);
    if (this.state === 'playing') {
      const now = this.ctx.currentTime;
      this.bus.gain.cancelScheduledValues(now);
      this.bus.gain.setTargetAtTime(this.target(), now, 0.08);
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
      const beats = elapsed / this.spb;
      this.loop = Math.floor(beats / this.song.loopBeats);
      const inLoop = beats - this.loop * this.song.loopBeats;
      const idx = this.song.notes.findIndex((n) => n.beat >= inLoop);
      if (idx < 0) {
        this.loop++;
        this.nextIndex = 0;
      } else this.nextIndex = idx;
    }
    const notes = this.song.notes;
    for (let guard = 0; guard < notes.length * 2; guard++) {
      const t = this.timeOf(this.loop, this.nextIndex);
      if (t > horizon) break;
      if (t >= now - 0.02) this.playNote(notes[this.nextIndex], t, this.loop);
      this.nextIndex++;
      if (this.nextIndex >= notes.length) {
        this.nextIndex = 0;
        this.loop++;
      }
    }
  }

  private timeOf(loop: number, index: number): number {
    return this.startAt + (loop * this.song.loopBeats + this.song.notes[index].beat) * this.spb;
  }

  private playNote(n: MusicNote, t: number, loop: number) {
    // 주제 선율은 반복마다 곡의 두 악기를 번갈아 (같은 선율도 질리지 않게)
    const inst: Instrument = n.theme && loop % 2 === 1 ? this.song.themeAlt : n.inst;
    const v = VOICES[inst];
    const peak = LEVEL[inst] * n.vel;
    const f = freq(n.midi);
    const dur = n.dur * this.spb;
    const end = t + dur + v.release;
    v.partials.forEach(([ratio, type, amp, decay], i) => {
      const o = this.ctx.createOscillator();
      o.type = type;
      o.frequency.setValueAtTime(f * ratio, t);
      if (v.glide) o.frequency.exponentialRampToValueAtTime(f * ratio * v.glide, t + v.attack + 0.06);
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
// 설정(켜기·크기) → applyMusicSettings, 첫 터치·키 → startMusic, 화면을 떠날 때 → stopMusic,
// 시간대가 바뀌면 → setMusicPhase (업데이트 7-B).

/** 합성 곡 재생기 또는 음원 파일 재생기 (업데이트 25-A) — 둘 다 같은 play/stop/setVolume/dispose */
type AnyPlayer = MusicPlayer | FileMusicPlayer;
const keyOf = (p: AnyPlayer) => (p instanceof FileMusicPlayer ? p.key : `synth:${p.song.id}`);

let player: AnyPlayer | null = null;
/** 곡이 바뀌어 작아지는 중인 앞 재생기들 (다 작아지면 정리) */
const retiring = new Set<AnyPlayer>();
/** 업데이트 25-A: 원하는 곡 = 시간대 + 장소 → 곡 표(musicPlaylist.ts) */
let wantPhase: DayPhase = 'day';
let wantPlace: MusicPlace = 'village';
let playlist: MusicPlaylist = MUSIC_PLAYLIST;
/** 받아 둔 파일을 푸는 중인 주소 (같은 파일을 두 번 풀지 않게) */
const decoding = new Set<string>();
/** 다 푼 소리 — 다음 sync 에서 재생기가 가져간다 (재생기만 소리를 들고 있게) */
let decoded: { url: string; ctx: AudioContext; buffer: AudioBuffer } | null = null;
let wantOn = false;
let wantVolume = DEFAULT_MUSIC_VOLUME;
/** 사용자가 한 번이라도 누른 뒤인가 (브라우저 자동 재생 정책) */
let unlocked = false;
let visibilityHooked = false;
/** 다음 재생을 크로스페이드 길이로 천천히 키울지 */
let pendingCrossfade = false;

function hidden(): boolean {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden';
}

const wantTrack = () => trackFor(wantPhase, wantPlace, playlist);

/**
 * 지금 틀어야 할 재생기 (만들 방법). null = 지금 곡을 그대로 둔다 (파일을 받거나 푸는 중).
 * 파일은: 받는 중 → 그대로, 받았음 → 풀어서 재생기, 못 씀 → 그 장소의 합성 곡.
 */
function wantedPlayer(ctx: AudioContext): { key: string; make: () => AnyPlayer } | null {
  const t = wantTrack();
  const synth = (song: Song) => ({ key: `synth:${song.id}`, make: () => new MusicPlayer(ctx, ctx.destination, realTimers, song) });
  if (t.kind === 'synth') return synth(t.song);
  if (player && keyOf(player) === t.key) return { key: t.key, make: () => player! };
  let state = musicFileState(t.url);
  if (!state) {
    void loadMusicFile(t.url).then(() => {
      if (wantTrack().key === t.key) sync();
    });
    state = musicFileState(t.url);
  }
  if (state?.status === 'failed') return synth(t.fallback);
  if (state?.status === 'ready') {
    if (decoded && decoded.url === t.url && decoded.ctx === ctx) {
      const buffer = decoded.buffer;
      return { key: t.key, make: () => new FileMusicPlayer(ctx, buffer, t.key, ctx.destination, realTimers) };
    }
    if (!decoding.has(t.url)) {
      decoding.add(t.url);
      void decodeMusicFile(ctx, t.url).then((buffer) => {
        decoding.delete(t.url);
        // 그사이 다른 곳으로 옮겼으면 버린다 (늦게 끝난 파일이 지금 곡을 덮어쓰지 않게)
        if (buffer && wantTrack().key === t.key) decoded = { url: t.url, ctx, buffer };
        sync();
      });
    }
  }
  // 받는 중·푸는 중: 지금 곡을 그대로. 아직 아무 곡도 없으면 그 장소의 합성 곡부터
  return player ? null : synth(t.fallback);
}

function ensurePlayer(): AnyPlayer | null {
  const ctx = getSoundContext();
  if (!ctx) return null;
  if (player && player.context !== ctx) {
    player.dispose();
    player = null;
  }
  const want = wantedPlayer(ctx);
  // 곡이 바뀌었으면: 앞 재생기는 천천히 작아지게 두고 새 곡 재생기를 만든다
  let crossfade = false;
  if (player && want && keyOf(player) !== want.key) {
    const old = player;
    player = null;
    if (old.isPlaying) {
      crossfade = true;
      retiring.add(old);
      old.stop(true, CROSSFADE_SECONDS);
      setTimeout(() => {
        if (retiring.delete(old)) old.dispose();
      }, CROSSFADE_SECONDS * 1000 + 300);
    } else old.dispose();
  }
  if (!player && want) {
    player = want.make();
    if (player instanceof FileMusicPlayer) decoded = null; // 소리는 이제 재생기만 들고 있다
    if (crossfade) pendingCrossfade = true;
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
  if (wantOn && !hidden() && ctx.state !== 'closed') {
    p.play(pendingCrossfade ? CROSSFADE_SECONDS : FADE_IN_SECONDS);
    pendingCrossfade = false;
  } else {
    p.stop(true);
    pendingCrossfade = false;
  }
}

/** 업데이트 7-B: 시간대에 맞는 곡으로 (같은 곡이면 아무 일 없음, 다르면 크로스페이드) */
export function setMusicPhase(phase: DayPhase): void {
  if (phase === wantPhase) return;
  wantPhase = phase;
  sync();
}

/** 업데이트 25-A: 장소(마을·광산·모험)가 바뀌면 그곳 곡으로 (같은 장소면 아무 일 없음) */
export function setMusicPlace(place: MusicPlace): void {
  if (place === wantPlace) return;
  wantPlace = place;
  sync();
}

/** 테스트용: 곡 표 바꾸기 (없으면 기본 표) */
export function setMusicPlaylistForTest(next: MusicPlaylist | null): void {
  playlist = next ?? MUSIC_PLAYLIST;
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
  for (const old of retiring) old.dispose();
  retiring.clear();
  player = null;
  decoded = null;
  decoding.clear();
  pendingCrossfade = false;
  unlocked = false;
}

/** 테스트·디버그용: 지금 재생 상태 */
export function musicStatus(): { state: MusicState | 'none'; volume: number; wantOn: boolean; unlocked: boolean; song: string; retiring: number } {
  return { state: player?.playbackState ?? 'none', volume: wantVolume, wantOn, unlocked, song: player ? keyOf(player) : wantTrack().key, retiring: retiring.size };
}
