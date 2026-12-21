/**
 * 업데이트 7-B: 시간대가 바뀌면 곡이 크로스페이드로 바뀐다 (게임과 연결하는 부분)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeAudioContext, asAudioContext, fakeAudioBuffer } from './testing/fakeAudioContext';

const holder = vi.hoisted(() => ({ ctx: null as unknown }));
vi.mock('./soundscape', () => ({ getSoundContext: () => holder.ctx }));

const { CROSSFADE_SECONDS, applyMusicSettings, musicStatus, setMusicPhase, setMusicPlace, setMusicPlaylistForTest, startMusic, stopMusic } = await import('./music');
const { resetMusicFiles } = await import('./fileMusic');
const { musicFileUrl } = await import('./musicPlaylist');

/** 업데이트 7-B 테스트용: 마을은 시간대 합성 곡, 광산·숲은 합성 곡 */
const SYNTH_PLAYLIST = {
  village: { morning: 'synth:morning', day: 'synth:afternoon', night: 'synth:night' },
  mine: 'synth:mine',
  adventure: 'synth:adventure',
} as const;

beforeEach(() => {
  vi.useFakeTimers();
  holder.ctx = asAudioContext(new FakeAudioContext());
  resetMusicFiles();
  setMusicPlaylistForTest(SYNTH_PLAYLIST);
  setMusicPlace('village');
});
afterEach(() => {
  stopMusic();
  setMusicPlaylistForTest(null);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const ctx = () => holder.ctx as unknown as FakeAudioContext;

describe('시간대별 곡 바꾸기 (업데이트 7-B)', () => {
  it('낮 곡을 듣다가 밤이 되면: 앞 곡은 천천히 작아지고 밤 곡이 천천히 커진다. 다 작아지면 앞 곡 정리', () => {
    applyMusicSettings(true, 0.5);
    setMusicPhase('day');
    startMusic();
    expect(musicStatus()).toMatchObject({ state: 'playing', song: 'synth:afternoon', retiring: 0 });
    const oldBus = ctx().gains[0];

    const before = ctx().gains.length;
    setMusicPhase('night');
    expect(musicStatus()).toMatchObject({ state: 'playing', song: 'synth:night', retiring: 1 });
    // 앞 곡: 크로스페이드 길이로 0 까지
    const fadeOut = oldBus.gain.events.filter((e) => e[0] === 'linear').at(-1)!;
    expect(fadeOut[1]).toBe(0);
    expect(fadeOut[2]).toBeCloseTo(CROSSFADE_SECONDS);
    // 새 곡: 같은 길이로 0 → 목표 크기
    const newBus = ctx().gains[before];
    const fadeIn = newBus.gain.events.find((e) => e[0] === 'linear')!;
    expect(fadeIn[1]).toBeGreaterThan(0);
    expect(fadeIn[2]).toBeCloseTo(CROSSFADE_SECONDS);

    vi.advanceTimersByTime(CROSSFADE_SECONDS * 1000 + 400);
    expect(musicStatus().retiring).toBe(0);

    // 같은 시간대를 또 알려도 아무 일 없음
    const count = ctx().gains.length;
    setMusicPhase('night');
    expect(ctx().gains.length).toBe(count);
    expect(musicStatus().song).toBe('synth:night');
  });

  it('음악을 꺼 두었으면 곡만 바꿔 두고 소리는 내지 않는다. 다시 켜면 그 시간대 곡', () => {
    applyMusicSettings(false, 0.5);
    setMusicPhase('day');
    startMusic();
    setMusicPhase('morning');
    expect(musicStatus()).toMatchObject({ song: 'synth:morning', retiring: 0 });
    expect(musicStatus().state).not.toBe('playing');
    applyMusicSettings(true, 0.5);
    expect(musicStatus()).toMatchObject({ state: 'playing', song: 'synth:morning' });
  });

  it('화면을 떠나면 작아지던 앞 곡도 함께 정리', () => {
    applyMusicSettings(true, 0.5);
    setMusicPhase('day');
    startMusic();
    setMusicPhase('night');
    expect(musicStatus().retiring).toBe(1);
    stopMusic();
    expect(musicStatus()).toMatchObject({ state: 'none', retiring: 0 });
  });
});

describe('장소별 곡 (업데이트 25-A)', () => {
  const flush = async () => {
    for (let i = 0; i < 12; i++) await Promise.resolve();
  };
  /** 가짜 fetch: 주소마다 응답 (없는 주소는 404) */
  function stubFetch(files: Record<string, { type?: string; status?: number }>) {
    const calls: string[] = [];
    vi.stubGlobal('fetch', (url: string) => {
      calls.push(url);
      const f = files[url];
      const status = f ? (f.status ?? 200) : 404;
      return Promise.resolve({
        ok: status < 400,
        status,
        headers: { get: () => f?.type ?? 'audio/mpeg' },
        arrayBuffer: () => Promise.resolve(new ArrayBuffer(16)),
      });
    });
    return calls;
  }
  const sound = () => fakeAudioBuffer([new Float32Array([0, 0, 0.3, -0.2, 0.4, 0, 0])]);
  const FILE_PLAYLIST = { village: { morning: 'synth:morning', day: 'synth:afternoon', night: 'synth:night' }, mine: 'file:mine.mp3', adventure: 'synth:adventure' } as const;

  it('광산에 들어가면 광산 곡으로 크로스페이드, 숲·동굴은 모험 곡, 마을로 나오면 시간대 곡. 같은 장소면 아무 일 없음', () => {
    applyMusicSettings(true, 0.5);
    setMusicPhase('day');
    startMusic();
    expect(musicStatus().song).toBe('synth:afternoon');
    setMusicPlace('mine');
    expect(musicStatus()).toMatchObject({ state: 'playing', song: 'synth:mine', retiring: 1 });
    const count = ctx().gains.length;
    setMusicPlace('mine');
    expect(ctx().gains.length).toBe(count);
    setMusicPlace('adventure');
    expect(musicStatus().song).toBe('synth:adventure');
    setMusicPlace('village');
    expect(musicStatus().song).toBe('synth:afternoon');
  });

  it('파일 곡: 받는 동안은 지금 곡 그대로, 받고 풀면 파일 곡으로 크로스페이드 (반복 구간 = 앞뒤 무음 자름). 다시 와도 다시 받지 않는다', async () => {
    setMusicPlaylistForTest(FILE_PLAYLIST);
    const url = musicFileUrl('mine.mp3');
    const calls = stubFetch({ [url]: {} });
    ctx().decodeResult = sound();
    applyMusicSettings(true, 0.5);
    setMusicPhase('day');
    startMusic();
    setMusicPlace('mine');
    expect(musicStatus().song).toBe('synth:afternoon'); // 아직 받는 중
    await flush();
    expect(musicStatus()).toMatchObject({ state: 'playing', song: `file:${url}`, retiring: 1 });
    const src = ctx().sources.at(-1)!;
    expect(src.loop).toBe(true);
    expect(src.loopStart).toBeCloseTo(2 / 8000);
    expect(src.loopEnd).toBeCloseTo(5 / 8000);
    // 마을로 나갔다가 다시 광산 → 받은 것을 다시 풀어 쓴다 (fetch 는 한 번)
    setMusicPlace('village');
    expect(musicStatus().song).toBe('synth:afternoon');
    setMusicPlace('mine');
    await flush();
    expect(musicStatus().song).toBe(`file:${url}`);
    expect(calls).toEqual([url]);
    expect(ctx().decodeCalls).toBe(2);
  });

  it('파일이 없거나(404)·HTML 이거나·못 풀면 그 장소의 합성 곡 (다시 받지 않음)', async () => {
    for (const [files, decodes] of [
      [{}, true],
      [{ [musicFileUrl('mine.mp3')]: { type: 'text/html' } }, true],
      [{ [musicFileUrl('mine.mp3')]: {} }, false],
    ] as const) {
      stopMusic();
      resetMusicFiles();
      holder.ctx = asAudioContext(new FakeAudioContext());
      setMusicPlaylistForTest(FILE_PLAYLIST);
      setMusicPlace('village');
      const calls = stubFetch(files);
      if (decodes) ctx().decodeResult = sound();
      applyMusicSettings(true, 0.5);
      startMusic();
      setMusicPlace('mine');
      await flush();
      expect(musicStatus().song).toBe('synth:mine');
      setMusicPlace('village');
      setMusicPlace('mine');
      await flush();
      expect(musicStatus().song).toBe('synth:mine');
      expect(calls.length).toBe(1);
    }
  });

  it('늦게 끝난 파일은 그사이 옮긴 곳의 곡을 덮어쓰지 않는다', async () => {
    setMusicPlaylistForTest(FILE_PLAYLIST);
    stubFetch({ [musicFileUrl('mine.mp3')]: {} });
    ctx().decodeResult = sound();
    applyMusicSettings(true, 0.5);
    setMusicPhase('day');
    startMusic();
    setMusicPlace('mine');
    setMusicPlace('adventure'); // 받기가 끝나기 전에 숲으로
    await flush();
    expect(musicStatus().song).toBe('synth:adventure');
  });

  it('처음부터 파일 장소면 받는 동안 그 장소의 합성 곡부터. 음악을 꺼 두었으면 소리를 내지 않는다', async () => {
    setMusicPlaylistForTest(FILE_PLAYLIST);
    stubFetch({ [musicFileUrl('mine.mp3')]: {} });
    ctx().decodeResult = sound();
    setMusicPlace('mine');
    applyMusicSettings(false, 0.5);
    startMusic();
    await flush();
    expect(musicStatus().state).not.toBe('playing');
    applyMusicSettings(true, 0.5);
    await flush();
    expect(musicStatus()).toMatchObject({ state: 'playing' });
    expect(String(musicStatus().song)).toMatch(/^file:|^synth:mine$/);
  });
});
