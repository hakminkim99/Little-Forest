/** 배경음악 설정 (5단계): 기본값, 범위 맞추기, 저장·복원 */
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MUSIC_ON,
  DEFAULT_MUSIC_VOLUME,
  DEFAULT_PLAYER_SETTINGS,
  clampMusicVolume,
  resolveMusicSettings,
  sanitizePlayerSettings,
} from './progress';

describe('배경음악 기본값', () => {
  it('처음 쓰는 사람: 켜짐, 20%', () => {
    expect(DEFAULT_MUSIC_ON).toBe(true);
    expect(DEFAULT_MUSIC_VOLUME).toBe(0.2);
    expect(resolveMusicSettings(DEFAULT_PLAYER_SETTINGS)).toEqual({ musicOn: true, musicVolume: 0.2 });
    expect(resolveMusicSettings({})).toEqual({ musicOn: true, musicVolume: 0.2 });
  });

  it('예전 설정에서 소리를 꺼 둔 사람에게는 갑자기 음악을 틀지 않는다', () => {
    expect(resolveMusicSettings({ soundOn: false }).musicOn).toBe(false);
    expect(resolveMusicSettings({ soundOn: false, musicOn: true }).musicOn).toBe(true);
    expect(resolveMusicSettings({ soundOn: true, musicOn: false }).musicOn).toBe(false);
  });
});

describe('배경음악 크기 범위', () => {
  it('0..1 로 자르고 0.01 단위로 맞춘다', () => {
    expect(clampMusicVolume(-1)).toBe(0);
    expect(clampMusicVolume(5)).toBe(1);
    expect(clampMusicVolume(0.35)).toBe(0.35);
    expect(clampMusicVolume(0.123456)).toBe(0.12);
  });
  it('숫자가 아니면 기본값', () => {
    expect(clampMusicVolume('0.5')).toBe(0.2);
    expect(clampMusicVolume(NaN)).toBe(0.2);
    expect(clampMusicVolume(Infinity)).toBe(0.2);
    expect(clampMusicVolume(undefined)).toBe(0.2);
  });
});

describe('저장·복원 (서버가 받는 설정 검사)', () => {
  it('음악 칸을 지키고 모르는 칸은 버린다', () => {
    expect(sanitizePlayerSettings({ musicOn: false, musicVolume: 0.55, isAdmin: true })).toEqual({
      mutedUserIds: [],
      chatOpen: true,
      soundOn: true,
      musicOn: false,
      musicVolume: 0.55,
    });
  });
  it('크기가 범위를 벗어나면 맞춰서 저장', () => {
    expect(sanitizePlayerSettings({ musicVolume: 3 })?.musicVolume).toBe(1);
    expect(sanitizePlayerSettings({ musicVolume: -0.5 })?.musicVolume).toBe(0);
  });
  it('잘못된 모양은 거부', () => {
    expect(sanitizePlayerSettings({ musicOn: 'yes' })).toBeNull();
    expect(sanitizePlayerSettings({ musicVolume: '50%' })).toBeNull();
    expect(sanitizePlayerSettings({ musicVolume: null })).toBeNull();
  });
  it('예전 설정(음악 칸 없음)은 모양이 그대로', () => {
    expect(sanitizePlayerSettings({ chatOpen: false, soundOn: false })).toEqual({ mutedUserIds: [], chatOpen: false, soundOn: false });
  });
  it('저장 → 다시 읽기 해도 값이 같다', () => {
    const saved = sanitizePlayerSettings({ soundOn: true, musicOn: true, musicVolume: 0.65 })!;
    const restored = sanitizePlayerSettings(JSON.parse(JSON.stringify(saved)))!;
    expect(restored).toEqual(saved);
    expect(resolveMusicSettings(restored)).toEqual({ musicOn: true, musicVolume: 0.65 });
  });
});
