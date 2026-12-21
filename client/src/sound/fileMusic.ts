/**
 * 업데이트 25-A: 음원 파일(mp3 등) 배경음악 — 합성 MusicPlayer 와 같은 모양의 재생기와 파일 불러오기.
 *
 *  - 재생: AudioBufferSourceNode 를 반복(loop). mp3 인코더가 앞뒤에 붙이는 아주 짧은 무음 때문에
 *    이음매가 끊기지 않도록, 앞뒤 무음을 잘라 loopStart·loopEnd 를 정한다 (findLoopBounds).
 *  - 불러오기: 그 장소에 처음 들어갈 때만 받는다. 받은 **압축 데이터만** 기억하고, 풀어 놓은 소리는
 *    지금 재생하는 재생기만 들고 있다 (4분짜리 mp3 를 풀면 약 90MB — 셋 다 들고 있으면 휴대폰이 버거워한다).
 *  - 없거나(404) HTML(없는 파일에 index.html 을 주는 서버)이거나 못 풀면 failed → 합성 곡으로 대신한다.
 */
import { DEFAULT_MUSIC_VOLUME, clampMusicVolume } from '@little-forest/shared';
import { FADE_IN_SECONDS, FADE_OUT_SECONDS, MUSIC_MAX_GAIN, type MusicState, type Timers } from './music';

/** 음원 파일 곡의 크기 (mp3 는 합성 곡보다 원래 커서, 같은 음량 설정에서 비슷하게 들리도록 줄인다) */
export const FILE_MUSIC_LEVEL = 0.5;
/** 이보다 작은 소리는 무음으로 본다 (약 -56 dB) */
export const LOOP_SILENCE_THRESHOLD = 0.0015;

export interface LoopBounds {
  /** 초 */
  start: number;
  end: number;
}

/** 앞뒤 무음을 잘라 반복 구간을 정한다. 모두 무음이면 전체 */
export function findLoopBounds(channels: readonly Float32Array[], sampleRate: number, threshold = LOOP_SILENCE_THRESHOLD): LoopBounds {
  const length = channels[0]?.length ?? 0;
  const loud = (i: number) => channels.some((c) => Math.abs(c[i]) > threshold);
  let first = 0;
  while (first < length && !loud(first)) first++;
  if (first >= length) return { start: 0, end: length / sampleRate };
  let last = length - 1;
  while (last > first && !loud(last)) last--;
  return { start: first / sampleRate, end: (last + 1) / sampleRate };
}

// ───────────── 파일 불러오기 ─────────────

export type MusicFileState = { status: 'loading' } | { status: 'ready'; data: ArrayBuffer } | { status: 'failed' };
type Fetcher = (url: string) => Promise<Response>;

const files = new Map<string, MusicFileState>();
const waiting = new Map<string, Promise<void>>();

export function musicFileState(url: string): MusicFileState | undefined {
  return files.get(url);
}

/** 못 쓰는 파일로 기억한다 (다시 받지 않음) */
export function markMusicFileFailed(url: string, why: string): void {
  files.set(url, { status: 'failed' });
  if (import.meta.env?.DEV) console.info(`[음악] ${url} 을(를) 쓸 수 없어 합성 곡으로 대신해요 (${why})`);
}

/** 처음 부를 때만 받는다. 이미 받았거나 받는 중·실패면 그대로 */
export function loadMusicFile(url: string, fetcher: Fetcher = (u) => fetch(u)): Promise<void> {
  const known = files.get(url);
  if (known?.status === 'loading') return waiting.get(url) ?? Promise.resolve();
  if (known) return Promise.resolve();
  files.set(url, { status: 'loading' });
  const job = (async () => {
    try {
      const res = await fetcher(url);
      const type = res.headers.get('content-type') ?? '';
      if (!res.ok) return markMusicFileFailed(url, `HTTP ${res.status}`);
      if (type.includes('text/html')) return markMusicFileFailed(url, '파일이 없어요');
      files.set(url, { status: 'ready', data: await res.arrayBuffer() });
    } catch (e) {
      markMusicFileFailed(url, e instanceof Error ? e.message : String(e));
    } finally {
      waiting.delete(url);
    }
  })();
  waiting.set(url, job);
  return job;
}

