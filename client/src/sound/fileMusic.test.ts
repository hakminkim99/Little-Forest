/**
 * 업데이트 25-A: 음원 파일 재생기와 불러오기 (가짜 AudioContext·fetch — 실제 소리는 브라우저에서 귀로 확인)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeAudioContext, asAudioContext, fakeAudioBuffer } from './testing/fakeAudioContext';
import { FILE_MUSIC_LEVEL, FileMusicPlayer, decodeMusicFile, findLoopBounds, loadMusicFile, musicFileState, resetMusicFiles } from './fileMusic';
import { FADE_IN_SECONDS, FADE_OUT_SECONDS, MUSIC_MAX_GAIN, type Timers } from './music';

beforeEach(() => {
  vi.useFakeTimers();
  resetMusicFiles();
});
afterEach(() => vi.useRealTimers());

const timers: Timers = {
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (id) => clearInterval(id as ReturnType<typeof setInterval>),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
};

describe('앞뒤 무음 자르기', () => {
  it('처음·마지막으로 소리가 나는 곳까지만 반복, 채널 중 하나라도 소리면 소리', () => {
    const l = new Float32Array([0, 0.0001, 0, 0.5, 0.2, 0, 0, 0]);
    const r = new Float32Array([0, 0, 0.3, 0, 0, 0.1, 0, 0]);
    expect(findLoopBounds([l, r], 8)).toEqual({ start: 2 / 8, end: 6 / 8 });
    expect(findLoopBounds([new Float32Array(8)], 8)).toEqual({ start: 0, end: 1 });
    expect(findLoopBounds([new Float32Array([0.5, 0.5])], 2)).toEqual({ start: 0, end: 1 });
  });
});

describe('파일 재생기', () => {
  const make = () => {
    const ctx = new FakeAudioContext();
    const buf = fakeAudioBuffer([new Float32Array([0, 0, 0.4, -0.4, 0.2, 0, 0, 0])], 8);
    const p = new FileMusicPlayer(asAudioContext(ctx), buf as unknown as AudioBuffer, 'file:/music/a.mp3', asAudioContext(ctx).destination, timers);
    return { ctx, p };
  };

  it('재생: 반복 구간을 정해 반복, 0 에서 목표 크기까지 페이드 인. 두 번 불러도 한 벌만', () => {
    const { ctx, p } = make();
    p.setVolume(0.5);
    expect(p.play()).toBe(true);
    expect(p.play()).toBe(false);
    expect(ctx.sources).toHaveLength(1);
    const src = ctx.sources[0];
    expect(src).toMatchObject({ loop: true, loopStart: 2 / 8, loopEnd: 5 / 8, started: true, startOffset: 2 / 8 });
    const bus = ctx.gains[0];
    const ramp = bus.gain.events.find((e) => e[0] === 'linear')!;
    expect(ramp[1]).toBeCloseTo(0.5 * MUSIC_MAX_GAIN * FILE_MUSIC_LEVEL);
    expect(ramp[2]).toBeCloseTo(FADE_IN_SECONDS);
  });

  it('정지: 페이드 뒤 source 를 멈추고 떼어 낸다. 끄는 도중 다시 켜면 새로 시작하지 않고 이어서', () => {
    const { ctx, p } = make();
    p.play();
    p.stop();
    expect(p.playbackState).toBe('stopping');
    p.play();
    expect(p.playbackState).toBe('playing');
    expect(ctx.sources).toHaveLength(1);
    p.stop();
    vi.advanceTimersByTime(FADE_OUT_SECONDS * 1000 + 100);
    expect(p.playbackState).toBe('stopped');
    expect(ctx.sources[0].stopAt).not.toBeNull();
    expect(ctx.sources[0].disconnected).toBe(true);
    // 다시 켜면 처음부터 새 source
    p.play();
    expect(ctx.sources).toHaveLength(2);
    p.dispose();
    expect(p.play()).toBe(false); // 정리한 뒤에는 소리를 놓아 줘서 재생하지 않음
  });
});

describe('파일 불러오기', () => {
  const res = (status: number, type = 'audio/mpeg') => ({
    ok: status < 400,
    status,
    headers: { get: () => type },
    arrayBuffer: () => Promise.resolve(new ArrayBuffer(4)),
  });

  it('한 번만 받고(동시에 불러도), 받은 것을 기억. 풀 때는 복사본을 넘긴다', async () => {
    const fetcher = vi.fn(() => Promise.resolve(res(200) as unknown as Response));
    await Promise.all([loadMusicFile('/music/a.mp3', fetcher), loadMusicFile('/music/a.mp3', fetcher)]);
    await loadMusicFile('/music/a.mp3', fetcher);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(musicFileState('/music/a.mp3')?.status).toBe('ready');
    const ctx = new FakeAudioContext();
    ctx.decodeResult = fakeAudioBuffer([new Float32Array(4)]);
    expect(await decodeMusicFile(asAudioContext(ctx), '/music/a.mp3')).toBe(ctx.decodeResult);
    expect(await decodeMusicFile(asAudioContext(ctx), '/music/a.mp3')).toBe(ctx.decodeResult); // 원본이 남아 있어 다시 풀 수 있다
  });

  it('404·HTML 응답·네트워크 오류·못 풂 → failed, 다시 받지 않는다', async () => {
    for (const [url, r] of [
      ['/music/none.mp3', () => Promise.resolve(res(404))],
      ['/music/html.mp3', () => Promise.resolve(res(200, 'text/html; charset=utf-8'))],
      ['/music/net.mp3', () => Promise.reject(new Error('offline'))],
    ] as const) {
      const fetcher = vi.fn(r as () => Promise<Response>);
      await loadMusicFile(url, fetcher);
      await loadMusicFile(url, fetcher);
      expect(musicFileState(url)?.status, url).toBe('failed');
      expect(fetcher).toHaveBeenCalledTimes(1);
    }
    await loadMusicFile('/music/bad.mp3', () => Promise.resolve(res(200) as unknown as Response));
    const ctx = new FakeAudioContext(); // decodeResult 없음 → 못 풂
    expect(await decodeMusicFile(asAudioContext(ctx), '/music/bad.mp3')).toBeNull();
    expect(musicFileState('/music/bad.mp3')?.status).toBe('failed');
  });
});
