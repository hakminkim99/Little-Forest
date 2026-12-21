/**
 * 업데이트 25-A: 장소별 곡 표
 */
import { describe, expect, it } from 'vitest';
import { FALLBACK_SONGS, MUSIC_PLAYLIST, musicFileUrl, placeForSpace, trackFor } from './musicPlaylist';
import { ADVENTURE_SONG, MINE_SONG, MORNING, VILLAGE } from './songs';

describe('장소별 곡 표 (업데이트 25-A)', () => {
  it('공간 → 장소: 광산 둘은 광산, 숲·동굴은 모험, 나머지(마을·집·발코니·숨바꼭질)는 마을', () => {
    expect(placeForSpace('mine')).toBe('mine');
    expect(placeForSpace('mine2')).toBe('mine');
    expect(placeForSpace('adventure')).toBe('adventure');
    expect(placeForSpace('cave')).toBe('adventure');
    for (const s of ['', 'house-peach', 'home:00000000-0000-4000-8000-000000000000', 'hide', 'hideSeek']) expect(placeForSpace(s)).toBe('village');
  });

  it('기본 표: 마을은 아침·낮·밤 모두 village.mp3, 광산 mine.mp3, 숲 adventure.mp3. 못 쓰면 장소의 합성 곡', () => {
    for (const phase of ['morning', 'day', 'night'] as const) {
      expect(trackFor(phase, 'village')).toEqual({ kind: 'file', key: `file:${musicFileUrl('village.mp3')}`, url: musicFileUrl('village.mp3'), fallback: VILLAGE });
    }
    expect(trackFor('day', 'mine')).toMatchObject({ kind: 'file', url: musicFileUrl('mine.mp3'), fallback: MINE_SONG });
    expect(trackFor('night', 'adventure')).toMatchObject({ kind: 'file', url: musicFileUrl('adventure.mp3'), fallback: ADVENTURE_SONG });
    expect(MUSIC_PLAYLIST.mine).toBe('file:mine.mp3');
    expect(FALLBACK_SONGS).toEqual({ village: VILLAGE, mine: MINE_SONG, adventure: ADVENTURE_SONG });
    expect(musicFileUrl('mine.mp3')).toMatch(/\/music\/mine\.mp3$/);
  });

  it('합성 값이면 그 곡, 모르는 id 면 장소의 합성 곡', () => {
    const list = { village: { morning: 'synth:morning', day: 'synth:afternoon', night: 'synth:night' }, mine: 'synth:mine', adventure: 'synth:없는곡' } as const;
    expect(trackFor('morning', 'village', list)).toEqual({ kind: 'synth', key: 'synth:morning', song: MORNING });
    expect(trackFor('day', 'mine', list)).toEqual({ kind: 'synth', key: 'synth:mine', song: MINE_SONG });
    expect(trackFor('day', 'adventure', list)).toEqual({ kind: 'synth', key: 'synth:adventure', song: ADVENTURE_SONG });
  });
});