/** 받아 둔 파일을 소리로 푼다 (원본은 남겨 두려고 복사본을 넘긴다 — 풀면 넘긴 데이터는 못 쓰게 됨). 못 풀면 null + failed */
export async function decodeMusicFile(ctx: AudioContext, url: string): Promise<AudioBuffer | null> {
  const state = files.get(url);
  if (state?.status !== 'ready') return null;
  try {
    return await ctx.decodeAudioData(state.data.slice(0));
  } catch (e) {
    markMusicFileFailed(url, e instanceof Error ? e.message : '풀 수 없어요');
    return null;
  }
}

/** 테스트용: 기억한 파일 모두 잊기 */
export function resetMusicFiles(): void {
  files.clear();
  waiting.clear();
}

// ───────────── 재생기 ─────────────

const realTimers: Timers = {
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (id) => clearInterval(id as ReturnType<typeof setInterval>),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
};

/** 음원 파일 하나를 반복 재생한다. MusicPlayer 와 같은 play/stop/setVolume/dispose */
export class FileMusicPlayer {
  private bus: GainNode;
  private source: AudioBufferSourceNode | null = null;
  private state: MusicState = 'stopped';
  private stopTimer: unknown = null;
  private volume = DEFAULT_MUSIC_VOLUME;
  private buffer: AudioBuffer | null;
  readonly loop: LoopBounds;

  constructor(
    private ctx: AudioContext,
    buffer: AudioBuffer,
    /** 곡 표의 트랙 키 (같은 곡인지 비교) */
    readonly key: string,
    destination: AudioNode = ctx.destination,
    private timers: Timers = realTimers,
  ) {
    this.buffer = buffer;
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
    this.loop = findLoopBounds(channels, buffer.sampleRate);
    this.bus = ctx.createGain();
    this.bus.gain.value = 0;
    this.bus.connect(destination);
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

  private target(): number {
    return this.volume * MUSIC_MAX_GAIN * FILE_MUSIC_LEVEL;
  }

  play(fadeSeconds = FADE_IN_SECONDS): boolean {
    if (this.state === 'playing' || !this.buffer) return false;
    if (this.state === 'stopping') {
      // 빠르게 껐다 켜기: 새로 시작하지 않고 이어서
      if (this.stopTimer !== null) this.timers.clearTimeout(this.stopTimer);
      this.stopTimer = null;
      this.rampTo(this.target(), fadeSeconds / 2);
      this.state = 'playing';
      return true;
    }
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffer;
    src.loop = true;
    src.loopStart = this.loop.start;
    src.loopEnd = this.loop.end;
    src.connect(this.bus);
    src.start(now + 0.05, this.loop.start);
    this.source = src;
    this.state = 'playing';
    const g = this.bus.gain;
    g.cancelScheduledValues(now);
    g.setValueAtTime(0, now);
    g.linearRampToValueAtTime(this.target(), now + fadeSeconds);
    return true;
  }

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

  setVolume(v: number): void {
    this.volume = clampMusicVolume(v);
    if (this.state === 'playing') {
      const now = this.ctx.currentTime;
      this.bus.gain.cancelScheduledValues(now);
      this.bus.gain.setTargetAtTime(this.target(), now, 0.08);
    }
  }

  /** 완전히 정리: 풀어 놓은 소리도 놓아 준다 */
  dispose(): void {
    this.finishStop();
    this.bus.disconnect();
    this.buffer = null;
  }

  private rampTo(target: number, seconds: number) {
    const now = this.ctx.currentTime;
    const g = this.bus.gain;
    g.cancelScheduledValues(now);
    g.setValueAtTime(g.value, now);
    g.linearRampToValueAtTime(target, now + seconds);
  }

  private finishStop() {
    if (this.stopTimer !== null) this.timers.clearTimeout(this.stopTimer);
    this.stopTimer = null;
    this.state = 'stopped';
    const now = this.ctx.currentTime;
    this.bus.gain.cancelScheduledValues(now);
    this.bus.gain.setValueAtTime(0, now);
    if (this.source) {
      try {
        this.source.stop(now);
      } catch {
        /* 이미 멈춤 */
      }
      this.source.disconnect();
      this.source = null;
    }
  }
}
