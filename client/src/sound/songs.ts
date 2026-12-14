/**
 * 배경음악 곡들 — 음원 파일 없이 WebAudio 로 합성하는 오리지널 곡 (모두 직접 만든 선율).
 *  - 🌅 아침 "이슬 맺힌 아침" (업데이트 7-B): C 장조, 4/4, 84 BPM, 16마디. 칼림바·마림바가 통통, 작은 새소리 장식음
 *  - ☀️ 낮 "작은 숲의 오후" (업데이트 5단계): F 장조, 4/4, 72 BPM, 16마디 — 원래 곡 그대로
 *  - 🌙 밤 "반딧불 자장가" (업데이트 7-B): G 장조, 3/4, 60 BPM, 16마디. 오르골이 노래하는 잔잔한 자장가 (조금 작게)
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

export type SongId = 'morning' | 'afternoon' | 'night';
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

/** 시간대별 곡: 아침 → "이슬 맺힌 아침", 낮 → "작은 숲의 오후", 밤 → "반딧불 자장가" */
export function songForPhase(phase: DayPhase): Song {
  return phase === 'morning' ? MORNING : phase === 'night' ? NIGHT : AFTERNOON;
}
