/**
 * 기존 자연 소리·효과음 회귀 테스트 + 배경음악 연결 테스트 (가짜 AudioContext).
 * 실제로 들리는지는 브라우저에서 귀로 확인한다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POND, resolveMusicSettings, DEFAULT_PLAYER_SETTINGS } from '@little-forest/shared';
import { FakeAudioContext } from './testing/fakeAudioContext';

// 브라우저 흉내: AudioContext 와 화면 보임 상태
const docListeners = new Map<string, () => void>();
const fakeDocument = {
  visibilityState: 'visible' as 'visible' | 'hidden',
  addEventListener: (t: string, fn: () => void) => docListeners.set(t, fn),
  removeEventListener: (t: string) => docListeners.delete(t),
};
vi.stubGlobal('window', { AudioContext: FakeAudioContext, addEventListener: () => undefined, removeEventListener: () => undefined });
vi.stubGlobal('document', fakeDocument);

const sound = await import('./soundscape');
const music = await import('./music');

const ctx = () => FakeAudioContext.instances[FakeAudioContext.instances.length - 1];
const SFX = ['pickup', 'splash', 'bite', 'water', 'talk', 'plant', 'cast'] as const;

beforeEach(() => {
  vi.useFakeTimers();
  FakeAudioContext.instances = [];
  fakeDocument.visibilityState = 'visible';
  sound.setSoundEnabled(true);
});
afterEach(() => {
  music.stopMusic();
  sound.stopSoundscape();
  vi.useRealTimers();
});

describe('기존 자연 소리 (회귀)', () => {
  it('바람: 걸러 낸 잡음(저역 420Hz)이 반복 재생되고 아주 느리게 크기가 변한다', () => {
    sound.startSoundscape();
    const c = ctx();
    expect(c.filters.some((f) => f.type === 'lowpass' && f.frequency.value === 420)).toBe(true);
    expect(c.sources.filter((s) => s.loop && s.started)).toHaveLength(2); // 바람 + 물
    expect(c.oscillators.some((o) => o.frequency.value === 0.07)).toBe(true); // 바람 크기 LFO
  });

  it('물소리: 연못 가까이 가면 커지고 멀어지면 0', () => {
    sound.startSoundscape();
    const c = ctx();
    expect(c.filters.some((f) => f.type === 'bandpass' && f.frequency.value === 1400)).toBe(true);
    const water = c.gains.find((g) => g.gain.value === 0 && c.filters.some((f) => f.type === 'bandpass' && f.outputs.includes(g)))!;
    sound.updateListener(POND.x, POND.z);
    expect(water.gain.last).toBeGreaterThan(0);
    sound.updateListener(POND.x + 200, POND.z + 200);
    expect(water.gain.last).toBe(0);
  });

  it('새소리: 몇 초마다 짧게 지저귄다', () => {
    sound.startSoundscape();
    const before = ctx().oscillators.length;
    vi.advanceTimersByTime(25_000);
    expect(ctx().oscillators.length).toBeGreaterThan(before);
  });

  it('효과음 7종이 모두 소리를 만든다', () => {
    sound.startSoundscape();
    const c = ctx();
    for (const kind of SFX) {
      const nodes = c.oscillators.length + c.sources.length;
      sound.playSfx(kind);
      expect(c.oscillators.length + c.sources.length, kind).toBeGreaterThan(nodes);
    }
  });

  it('soundOn 끄기: 자연 소리 전체 크기가 0 으로, 효과음은 나지 않는다 (의미 그대로)', () => {
    sound.startSoundscape();
    const c = ctx();
    const master = c.gains[0];
    sound.setSoundEnabled(false);
    expect(master.gain.last).toBe(0);
    const nodes = c.oscillators.length + c.sources.length;
    for (const kind of SFX) sound.playSfx(kind);
    expect(c.oscillators.length + c.sources.length).toBe(nodes);
    sound.setSoundEnabled(true);
    expect(master.gain.last).toBeGreaterThan(0);
  });

  it('여러 번 시작해도 소리 장치(AudioContext)는 하나', () => {
    sound.startSoundscape();
    sound.startSoundscape();
    sound.startSoundscape();
    expect(FakeAudioContext.instances).toHaveLength(1);
    expect(sound.getSoundContext()).toBe(ctx() as unknown as AudioContext);
  });
});

describe('배경음악과 게임 연결', () => {
  const start = () => {
    sound.startSoundscape();
    music.startMusic();
  };

  it('기본 설정(새 플레이어)이면 첫 사용자 동작 뒤 재생, 같은 소리 장치를 같이 쓴다', () => {
    const m = resolveMusicSettings(DEFAULT_PLAYER_SETTINGS);
    music.applyMusicSettings(m.musicOn, m.musicVolume);
    expect(music.musicStatus().state).toBe('none'); // 사용자 동작 전에는 아무것도 하지 않음
    start();
    expect(music.musicStatus().state).toBe('playing');
    expect(FakeAudioContext.instances).toHaveLength(1);
  });

  it('musicOn 이 꺼져 있으면 재생하지 않고, 켜면 재생, 끄면 멈춘다', () => {
    music.applyMusicSettings(false, 0.2);
    start();
    expect(music.musicStatus().state).not.toBe('playing');
    music.applyMusicSettings(true, 0.2);
    expect(music.musicStatus().state).toBe('playing');
    music.applyMusicSettings(false, 0.2);
    expect(music.musicStatus().state).toBe('stopping');
    vi.advanceTimersByTime(2000);
    expect(music.musicStatus().state).toBe('stopped');
  });

  it('이미 재생 중이면 터치·키를 또 눌러도 다시 시작하지 않는다', () => {
    music.applyMusicSettings(true, 0.2);
    start();
    const oscs = ctx().oscillators.length;
    start();
    start();
    expect(music.musicStatus().state).toBe('playing');
    expect(ctx().oscillators.length).toBe(oscs); // 새 곡을 겹쳐 예약하지 않음
  });

  it('음악을 꺼도·0% 로 낮춰도 자연 소리·효과음 설정은 그대로', () => {
    music.applyMusicSettings(true, 0.2);
    start();
    const master = ctx().gains[0];
    const masterBefore = master.gain.last;
    music.applyMusicSettings(true, 0);
    music.applyMusicSettings(false, 0);
    expect(master.gain.last).toBe(masterBefore);
    const nodes = ctx().oscillators.length;
    sound.playSfx('pickup');
    expect(ctx().oscillators.length).toBeGreaterThan(nodes);
  });

  it('자연 소리를 꺼도(soundOn) 음악은 따로', () => {
    music.applyMusicSettings(true, 0.2);
    start();
    sound.setSoundEnabled(false);
    expect(music.musicStatus().state).toBe('playing');
  });

  it('다른 탭·앱으로 가면(hidden) 부드럽게 멈추고, 돌아오면 다시 재생', () => {
    music.applyMusicSettings(true, 0.2);
    start();
    fakeDocument.visibilityState = 'hidden';
    docListeners.get('visibilitychange')!();
    expect(music.musicStatus().state).toBe('stopping');
    vi.advanceTimersByTime(2000);
    fakeDocument.visibilityState = 'visible';
    docListeners.get('visibilitychange')!();
    expect(music.musicStatus().state).toBe('playing');
  });

  it('화면을 떠나면(stopMusic) 타이머가 남지 않는다', () => {
    music.applyMusicSettings(true, 0.2);
    start();
    music.stopMusic();
    sound.stopSoundscape();
    expect(vi.getTimerCount()).toBe(0);
    expect(music.musicStatus().state).toBe('none');
  });
});
