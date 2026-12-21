/**
 * 업데이트 7-B: 시간대별 곡 구성 확인 (실제로 듣기 좋은지는 브라우저에서 귀로 확인)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeAudioContext, asAudioContext } from './testing/fakeAudioContext';
import { ADVENTURE_SONG, AFTERNOON, MINE_SONG, MORNING, NIGHT, PLACE_SONGS, SONGS, VILLAGE, m, songById, songForPhase } from './songs';
import { FADE_IN_SECONDS, MUSIC_MAX_GAIN, MusicPlayer, SCHEDULER_INTERVAL_MS, SONG, loopSeconds } from './music';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('시간대별 곡 (업데이트 7-B)', () => {
  it('아침 "이슬 맺힌 아침" / 낮 "작은 숲의 오후"(원래 곡) / 밤 "반딧불 자장가"', () => {
    expect(songForPhase('morning').title).toBe('이슬 맺힌 아침');
    expect(songForPhase('day')).toBe(AFTERNOON);
    expect(songForPhase('night').title).toBe('반딧불 자장가');
    // 원래 곡은 그대로 (예전 SONG 이름도 낮 곡)
    expect(SONG).toBe(AFTERNOON.notes);
    expect([AFTERNOON.bpm, AFTERNOON.beatsPerBar, AFTERNOON.bars]).toEqual([72, 4, 16]);
  });

  it('아침은 조금 빠르고 밝게, 밤은 느린 3박자 자장가에 조금 작게', () => {
    expect(MORNING.bpm).toBeGreaterThan(AFTERNOON.bpm);
    expect(NIGHT.bpm).toBeLessThan(AFTERNOON.bpm);
    expect(NIGHT.beatsPerBar).toBe(3);
    expect(NIGHT.level).toBeLessThan(1);
  });

  it('곡마다 한 바퀴 30~60초, 모든 음표가 한 바퀴 안·박 순서, 모든 음이 곡의 음계 안', () => {
    for (const s of [...SONGS, ...PLACE_SONGS]) {
      expect(loopSeconds(s)).toBeGreaterThanOrEqual(30);
      expect(loopSeconds(s)).toBeLessThanOrEqual(60);
      expect(s.loopBeats).toBe(s.bars * s.beatsPerBar);
      const scale = new Set(s.scale);
      let prev = -1;
      for (const n of s.notes) {
        expect(n.beat).toBeGreaterThanOrEqual(prev);
        expect(n.beat).toBeLessThan(s.loopBeats);
        expect(n.dur).toBeGreaterThan(0);
        expect(scale.has(n.midi % 12), `${s.id} ${n.inst} ${n.midi}`).toBe(true);
        prev = n.beat;
      }
    }
  });

  it('빈 마디 없이 매 마디 멜로디가 있고, 마디마다 선율이 바뀐다 (같은 마디만 반복하지 않음)', () => {
    for (const s of [MORNING, NIGHT]) {
      const lead = s.notes.filter((n) => n.inst === 'kalimba' || n.inst === 'musicbox').filter((n) => n.vel >= 0.8);
      const bars = new Map<number, string>();
      for (let bar = 0; bar < s.bars; bar++) {
        const inBar = lead.filter((n) => Math.floor(n.beat / s.beatsPerBar) === bar);
        expect(inBar.length, `${s.id} ${bar + 1}마디`).toBeGreaterThan(0);
        bars.set(bar, inBar.map((n) => `${n.beat % s.beatsPerBar}:${n.midi}`).join(','));
      }
      expect(new Set(bars.values()).size).toBeGreaterThanOrEqual(12);
      // 패드·저음이 마지막 마디까지 이어져 반복 이음매가 비지 않는다
      const lastBar = s.notes.filter((n) => n.beat >= s.loopBeats - s.beatsPerBar);
      expect(lastBar.some((n) => n.inst === 'pad')).toBe(true);
      expect(lastBar.some((n) => n.inst === 'bass')).toBe(true);
    }
  });

  it('악기: 아침은 칼림바·마림바·새소리, 밤은 오르골 (밤에는 통통 튀는 마림바·새소리 없음, 북 없음)', () => {
    const inst = (s: typeof MORNING) => new Set(s.notes.map((n) => n.inst));
    expect([...inst(MORNING)]).toEqual(expect.arrayContaining(['kalimba', 'marimba', 'chirp', 'bell', 'pad', 'bass']));
    expect([...inst(NIGHT)]).toEqual(expect.arrayContaining(['musicbox', 'kalimba', 'bell', 'pad', 'bass']));
    expect(inst(NIGHT).has('marimba')).toBe(false);
    expect(inst(NIGHT).has('chirp')).toBe(false);
    // 마지막 화음이 처음 화음의 근음으로 풀린다 (아침: G → C, 밤: D → G)
    expect(MORNING.notes.find((n) => n.inst === 'bass' && n.beat === 0)!.midi % 12).toBe(m('C3') % 12);
    expect(NIGHT.notes.find((n) => n.inst === 'bass' && n.beat === 0)!.midi % 12).toBe(m('G2') % 12);
  });

  it('음 이름 → MIDI', () => {
    expect([m('C4'), m('A4'), m('Bb3'), m('F#5'), m('G2')]).toEqual([60, 69, 58, 78, 43]);
    expect(() => m('H2')).toThrow();
  });
});

describe('곡을 넣은 재생기 (업데이트 7-B)', () => {
  function setup(song = NIGHT) {
    const ctx = new FakeAudioContext();
    const player = new MusicPlayer(asAudioContext(ctx), undefined, undefined, song);
    const advance = (seconds: number) => {
      const steps = Math.ceil((seconds * 1000) / SCHEDULER_INTERVAL_MS);
      for (let i = 0; i < steps; i++) {
        ctx.currentTime += SCHEDULER_INTERVAL_MS / 1000;
        vi.advanceTimersByTime(SCHEDULER_INTERVAL_MS);
      }
    };
    return { ctx, player, bus: ctx.gains[0], advance };
  }

  it('밤 곡은 3박자·60 BPM 으로 반복해도 밀리지 않는다 (두 번째 바퀴 = 시작 + 48박)', () => {
    const { ctx, player, advance } = setup();
    player.play();
    const first = Math.min(...ctx.oscillators.map((o) => o.startAt ?? Infinity));
    advance(loopSeconds(NIGHT) + 1);
    const second = first + NIGHT.loopBeats * (60 / NIGHT.bpm);
    expect(ctx.oscillators.some((o) => Math.abs((o.startAt ?? -1) - second) < 1e-6)).toBe(true);
  });

  it('밤 곡은 곡 크기만큼 작게, 주제 선율은 두 번째 바퀴에 피아노로 바뀐다', () => {
    const { ctx, player, bus, advance } = setup();
    player.setVolume(0.5);
    player.play();
    const ramp = bus.gain.events.find((e) => e[0] === 'linear')!;
    expect(ramp[1]).toBeCloseTo(0.5 * MUSIC_MAX_GAIN * NIGHT.level);
    expect(ramp[2]).toBeCloseTo(FADE_IN_SECONDS);
    // 첫 바퀴: 오르골(사인파만), 두 번째 바퀴: 피아노(세모파) 선율
    const loop = loopSeconds(NIGHT);
    const start = Math.min(...ctx.oscillators.map((o) => o.startAt ?? Infinity));
    advance(loop + 2);
    const pianoInLoop2 = ctx.oscillators.some((o) => o.type === 'triangle' && (o.startAt ?? 0) >= start + loop && (o.startAt ?? 0) < start + loop + 2 && o.frequency.events[0][1] > 300);
    const pianoInLoop1 = ctx.oscillators.some((o) => o.type === 'triangle' && (o.startAt ?? 0) < start + 2 && o.frequency.events[0][1] > 300);
    expect(pianoInLoop1).toBe(false);
    expect(pianoInLoop2).toBe(true);
  });

  it('새소리는 짧게 위로 미끄러진다', () => {
    const { ctx, player, advance } = setup(MORNING);
    player.play();
    advance((2 * 4 * 60) / MORNING.bpm); // 2마디 (첫 새소리는 2마디 끝)
    const chirp = ctx.oscillators.find((o) => o.frequency.events.some((e) => e[0] === 'exp'));
    expect(chirp).toBeTruthy();
    const [set, glide] = chirp!.frequency.events;
    expect(glide[1]).toBeGreaterThan(set[1]);
    expect(glide[2] - set[2]).toBeLessThan(0.1);
  });
});

describe('장소별 곡 (업데이트 25-A)', () => {
  it('마을 "숲속 마을 산책" 74 BPM 장조 · 광산 "반짝이는 굴속" 66 BPM 도리안 · 모험 "숲길 모험" 92 BPM 단조', () => {
    expect(PLACE_SONGS.map((s) => [s.id, s.title, s.bpm, s.beatsPerBar])).toEqual([
      ['village', '숲속 마을 산책', 74, 4],
      ['mine', '반짝이는 굴속', 66, 4],
      ['adventure', '숲길 모험', 92, 4],
    ]);
    // 시간대 곡 목록은 그대로 3곡
    expect(SONGS).toHaveLength(3);
    expect(songById('mine')).toBe(MINE_SONG);
    expect(songById('afternoon')).toBe(AFTERNOON);
    expect(songById('nope')).toBeUndefined();
  });

  it('매 마디 주제 선율이 있고 서로 다른 마디가 12개 이상, 마지막 마디까지 패드·저음, 첫 저음은 곡의 으뜸음', () => {
    const tonic: Record<string, string> = { village: 'A2', mine: 'D2', adventure: 'F#2' };
    for (const s of PLACE_SONGS) {
      const lead = s.notes.filter((n) => n.vel >= 0.8 && (n.inst === 'piano' || n.inst === 'kalimba'));
      const bars = new Set<string>();
      for (let bar = 0; bar < s.bars; bar++) {
        const inBar = lead.filter((n) => Math.floor(n.beat / s.beatsPerBar) === bar);
        expect(inBar.length, `${s.id} ${bar + 1}마디`).toBeGreaterThan(0);
        bars.add(inBar.map((n) => `${n.beat % s.beatsPerBar}:${n.midi}`).join(','));
      }
      expect(bars.size, s.id).toBeGreaterThanOrEqual(12);
      const lastBar = s.notes.filter((n) => n.beat >= s.loopBeats - s.beatsPerBar);
      expect(lastBar.some((n) => n.inst === 'pad')).toBe(true);
      expect(lastBar.some((n) => n.inst === 'bass')).toBe(true);
      expect(s.notes.find((n) => n.inst === 'bass' && n.beat === 0)!.midi % 12, s.id).toBe(m(tonic[s.id]) % 12);
      expect(s.notes.every((n) => n.vel > 0 && n.vel <= 1)).toBe(true);
    }
  });

  it('느낌: 광산은 듬성듬성(마림바 적음)·물방울 벨, 마을·모험은 8분음표 마림바가 촘촘, 모험은 뒤로 갈수록 커진다', () => {
    const perBar = (s: typeof VILLAGE, inst: string) => s.notes.filter((n) => n.inst === inst).length / s.bars;
    expect(perBar(MINE_SONG, 'marimba')).toBeLessThanOrEqual(3);
    expect(perBar(VILLAGE, 'marimba')).toBe(8);
    expect(perBar(ADVENTURE_SONG, 'marimba')).toBe(8);
    expect(MINE_SONG.notes.filter((n) => n.inst === 'bell').every((n) => m('A5') <= n.midi)).toBe(true);
    const marimbaVel = (bar: number) => ADVENTURE_SONG.notes.find((n) => n.inst === 'marimba' && Math.floor(n.beat / 4) === bar)!.vel;
    expect(marimbaVel(19)).toBeGreaterThan(marimbaVel(0));
  });
});
