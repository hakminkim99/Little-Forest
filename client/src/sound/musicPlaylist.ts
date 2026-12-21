/**
 * 업데이트 25-A: 장소별 배경음악 곡 표 — 곡을 바꾸려면 **이 파일의 MUSIC_PLAYLIST 만** 고친다.
 *
 * 값:
 *  - 'synth:<곡 id>' → 음원 없이 합성하는 곡 (songs.ts: morning·afternoon·night·village·mine·adventure)
 *  - 'file:<이름>'   → client/public/music/<이름> 의 음원 파일 (mp3 권장). 없거나 못 틀면 그 장소의 합성 곡이 대신 나온다
 *
 * 지금 client/public/music 의 mp3 는 내 PC 에서만 쓰는 임시 곡이라 git 에 올리지 않는다 (.gitignore).
 * 배포된 게임에는 파일이 없으니 합성 곡(FALLBACK_SONGS)이 나온다. 넣는 방법은 client/public/music/README.md.
 */
import type { DayPhase } from '../game/environment/dayNight';
import { ADVENTURE_SONG, MINE_SONG, VILLAGE, songById, type Song } from './songs';

/** 장소 묶음 */
export type MusicPlace = 'village' | 'mine' | 'adventure';
export type TrackValue = `synth:${string}` | `file:${string}`;

export interface MusicPlaylist {
  /** 마을·집·발코니·숨바꼭질 숲 — 시간대마다 따로 정할 수 있다 */
  village: Record<DayPhase, TrackValue>;
  /** 광산 1층·깊은 광산 */
  mine: TrackValue;
  /** 모험의 숲·수정 동굴 */
  adventure: TrackValue;
}

export const MUSIC_PLAYLIST: MusicPlaylist = {
  village: { morning: 'file:village.mp3', day: 'file:village.mp3', night: 'file:village.mp3' },
  mine: 'file:mine.mp3',
  adventure: 'file:adventure.mp3',
};

/** 파일을 못 쓸 때 나오는 합성 곡 (마을은 시간대와 상관없이 "숲속 마을 산책") */
export const FALLBACK_SONGS: Record<MusicPlace, Song> = { village: VILLAGE, mine: MINE_SONG, adventure: ADVENTURE_SONG };

/** 서버의 공간 이름 → 장소 묶음 */
export function placeForSpace(space: string): MusicPlace {
  if (space === 'mine' || space === 'mine2') return 'mine';
  if (space === 'adventure' || space === 'cave') return 'adventure';
  return 'village';
}

export type Track = { kind: 'synth'; key: string; song: Song } | { kind: 'file'; key: string; url: string; fallback: Song };

/** 음원 파일 주소 (배포 경로가 바뀌어도 맞게) */
export function musicFileUrl(name: string): string {
  const base = (import.meta.env?.BASE_URL as string | undefined) ?? '/';
  return `${base.endsWith('/') ? base : `${base}/`}music/${name}`;
}

/** 지금 시간대·장소에 틀 곡 */
export function trackFor(phase: DayPhase, place: MusicPlace, playlist: MusicPlaylist = MUSIC_PLAYLIST): Track {
  const value = place === 'village' ? playlist.village[phase] : playlist[place];
  const fallback = FALLBACK_SONGS[place];
  if (value.startsWith('file:')) {
    const url = musicFileUrl(value.slice('file:'.length));
    return { kind: 'file', key: `file:${url}`, url, fallback };
  }
  const song = songById(value.slice('synth:'.length)) ?? fallback;
  return { kind: 'synth', key: `synth:${song.id}`, song };
}
