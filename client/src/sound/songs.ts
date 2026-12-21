/**
 * 배경음악 곡들 — 음원 파일 없이 WebAudio 로 합성하는 오리지널 곡 (모두 직접 만든 선율).
 *  - 🌅 아침 "이슬 맺힌 아침" (업데이트 7-B): C 장조, 4/4, 84 BPM, 16마디. 칼림바·마림바가 통통, 작은 새소리 장식음
 *  - ☀️ 낮 "작은 숲의 오후" (업데이트 5단계): F 장조, 4/4, 72 BPM, 16마디 — 원래 곡 그대로
 *  - 🌙 밤 "반딧불 자장가" (업데이트 7-B): G 장조, 3/4, 60 BPM, 16마디. 오르골이 노래하는 잔잔한 자장가 (조금 작게)
 * 업데이트 25-A: 장소별 곡 3개 (musicPlaylist.ts 의 곡 표에서 고른다)
 *  - 🏡 마을 "숲속 마을 산책": A 장조, 4/4, 74 BPM, 16마디. 마림바가 8분음표로 쉬지 않고 통통, 피아노 선율
 *  - ⛏️ 광산 "반짝이는 굴속": D 도리안, 4/4, 66 BPM, 16마디. 듬성듬성한 칼림바와 낮은 저음, 물방울 같은 벨
 *  - 🌲 모험 "숲길 모험": F# 단조, 4/4, 92 BPM, 20마디. 8분음표 마림바와 통통 튀는 저음, 뒤로 갈수록 커진다
 *  임시 mp3 (client/public/music, 커밋하지 않음)의 빠르기·조·밝기·음 밀도를 재서 분위기만 맞췄고, 선율과 화음은 새로 만들었다.
 * 모든 곡은 마지막 마디가 처음 화음으로 풀리며 이어져 반복 이음매가 매끄럽다.
 */
import type { DayPhase } from '../game/environment/dayNight';

export type Instrument = 'piano' | 'kalimba' | 'marimba' | 'bell' | 'pad' | 'bass' | 'musicbox' | 'chirp';
export interface MusicNote {
  /** 곡 안의 박 위치 (0..한 바퀴 박 수) */
  beat: number;
  /** MIDI 음 번호 (60 = 가운데 도) */
  midi: number;
  /** 길이 (박) */
  dur: number;
  inst: Instrument;
  /** 세기 0..1 */
  vel: number;
  /** 주제 선율 — 반복마다 곡의 themeAlt 악기와 번갈아 쓴다 */
  theme?: boolean;
}

export type SongId = 'morning' | 'afternoon' | 'night' | 'village' | 'mine' | 'adventure';
export interface Song {
  id: SongId;
  title: string;
  bpm: number;
  beatsPerBar: number;
  bars: number;
  /** 한 바퀴 박 수 */
  loopBeats: number;
  /** 음표 (박 순서) */
  notes: readonly MusicNote[];
  /** 곡 전체 크기 (1 = 기본). 밤 자장가는 조금 작게 */
  level: number;
  /** 반복할 때마다 주제 선율을 이 악기로 번갈아 */
  themeAlt: Instrument;
  /** 쓰는 음계 (0=C … 11=B) — 테스트용 */
  scale: readonly number[];
}

