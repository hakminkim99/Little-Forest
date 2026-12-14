/**
 * 업데이트 7-B: 시간대가 바뀌면 곡이 크로스페이드로 바뀐다 (게임과 연결하는 부분)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeAudioContext, asAudioContext } from './testing/fakeAudioContext';

const holder = vi.hoisted(() => ({ ctx: null as unknown }));
vi.mock('./soundscape', () => ({ getSoundContext: () => holder.ctx }));

const { CROSSFADE_SECONDS, applyMusicSettings, musicStatus, setMusicPhase, startMusic, stopMusic } = await import('./music');

beforeEach(() => {
  vi.useFakeTimers();
  holder.ctx = asAudioContext(new FakeAudioContext());
});
afterEach(() => {
  stopMusic();
  vi.useRealTimers();
});

const ctx = () => holder.ctx as unknown as FakeAudioContext;

describe('시간대별 곡 바꾸기 (업데이트 7-B)', () => {
  it('낮 곡을 듣다가 밤이 되면: 앞 곡은 천천히 작아지고 밤 곡이 천천히 커진다. 다 작아지면 앞 곡 정리', () => {
    applyMusicSettings(true, 0.5);
    setMusicPhase('day');
    startMusic();
    expect(musicStatus()).toMatchObject({ state: 'playing', song: 'afternoon', retiring: 0 });
    const oldBus = ctx().gains[0];

    const before = ctx().gains.length;
    setMusicPhase('night');
    expect(musicStatus()).toMatchObject({ state: 'playing', song: 'night', retiring: 1 });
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
    expect(musicStatus().song).toBe('night');
  });

  it('음악을 꺼 두었으면 곡만 바꿔 두고 소리는 내지 않는다. 다시 켜면 그 시간대 곡', () => {
    applyMusicSettings(false, 0.5);
    setMusicPhase('day');
    startMusic();
    setMusicPhase('morning');
    expect(musicStatus()).toMatchObject({ song: 'morning', retiring: 0 });
    expect(musicStatus().state).not.toBe('playing');
    applyMusicSettings(true, 0.5);
    expect(musicStatus()).toMatchObject({ state: 'playing', song: 'morning' });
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