/** 음 이름 → MIDI ("C4" = 60, "Bb3", "F#5") */
export function m(name: string): number {
  const match = /^([A-G])(#|b)?(-?\d)$/.exec(name);
  if (!match) throw new Error(`음 이름이 이상해요: ${name}`);
  const base = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[match[1] as 'C'];
  const acc = match[2] === '#' ? 1 : match[2] === 'b' ? -1 : 0;
  return (Number(match[3]) + 1) * 12 + base + acc;
}

function song(def: Omit<Song, 'loopBeats' | 'notes'>, notes: MusicNote[]): Song {
  const loopBeats = def.bars * def.beatsPerBar;
  return { ...def, loopBeats, notes: notes.sort((a, b) => a.beat - b.beat) };
}

// ───────────── ☀️ 낮: "작은 숲의 오후" (원래 곡) ─────────────

/** 마디별 화음: [패드 음들, 저음 근음, 저음 5음, 마림바 분산화음] */
const AFTERNOON_CHORDS: [string[], string, string, string[]][] = [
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
const AFTERNOON_MELODY: [number, string, number][][] = [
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
const AFTERNOON_BELLS: [number, number, string][] = [
  [0, 0, 'C6'], [4, 0, 'A5'], [7, 3, 'E6'], [8, 0, 'D6'], [12, 0, 'D6'], [14, 2, 'C6'], [15, 3.5, 'F6'],
];

function buildAfternoon(): MusicNote[] {
  const notes: MusicNote[] = [];
  AFTERNOON_CHORDS.forEach(([pad, root, fifth, arp], bar) => {
    const b0 = bar * 4;
    // 패드: 마디 내내 (조금 겹쳐서 화음이 이어지게)
    for (const n of pad) notes.push({ beat: b0, midi: m(n), dur: 4.3, inst: 'pad', vel: 0.55 });
    // 저음: 근음 2박 + 5음 2박 (마지막 마디는 근음 길게)
    notes.push({ beat: b0, midi: m(root), dur: bar === 15 ? 4 : 2, inst: 'bass', vel: 0.75 });
    if (bar !== 15) notes.push({ beat: b0 + 2, midi: m(fifth), dur: 2, inst: 'bass', vel: 0.55 });
    // 마림바: A 는 듬성듬성(2·4박), B 는 살랑살랑(엇박 분산화음)
    const offsets = bar < 8 ? [1, 3] : [0.5, 1.5, 2.5, 3.5];
    offsets.forEach((o, i) => notes.push({ beat: b0 + o, midi: m(arp[i % arp.length]), dur: 0.5, inst: 'marimba', vel: bar < 8 ? 0.45 : 0.55 }));
    // 멜로디
    for (const [beat, n, dur] of AFTERNOON_MELODY[bar]) {
      notes.push({ beat: b0 + beat, midi: m(n), dur, inst: bar < 8 ? 'piano' : 'kalimba', vel: 0.8, theme: bar < 8 });
    }
  });
  for (const [bar, beat, n] of AFTERNOON_BELLS) notes.push({ beat: bar * 4 + beat, midi: m(n), dur: 2, inst: 'bell', vel: 0.6 });
  return notes.sort((a, b) => a.beat - b.beat);
}


// ───────────── 🌅 아침: "이슬 맺힌 아침" ─────────────
// A(1~8): 칼림바가 통통 튀는 주제 (반복마다 피아노와 번갈아), 마림바는 4분음표
// B(9~16): 조금 높게 대답, 마림바가 엇박으로 살랑. 작은 새소리(짧게 위로 미끄러지는 음)가 가끔

/** 마디별 [패드 음들, 저음 근음, 저음 5음, 마림바 분산화음] */
const MORNING_CHORDS: [string[], string, string, string[]][] = [
  [['E3', 'G3', 'C4'], 'C3', 'G2', ['C5', 'E5', 'G5', 'E5']], //  1 C
  [['D3', 'G3', 'B3'], 'G2', 'D3', ['B4', 'D5', 'G5', 'D5']], //  2 G
  [['E3', 'A3', 'C4'], 'A2', 'E3', ['A4', 'C5', 'E5', 'C5']], //  3 Am
  [['F3', 'A3', 'C4'], 'F2', 'C3', ['A4', 'C5', 'F5', 'C5']], //  4 F
  [['E3', 'G3', 'C4'], 'C3', 'G2', ['C5', 'E5', 'G5', 'E5']], //  5 C
  [['F3', 'A3', 'C4'], 'F2', 'C3', ['A4', 'C5', 'F5', 'C5']], //  6 F
  [['D3', 'F3', 'C4'], 'D3', 'A2', ['D5', 'F5', 'A4', 'C5']], //  7 Dm7
  [['D3', 'G3', 'B3'], 'G2', 'D3', ['G4', 'B4', 'D5', 'B4']], //  8 G
  [['F3', 'A3', 'C4'], 'F2', 'C3', ['F4', 'A4', 'C5', 'A4']], //  9 F
  [['D3', 'G3', 'B3'], 'G2', 'D3', ['G4', 'B4', 'D5', 'B4']], // 10 G
  [['E3', 'G3', 'B3'], 'E3', 'B2', ['E4', 'G4', 'B4', 'G4']], // 11 Em
  [['E3', 'A3', 'C4'], 'A2', 'E3', ['A4', 'C5', 'E5', 'C5']], // 12 Am
  [['D3', 'F3', 'C4'], 'D3', 'A2', ['D4', 'F4', 'A4', 'C5']], // 13 Dm7
  [['D3', 'G3', 'B3'], 'G2', 'D3', ['G4', 'B4', 'D5', 'G5']], // 14 G
  [['E3', 'A3', 'C4'], 'F2', 'C3', ['F4', 'A4', 'C5', 'E5']], // 15 Fmaj7
  [['F3', 'C4', 'D4'], 'G2', 'D3', ['G4', 'C5', 'D5', 'F5']], // 16 G7sus4 → 처음 C 로
];

const MORNING_MELODY: [number, string, number][][] = [
  [[0, 'E5', 0.5], [0.5, 'G5', 0.5], [1, 'C6', 1], [2, 'G5', 1], [3, 'E5', 1]],
  [[0, 'D5', 0.5], [0.5, 'G5', 0.5], [1, 'B5', 1], [2, 'A5', 0.5], [2.5, 'G5', 0.5], [3, 'D5', 1]],
  [[0, 'C5', 0.5], [0.5, 'E5', 0.5], [1, 'A5', 1.5], [2.5, 'G5', 0.5], [3, 'E5', 1]],
  [[0, 'F5', 1], [1, 'A5', 0.5], [1.5, 'G5', 0.5], [2, 'F5', 1], [3, 'E5', 1]],
  [[0, 'E5', 0.5], [0.5, 'G5', 0.5], [1, 'C6', 1], [2, 'D6', 0.5], [2.5, 'C6', 0.5], [3, 'G5', 1]],
  [[0, 'A5', 1.5], [1.5, 'G5', 0.5], [2, 'F5', 1], [3, 'A5', 1]],
  [[0, 'F5', 0.5], [0.5, 'E5', 0.5], [1, 'D5', 1], [2, 'C5', 0.5], [2.5, 'D5', 0.5], [3, 'F5', 1]],
  [[0, 'G5', 1], [1, 'B5', 1], [2, 'D6', 2]],
  [[0, 'A5', 0.5], [0.5, 'C6', 0.5], [1, 'F5', 1], [2, 'A5', 1], [3, 'C6', 1]],
  [[0, 'B5', 0.5], [0.5, 'D6', 0.5], [1, 'G5', 1], [2, 'B5', 1], [3, 'D6', 1]],
  [[0, 'E6', 1.5], [1.5, 'D6', 0.5], [2, 'B5', 1], [3, 'G5', 1]],
  [[0, 'A5', 1.5], [1.5, 'B5', 0.5], [2, 'C6', 2]],
  [[0, 'D6', 0.5], [0.5, 'C6', 0.5], [1, 'A5', 1], [2, 'F5', 1], [3, 'A5', 1]],
  [[0, 'G5', 0.5], [0.5, 'A5', 0.5], [1, 'B5', 1], [2, 'D6', 1], [3, 'B5', 1]],
  [[0, 'C6', 1.5], [1.5, 'A5', 0.5], [2, 'G5', 1], [3, 'E5', 1]],
  [[0, 'F5', 1], [1, 'D5', 1], [2, 'G5', 2]],
];

/** 작은 벨 [마디, 박, 음] */
const MORNING_BELLS: [number, number, string][] = [
  [0, 0, 'G6'], [4, 0, 'E6'], [8, 0, 'C6'], [12, 0, 'D6'], [15, 2, 'B5'],
];

/** 새소리 [마디, 박, 첫 음, 둘째 음] — 짧은 음 두 개가 짹짹 */
const MORNING_CHIRPS: [number, number, string, string][] = [
  [1, 3.5, 'G6', 'A6'], [5, 3.25, 'A6', 'B6'], [9, 3.5, 'G6', 'A6'], [13, 3.25, 'E6', 'G6'],
];

function buildMorning(): MusicNote[] {
  const notes: MusicNote[] = [];
  MORNING_CHORDS.forEach(([pad, root, fifth, arp], bar) => {
    const b0 = bar * 4;
    for (const n of pad) notes.push({ beat: b0, midi: m(n), dur: 4.2, inst: 'pad', vel: 0.45 });
    notes.push({ beat: b0, midi: m(root), dur: bar === 15 ? 4 : 2, inst: 'bass', vel: 0.65 });
    if (bar !== 15) notes.push({ beat: b0 + 2, midi: m(fifth), dur: 2, inst: 'bass', vel: 0.5 });
    // A 는 4분음표로 통통, B 는 엇박으로 살랑
    const offsets = bar < 8 ? [1, 2, 3] : [0.5, 1.5, 2.5, 3.5];
    offsets.forEach((o, i) => notes.push({ beat: b0 + o, midi: m(arp[i % arp.length]), dur: 0.5, inst: 'marimba', vel: bar < 8 ? 0.4 : 0.5 }));
    for (const [beat, n, dur] of MORNING_MELODY[bar]) {
      notes.push({ beat: b0 + beat, midi: m(n), dur, inst: 'kalimba', vel: 0.8, theme: bar < 8 });
    }
  });
  for (const [bar, beat, n] of MORNING_BELLS) notes.push({ beat: bar * 4 + beat, midi: m(n), dur: 2, inst: 'bell', vel: 0.55 });
  for (const [bar, beat, a, b] of MORNING_CHIRPS) {
    notes.push({ beat: bar * 4 + beat, midi: m(a), dur: 0.12, inst: 'chirp', vel: 0.7 });
    notes.push({ beat: bar * 4 + beat + 0.25, midi: m(b), dur: 0.12, inst: 'chirp', vel: 0.55 });
  }
  return notes;
}

// ───────────── 🌙 밤: "반딧불 자장가" ─────────────
// 3/4 박자 자장가. 오르골이 노래하고(반복마다 부드러운 피아노와 번갈아), 칼림바가 2·3박에 살짝 화음을 짚는다

/** 마디별 [패드 음들, 저음, 칼림바 2·3박 화음 음] */
const NIGHT_CHORDS: [string[], string, string[]][] = [
  [['D3', 'G3', 'B3'], 'G2', ['B3', 'D4']], //  1 G
  [['E3', 'G3', 'B3'], 'E2', ['G3', 'B3']], //  2 Em
  [['E3', 'G3', 'C4'], 'C3', ['G3', 'E4']], //  3 C
  [['D3', 'F#3', 'A3'], 'D3', ['A3', 'D4']], //  4 D
  [['D3', 'G3', 'B3'], 'G2', ['B3', 'D4']], //  5 G
  [['D3', 'F#3', 'B3'], 'B2', ['F#3', 'D4']], //  6 Bm
  [['E3', 'G3', 'C4'], 'C3', ['G3', 'E4']], //  7 C
  [['D3', 'F#3', 'C4'], 'D3', ['A3', 'C4']], //  8 D7
  [['E3', 'G3', 'B3'], 'E2', ['G3', 'B3']], //  9 Em
  [['E3', 'G3', 'C4'], 'C3', ['G3', 'E4']], // 10 C
  [['D3', 'G3', 'B3'], 'G2', ['B3', 'D4']], // 11 G
  [['D3', 'F#3', 'A3'], 'D3', ['A3', 'D4']], // 12 D
  [['E3', 'G3', 'C4'], 'C3', ['G3', 'E4']], // 13 C
  [['D3', 'G3', 'B3'], 'G2', ['B3', 'D4']], // 14 G
  [['E3', 'G3', 'C4'], 'A2', ['C4', 'E4']], // 15 Am7
  [['D3', 'G3', 'C4'], 'D3', ['A3', 'C4']], // 16 D7sus4 → 처음 G 로
];

const NIGHT_MELODY: [number, string, number][][] = [
  [[0, 'B4', 2], [2, 'D5', 1]],
  [[0, 'E5', 1.5], [1.5, 'D5', 0.5], [2, 'B4', 1]],
  [[0, 'C5', 2], [2, 'E5', 1]],
  [[0, 'D5', 3]],
  [[0, 'B4', 1], [1, 'D5', 1], [2, 'G5', 1]],
  [[0, 'F#5', 1.5], [1.5, 'E5', 0.5], [2, 'D5', 1]],
  [[0, 'E5', 1], [1, 'D5', 1], [2, 'C5', 1]],
  [[0, 'A4', 2], [2, 'C5', 1]],
  [[0, 'B4', 1.5], [1.5, 'G4', 0.5], [2, 'B4', 1]],
  [[0, 'C5', 1], [1, 'E5', 1], [2, 'G5', 1]],
  [[0, 'D5', 2], [2, 'B4', 1]],
  [[0, 'A4', 1], [1, 'D5', 1], [2, 'F#5', 1]],
  [[0, 'G5', 1.5], [1.5, 'E5', 0.5], [2, 'C5', 1]],
  [[0, 'D5', 1], [1, 'B4', 1], [2, 'G4', 1]],
  [[0, 'A4', 1], [1, 'C5', 1], [2, 'E5', 1]],
  [[0, 'D5', 3]],
];

/** 별처럼 반짝이는 벨 [마디, 박, 음] */
const NIGHT_BELLS: [number, number, string][] = [
  [0, 0, 'D6'], [7, 2, 'A5'], [8, 0, 'B5'], [15, 1, 'C6'],
];

function buildNight(): MusicNote[] {
  const notes: MusicNote[] = [];
  NIGHT_CHORDS.forEach(([pad, bass, chord], bar) => {
    const b0 = bar * 3;
    for (const n of pad) notes.push({ beat: b0, midi: m(n), dur: 3.3, inst: 'pad', vel: 0.5 });
    notes.push({ beat: b0, midi: m(bass), dur: 3, inst: 'bass', vel: 0.5 });
    // 2·3박: 칼림바가 화음 두 음을 살짝 (흔들의자처럼 쿵-짝-짝)
    for (const beat of [1, 2]) for (const n of chord) notes.push({ beat: b0 + beat, midi: m(n), dur: 0.9, inst: 'kalimba', vel: 0.28 });
    for (const [beat, n, dur] of NIGHT_MELODY[bar]) {
      notes.push({ beat: b0 + beat, midi: m(n), dur, inst: 'musicbox', vel: 0.8, theme: true });
    }
  });
  for (const [bar, beat, n] of NIGHT_BELLS) notes.push({ beat: bar * 3 + beat, midi: m(n), dur: 2, inst: 'bell', vel: 0.45 });
  return notes;
}

// ───────────── 업데이트 25-A: 장소별 곡 ─────────────

/** 마디별 [패드 음들, 저음 근음, 저음 5음] */
type PlaceChord = [string[], string, string];
type Melody = [number, string, number][][];

/** 화음의 패드 음을 한 옥타브 올려 분산화음 음으로 (아래→위→가운데) */
function arpOf(pad: string[]): number[] {
  const up = pad.map((n) => m(n) + 12);
  return [up[0], up[1], up[2], up[1]];
}

// ── 🏡 마을: "숲속 마을 산책" — A 장조, 8분음표 마림바가 내내 통통 (촘촘하고 밝게) ──
const VILLAGE_CHORDS: PlaceChord[] = [
  [['E3', 'A3', 'C#4'], 'A2', 'E3'], //  1 A
  [['E3', 'G#3', 'B3'], 'E2', 'B2'], //  2 E
  [['F#3', 'A3', 'C#4'], 'F#2', 'C#3'], //  3 F#m
  [['D3', 'F#3', 'A3'], 'D2', 'A2'], //  4 D
  [['E3', 'A3', 'C#4'], 'A2', 'E3'], //  5 A
  [['D3', 'F#3', 'A3'], 'D2', 'A2'], //  6 D
  [['D3', 'F#3', 'A3'], 'B2', 'F#2'], //  7 Bm7
  [['E3', 'G#3', 'B3'], 'E2', 'B2'], //  8 E
  [['D3', 'F#3', 'A3'], 'D2', 'A2'], //  9 D
  [['E3', 'G#3', 'B3'], 'E2', 'B2'], // 10 E
  [['E3', 'G#3', 'C#4'], 'C#3', 'G#2'], // 11 C#m
  [['F#3', 'A3', 'C#4'], 'F#2', 'C#3'], // 12 F#m
  [['D3', 'F#3', 'A3'], 'B2', 'F#2'], // 13 Bm7
  [['E3', 'G#3', 'B3'], 'E2', 'B2'], // 14 E
  [['C#3', 'F#3', 'A3'], 'D2', 'A2'], // 15 Dmaj7
  [['E3', 'A3', 'B3'], 'E2', 'B2'], // 16 Esus4 → 처음 A 로
];
const VILLAGE_MELODY: Melody = [
  // A — 피아노 (반복마다 칼림바)
  [[0, 'E5', 1], [1, 'C#5', 0.5], [1.5, 'E5', 0.5], [2, 'A5', 1.5], [3.5, 'G#5', 0.5]],
  [[0, 'B5', 1], [1, 'G#5', 1], [2, 'E5', 1.5], [3.5, 'F#5', 0.5]],
  [[0, 'A5', 0.5], [0.5, 'G#5', 0.5], [1, 'F#5', 1], [2, 'C#5', 1], [3, 'E5', 1]],
  [[0, 'F#5', 1.5], [1.5, 'E5', 0.5], [2, 'D5', 2]],
  [[0, 'E5', 1], [1, 'A5', 0.5], [1.5, 'B5', 0.5], [2, 'C#6', 1.5], [3.5, 'B5', 0.5]],
  [[0, 'A5', 1], [1, 'F#5', 1], [2, 'D5', 1], [3, 'F#5', 1]],
  [[0, 'D5', 0.5], [0.5, 'F#5', 0.5], [1, 'B5', 1], [2, 'A5', 0.5], [2.5, 'F#5', 0.5], [3, 'D5', 1]],
  [[0, 'E5', 1.5], [1.5, 'F#5', 0.5], [2, 'G#5', 2]],
  // B — 칼림바가 조금 높게 대답
  [[0, 'A5', 0.5], [0.5, 'B5', 0.5], [1, 'A5', 1], [2, 'F#5', 0.5], [2.5, 'A5', 0.5], [3, 'D6', 1]],
  [[0, 'B5', 1.5], [1.5, 'G#5', 0.5], [2, 'E5', 1], [3, 'B5', 1]],
  [[0, 'C#6', 0.5], [0.5, 'B5', 0.5], [1, 'G#5', 1], [2, 'E5', 1], [3, 'G#5', 1]],
  [[0, 'A5', 1.5], [1.5, 'C#6', 0.5], [2, 'F#5', 2]],
  [[0, 'D6', 1], [1, 'C#6', 0.5], [1.5, 'B5', 0.5], [2, 'A5', 1], [3, 'F#5', 1]],
  [[0, 'G#5', 0.5], [0.5, 'A5', 0.5], [1, 'B5', 1], [2, 'E6', 2]],
  [[0, 'C#6', 1.5], [1.5, 'A5', 0.5], [2, 'F#5', 1], [3, 'A5', 1]],
  [[0, 'B5', 2], [2, 'A5', 1], [3, 'E5', 1]],
];
const VILLAGE_BELLS: [number, number, string][] = [
  [0, 0, 'E6'], [4, 0, 'C#6'], [8, 0, 'A6'], [12, 0, 'F#6'], [15, 2, 'B6'],
];

function buildVillage(): MusicNote[] {
  const notes: MusicNote[] = [];
  const last = VILLAGE_CHORDS.length - 1;
  VILLAGE_CHORDS.forEach(([pad, root, fifth], bar) => {
    const b0 = bar * 4;
    for (const n of pad) notes.push({ beat: b0, midi: m(n), dur: 4.2, inst: 'pad', vel: 0.45 });
    // 저음: 근음 2박 + 5음 1.5박 + 다음 마디로 통 튀는 근음 (마지막 마디는 근음 길게)
    if (bar === last) notes.push({ beat: b0, midi: m(root), dur: 4, inst: 'bass', vel: 0.7 });
    else {
      notes.push({ beat: b0, midi: m(root), dur: 2, inst: 'bass', vel: 0.72 });
      notes.push({ beat: b0 + 2, midi: m(fifth), dur: 1.5, inst: 'bass', vel: 0.55 });
      notes.push({ beat: b0 + 3.5, midi: m(root), dur: 0.5, inst: 'bass', vel: 0.45 });
    }
    // 마림바: 8분음표 8개, 쉬지 않고 통통 (B 는 조금 더 또렷하게)
    const arp = arpOf(pad);
    for (let i = 0; i < 8; i++) notes.push({ beat: b0 + i * 0.5, midi: arp[i % 4], dur: 0.5, inst: 'marimba', vel: bar < 8 ? 0.38 : 0.46 });
    for (const [beat, n, dur] of VILLAGE_MELODY[bar]) {
      notes.push({ beat: b0 + beat, midi: m(n), dur, inst: bar < 8 ? 'piano' : 'kalimba', vel: 0.8, theme: bar < 8 });
    }
  });
  for (const [bar, beat, n] of VILLAGE_BELLS) notes.push({ beat: bar * 4 + beat, midi: m(n), dur: 2, inst: 'bell', vel: 0.5 });
  return notes;
}

// ── ⛏️ 광산: "반짝이는 굴속" — D 도리안, 느리고 듬성듬성, 낮은 저음과 물방울 벨 (어둡지만 아늑하게) ──
const MINE_CHORDS: PlaceChord[] = [
  [['D3', 'F3', 'A3'], 'D2', 'A2'], //  1 Dm
  [['E3', 'G3', 'C4'], 'C2', 'G2'], //  2 C
  [['D3', 'F3', 'A3'], 'D2', 'A2'], //  3 Dm
  [['D3', 'G3', 'B3'], 'G2', 'D3'], //  4 G (도리안의 밝은 IV)
  [['D3', 'F3', 'A3'], 'D2', 'A2'], //  5 Dm
  [['E3', 'A3', 'C4'], 'A2', 'E2'], //  6 Am
  [['F3', 'A3', 'C4'], 'F2', 'C3'], //  7 F
  [['D3', 'G3', 'B3'], 'G2', 'D3'], //  8 G
  [['F3', 'A3', 'C4'], 'F2', 'C3'], //  9 F
  [['E3', 'G3', 'C4'], 'C2', 'G2'], // 10 C
  [['E3', 'A3', 'C4'], 'A2', 'E2'], // 11 Am
  [['D3', 'F3', 'A3'], 'D2', 'A2'], // 12 Dm
  [['E3', 'G3', 'B3'], 'E2', 'B2'], // 13 Em
  [['F3', 'A3', 'C4'], 'F2', 'C3'], // 14 F
  [['D3', 'G3', 'B3'], 'G2', 'D3'], // 15 G
  [['E3', 'A3', 'C4'], 'A2', 'E2'], // 16 Am → 처음 Dm 으로
];
const MINE_MELODY: Melody = [
  [[0, 'A4', 2], [2, 'F4', 1], [3, 'E4', 1]],
  [[0, 'G4', 1.5], [1.5, 'E4', 0.5], [2, 'C5', 2]],
  [[0, 'D5', 1], [1, 'C5', 1], [2, 'A4', 2]],
  [[0, 'B4', 1.5], [1.5, 'A4', 0.5], [2, 'G4', 2]],
  [[0, 'F4', 1], [1, 'A4', 1], [2, 'D5', 1.5], [3.5, 'E5', 0.5]],
  [[0, 'C5', 2], [2, 'B4', 1], [3, 'A4', 1]],
  [[0, 'A4', 1], [1, 'C5', 1], [2, 'F5', 2]],
  [[0, 'D5', 1.5], [1.5, 'C5', 0.5], [2, 'B4', 2]],
  [[0, 'C5', 0.5], [0.5, 'D5', 0.5], [1, 'F5', 1.5], [2.5, 'E5', 0.5], [3, 'C5', 1]],
  [[0, 'E5', 2], [2, 'G5', 1], [3, 'E5', 1]],
  [[0, 'A5', 1.5], [1.5, 'G5', 0.5], [2, 'E5', 2]],
  [[0, 'F5', 1], [1, 'E5', 1], [2, 'D5', 2]],
  [[0, 'B4', 1], [1, 'E5', 1], [2, 'G5', 1.5], [3.5, 'F5', 0.5]],
  [[0, 'E5', 1], [1, 'C5', 1], [2, 'A4', 2]],
  [[0, 'B4', 1], [1, 'D5', 1], [2, 'G5', 2]],
  [[0, 'E5', 2], [2, 'C5', 1], [3, 'A4', 1]],
];
/** 물방울 [마디, 박, 음] — 엇박에 똑, 높고 작게 */
const MINE_DROPS: [number, number, string][] = [
  [1, 2.5, 'A6'], [3, 3.5, 'E6'], [5, 1.5, 'D6'], [7, 3, 'C6'], [9, 2.5, 'G6'], [11, 1.5, 'E6'], [13, 3.5, 'B5'], [15, 2, 'A5'],
];

function buildMine(): MusicNote[] {
  const notes: MusicNote[] = [];
  MINE_CHORDS.forEach(([pad, root, fifth], bar) => {
    const b0 = bar * 4;
    for (const n of pad) notes.push({ beat: b0, midi: m(n), dur: 4.4, inst: 'pad', vel: 0.55 });
    // 저음: 마디마다 근음 하나를 길게, 짝수 마디는 3박에 5음으로 살짝 움직임
    notes.push({ beat: b0, midi: m(root), dur: bar % 2 === 1 ? 2.5 : 4, inst: 'bass', vel: 0.62 });
    if (bar % 2 === 1 && bar !== MINE_CHORDS.length - 1) notes.push({ beat: b0 + 2.5, midi: m(fifth), dur: 1.5, inst: 'bass', vel: 0.45 });
    // 마림바: 마디에 두 번만 톡, 톡 (뒤쪽 8마디는 하나 더)
    const arp = arpOf(pad);
    const offsets = bar < 8 ? [1.5, 3] : [1, 2.5, 3.5];
    offsets.forEach((o, i) => notes.push({ beat: b0 + o, midi: arp[(i + 1) % 4], dur: 0.5, inst: 'marimba', vel: 0.32 }));
    for (const [beat, n, dur] of MINE_MELODY[bar]) {
      notes.push({ beat: b0 + beat, midi: m(n), dur, inst: 'kalimba', vel: 0.8, theme: true });
    }
  });
  for (const [bar, beat, n] of MINE_DROPS) notes.push({ beat: bar * 4 + beat, midi: m(n), dur: 1.5, inst: 'bell', vel: 0.4 });
  return notes;
}

// ── 🌲 모험: "숲길 모험" — F# 단조, 8분음표 마림바 + 통통 튀는 저음, 뒤로 갈수록 커진다 ──
const ADVENTURE_CHORDS: PlaceChord[] = [
  [['F#3', 'A3', 'C#4'], 'F#2', 'C#3'], //  1 F#m
  [['D3', 'F#3', 'A3'], 'D2', 'A2'], //  2 D
  [['E3', 'A3', 'C#4'], 'A2', 'E2'], //  3 A
  [['E3', 'G#3', 'B3'], 'E2', 'B2'], //  4 E
  [['F#3', 'A3', 'C#4'], 'F#2', 'C#3'], //  5 F#m
  [['D3', 'F#3', 'A3'], 'D2', 'A2'], //  6 D
  [['E3', 'G#3', 'B3'], 'E2', 'B2'], //  7 E
  [['E3', 'G#3', 'C#4'], 'C#3', 'G#2'], //  8 C#m
  [['D3', 'F#3', 'B3'], 'B2', 'F#2'], //  9 Bm
  [['D3', 'F#3', 'A3'], 'D2', 'A2'], // 10 D
  [['E3', 'A3', 'C#4'], 'A2', 'E2'], // 11 A
  [['E3', 'G#3', 'B3'], 'E2', 'B2'], // 12 E
  [['F#3', 'A3', 'C#4'], 'F#2', 'C#3'], // 13 F#m
  [['E3', 'A3', 'C#4'], 'A2', 'E2'], // 14 A
  [['D3', 'F#3', 'A3'], 'D2', 'A2'], // 15 D
  [['E3', 'G#3', 'B3'], 'E2', 'B2'], // 16 E
  [['D3', 'F#3', 'B3'], 'B2', 'F#2'], // 17 Bm
  [['D3', 'F#3', 'A3'], 'D2', 'A2'], // 18 D
  [['E3', 'G#3', 'B3'], 'E2', 'B2'], // 19 E
  [['E3', 'G#3', 'C#4'], 'C#3', 'G#2'], // 20 C#m → 처음 F#m 으로
];
const ADVENTURE_MELODY: Melody = [
  // A (1~8) — 피아노가 씩씩하게 길을 나선다
  [[0, 'C#5', 1], [1, 'F#5', 1], [2, 'A5', 1.5], [3.5, 'G#5', 0.5]],
  [[0, 'F#5', 1], [1, 'D5', 0.5], [1.5, 'E5', 0.5], [2, 'F#5', 2]],
  [[0, 'E5', 1], [1, 'A5', 1], [2, 'C#6', 1], [3, 'B5', 1]],
  [[0, 'B5', 1.5], [1.5, 'A5', 0.5], [2, 'G#5', 2]],
  [[0, 'A5', 0.5], [0.5, 'G#5', 0.5], [1, 'F#5', 1], [2, 'C#5', 1], [3, 'F#5', 1]],
  [[0, 'A5', 1.5], [1.5, 'F#5', 0.5], [2, 'D5', 1], [3, 'E5', 1]],
  [[0, 'G#5', 1], [1, 'B5', 1], [2, 'E6', 1.5], [3.5, 'D6', 0.5]],
  [[0, 'C#6', 2], [2, 'B5', 1], [3, 'G#5', 1]],
  // B (9~20) — 조금 높게, 숲 깊이 들어갈수록 힘차게
  [[0, 'F#5', 0.5], [0.5, 'B5', 0.5], [1, 'D6', 1], [2, 'C#6', 0.5], [2.5, 'B5', 0.5], [3, 'F#5', 1]],
  [[0, 'A5', 1], [1, 'F#5', 1], [2, 'D6', 2]],
  [[0, 'C#6', 0.5], [0.5, 'B5', 0.5], [1, 'A5', 1], [2, 'E5', 1], [3, 'A5', 1]],
  [[0, 'B5', 1.5], [1.5, 'C#6', 0.5], [2, 'B5', 1], [3, 'G#5', 1]],
  [[0, 'A5', 1], [1, 'C#6', 1], [2, 'F#6', 1.5], [3.5, 'E6', 0.5]],
  [[0, 'E6', 1], [1, 'C#6', 1], [2, 'A5', 2]],
  [[0, 'D6', 0.5], [0.5, 'C#6', 0.5], [1, 'B5', 1], [2, 'A5', 1], [3, 'F#5', 1]],
  [[0, 'G#5', 1], [1, 'A5', 1], [2, 'B5', 2]],
  [[0, 'B5', 1], [1, 'D6', 1], [2, 'F#6', 1], [3, 'E6', 1]],
  [[0, 'D6', 1.5], [1.5, 'C#6', 0.5], [2, 'A5', 2]],
  [[0, 'G#5', 0.5], [0.5, 'A5', 0.5], [1, 'B5', 1], [2, 'E6', 1], [3, 'D6', 1]],
  [[0, 'C#6', 2], [2, 'G#5', 1], [3, 'C#5', 1]],
];
const ADVENTURE_BELLS: [number, number, string][] = [
  [0, 0, 'F#6'], [4, 0, 'E6'], [8, 0, 'B6'], [12, 0, 'F#6'], [16, 0, 'D6'], [19, 2, 'C#6'],
];

function buildAdventure(): MusicNote[] {
  const notes: MusicNote[] = [];
  const last = ADVENTURE_CHORDS.length - 1;
  ADVENTURE_CHORDS.forEach(([pad, root, fifth], bar) => {
    const b0 = bar * 4;
    // 뒤로 갈수록 조금씩 커진다 (0 → 1)
    const grow = bar / last;
    for (const n of pad) notes.push({ beat: b0, midi: m(n), dur: 4.2, inst: 'pad', vel: 0.4 + 0.15 * grow });
    if (bar === last) notes.push({ beat: b0, midi: m(root), dur: 4, inst: 'bass', vel: 0.75 });
    else {
      // 통통 튀는 저음: 근음 - 5음 - 근음 - 위 근음
      notes.push({ beat: b0, midi: m(root), dur: 1, inst: 'bass', vel: 0.68 + 0.1 * grow });
      notes.push({ beat: b0 + 1.5, midi: m(fifth), dur: 0.5, inst: 'bass', vel: 0.5 });
      notes.push({ beat: b0 + 2, midi: m(root), dur: 1, inst: 'bass', vel: 0.62 + 0.1 * grow });
      notes.push({ beat: b0 + 3.5, midi: m(root) + 12, dur: 0.5, inst: 'bass', vel: 0.45 });
    }
    const arp = arpOf(pad);
    for (let i = 0; i < 8; i++) notes.push({ beat: b0 + i * 0.5, midi: arp[i % 4], dur: 0.5, inst: 'marimba', vel: 0.34 + 0.16 * grow });
    for (const [beat, n, dur] of ADVENTURE_MELODY[bar]) {
      notes.push({ beat: b0 + beat, midi: m(n), dur, inst: 'piano', vel: 0.8, theme: true });
    }
  });
  for (const [bar, beat, n] of ADVENTURE_BELLS) notes.push({ beat: bar * 4 + beat, midi: m(n), dur: 2, inst: 'bell', vel: 0.5 });
  return notes;
}

// ───────────── 곡 목록 ─────────────

export const AFTERNOON: Song = song(
  { id: 'afternoon', title: '작은 숲의 오후', bpm: 72, beatsPerBar: 4, bars: 16, level: 1, themeAlt: 'kalimba', scale: [5, 7, 9, 10, 0, 2, 4] },
  buildAfternoon(),
);
export const MORNING: Song = song(
  { id: 'morning', title: '이슬 맺힌 아침', bpm: 84, beatsPerBar: 4, bars: 16, level: 0.95, themeAlt: 'piano', scale: [0, 2, 4, 5, 7, 9, 11] },
  buildMorning(),
);
export const NIGHT: Song = song(
  { id: 'night', title: '반딧불 자장가', bpm: 60, beatsPerBar: 3, bars: 16, level: 0.8, themeAlt: 'piano', scale: [7, 9, 11, 0, 2, 4, 6] },
  buildNight(),
);

export const SONGS: readonly Song[] = [MORNING, AFTERNOON, NIGHT];

// 업데이트 25-A: 장소별 곡
export const VILLAGE: Song = song(
  { id: 'village', title: '숲속 마을 산책', bpm: 74, beatsPerBar: 4, bars: 16, level: 0.9, themeAlt: 'kalimba', scale: [9, 11, 1, 2, 4, 6, 8] },
  buildVillage(),
);
export const MINE_SONG: Song = song(
  { id: 'mine', title: '반짝이는 굴속', bpm: 66, beatsPerBar: 4, bars: 16, level: 0.9, themeAlt: 'marimba', scale: [2, 4, 5, 7, 9, 11, 0] },
  buildMine(),
);
export const ADVENTURE_SONG: Song = song(
  { id: 'adventure', title: '숲길 모험', bpm: 92, beatsPerBar: 4, bars: 20, level: 0.9, themeAlt: 'kalimba', scale: [6, 8, 9, 11, 1, 2, 4] },
  buildAdventure(),
);
/** 업데이트 25-A: 장소별 곡 (시간대 곡 SONGS 와 따로) */
export const PLACE_SONGS: readonly Song[] = [VILLAGE, MINE_SONG, ADVENTURE_SONG];

/** 곡 id → 곡 (곡 표의 'synth:<id>' 를 풀 때) */
export function songById(id: string): Song | undefined {
  return [...SONGS, ...PLACE_SONGS].find((s) => s.id === id);
}

/** 시간대별 곡: 아침 → "이슬 맺힌 아침", 낮 → "작은 숲의 오후", 밤 → "반딧불 자장가" */
export function songForPhase(phase: DayPhase): Song {
  return phase === 'morning' ? MORNING : phase === 'night' ? NIGHT : AFTERNOON;
}
