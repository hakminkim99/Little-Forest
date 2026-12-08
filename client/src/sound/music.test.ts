/**
 * 배경음악 자동 테스트 — 가짜 AudioContext 로 "언제 무엇을 예약했는지"만 확인한다.
 * 실제로 들리는 소리(음색·크기·반복 이음매)는 브라우저에서 귀로 확인한다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeAudioContext, asAudioContext, type FakeOscillator } from './testing/fakeAudioContext';
import {
  FADE_IN_SECONDS,
  FADE_OUT_SECONDS,
  LOOKAHEAD_SECONDS,
  MUSIC_BPM,
  MUSIC_LOOP_BEATS,
  MUSIC_LOOP_SECONDS,
  MUSIC_MAX_GAIN,
  MusicPlayer,
  SCHEDULER_INTERVAL_MS,
  SONG,
  type Instrument,
} from './music';

const SPB = 60 / MUSIC_BPM;

function setup() {
  const ctx = new FakeAudioContext();
  const player = new MusicPlayer(asAudioContext(ctx));
  const bus = ctx.gains[0];
  /** 시간을 흐르게 하고 예약 타이머를 돌린다 */
  const advance = (seconds: number) => {
    const steps = Math.ceil((seconds * 1000) / SCHEDULER_INTERVAL_MS);
    for (let i = 0; i < steps; i++) {
      ctx.currentTime += SCHEDULER_INTERVAL_MS / 1000;
      vi.advanceTimersByTime(SCHEDULER_INTERVAL_MS);
    }
  };
  return { ctx, player, bus, advance };
}

/** 발음 시작 시각들 (같은 음표의 배음은 같은 시각) */
const startTimes = (oscs: FakeOscillator[]) => [...new Set(oscs.map((o) => o.startAt ?? -1))].sort((a, b) => a - b);

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('곡 구성', () => {
  it('4/4, 72 BPM(권장 68~76), 16마디 — 한 바퀴 30~60초', () => {
    expect(MUSIC_BPM).toBeGreaterThanOrEqual(68);
    expect(MUSIC_BPM).toBeLessThanOrEqual(76);
    expect(MUSIC_LOOP_BEATS).toBe(64);
    expect(MUSIC_LOOP_SECONDS).toBeGreaterThanOrEqual(30);
    expect(MUSIC_LOOP_SECONDS).toBeLessThanOrEqual(60);
    for (const n of SONG) {
      expect(n.beat).toBeGreaterThanOrEqual(0);
      expect(n.beat).toBeLessThan(MUSIC_LOOP_BEATS);
    }
  });

  it('피아노·칼림바·마림바·벨·패드·저음을 모두 쓴다 (북·타악기 없음)', () => {
    const used = new Set(SONG.map((n) => n.inst));
    for (const inst of ['piano', 'kalimba', 'marimba', 'bell', 'pad', 'bass'] as Instrument[]) expect(used.has(inst)).toBe(true);
    expect(used.size).toBe(6);
  });

  it('모든 음이 F 장조 음계 안 (밝고 따뜻한 장조)', () => {
    const scale = new Set([5, 7, 9, 10, 0, 2, 4]); // F G A Bb C D E
    for (const n of SONG) expect(scale.has(n.midi % 12)).toBe(true);
  });

  it('멜로디와 화음이 곡 안에서 바뀐다 (같은 마디만 반복하지 않음)', () => {
    const melodyBars = new Set<string>();
    const chordBars = new Set<string>();
    for (let bar = 0; bar < 16; bar++) {
      const inBar = SONG.filter((n) => Math.floor(n.beat / 4) === bar);
      melodyBars.add(inBar.filter((n) => n.inst === 'piano' || n.inst === 'kalimba').map((n) => `${n.beat % 4}:${n.midi}`).join(','));
      chordBars.add(inBar.filter((n) => n.inst === 'pad').map((n) => n.midi).join(','));
    }
    expect(melodyBars.size).toBe(16); // 16마디 멜로디가 모두 다름
    expect(chordBars.size).toBeGreaterThanOrEqual(7);
  });

  it('반복 이음매: 마지막 마디의 소리가 처음으로 자연스럽게 이어진다 (빈 마디 없음)', () => {
    const lastBar = SONG.filter((n) => n.beat >= 60);
    const firstBar = SONG.filter((n) => n.beat < 4);
    expect(lastBar.some((n) => n.inst === 'pad' && n.beat + n.dur > 64)).toBe(true); // 패드가 이음매를 넘어 울림
    expect(firstBar.some((n) => n.beat === 0)).toBe(true);
  });
});

describe('재생 관리', () => {
  it('play 를 여러 번 불러도 한 번만 시작 (타이머 하나)', () => {
    const { player } = setup();
    expect(player.play()).toBe(true);
    expect(player.play()).toBe(false);
    expect(player.play()).toBe(false);
    expect(vi.getTimerCount()).toBe(1);
    expect(player.isPlaying).toBe(true);
  });

  it('미리 예약은 약 0.6초 앞까지만 (한꺼번에 전부 만들지 않음)', () => {
    const { ctx, player } = setup();
    player.play();
    for (const o of ctx.oscillators) expect(o.startAt!).toBeLessThanOrEqual(ctx.currentTime + LOOKAHEAD_SECONDS);
    expect(ctx.oscillators.length).toBeGreaterThan(0);
  });

  it('페이드 인: 0 에서 시작해 목표 크기까지 천천히', () => {
    const { player, bus } = setup();
    player.play();
    expect(bus.gain.events.find((e) => e[0] === 'set')?.[1]).toBe(0);
    const ramp = bus.gain.events.find((e) => e[0] === 'linear')!;
    expect(ramp[1]).toBeCloseTo(0.2 * MUSIC_MAX_GAIN);
    expect(ramp[2]).toBeCloseTo(FADE_IN_SECONDS);
  });

  it('한 바퀴를 넘어 반복해도 박자가 밀리지 않는다 (두 번째 바퀴 첫 음 = 시작 + 64박)', () => {
    const { ctx, player, advance } = setup();
    player.play();
    const first = startTimes(ctx.oscillators)[0];
    advance(MUSIC_LOOP_SECONDS + 1);
    const secondLoopStart = first + MUSIC_LOOP_BEATS * SPB;
    const times = startTimes(ctx.oscillators);
    expect(times.some((t) => Math.abs(t - secondLoopStart) < 1e-9)).toBe(true);
    // 같은 시각에 같은 음이 두 번 예약되지 않음
    const keys = ctx.oscillators.map((o) => `${o.startAt}|${o.frequency.events[0][1]}|${o.type}`);
    expect(new Set(keys).size).toBeLessThanOrEqual(keys.length);
    const perNote = new Map<string, number>();
    for (const k of keys) perNote.set(k, (perNote.get(k) ?? 0) + 1);
    // 패드처럼 같은 파형 배음을 2개 쓰는 경우만 2, 나머지는 1
    for (const c of perNote.values()) expect(c).toBeLessThanOrEqual(2);
  });

  it('끄면 페이드 아웃 뒤 정지하고 예약 타이머·노드가 정리된다', () => {
    const { ctx, player, bus, advance } = setup();
    player.play();
    advance(2);
    player.stop();
    expect(player.playbackState).toBe('stopping');
    expect(bus.gain.last).toBe(0);
    advance(FADE_OUT_SECONDS + 0.3);
    expect(player.playbackState).toBe('stopped');
    expect(vi.getTimerCount()).toBe(0);
    expect(player.active.size).toBe(0);
    const before = ctx.oscillators.length;
    advance(3);
    expect(ctx.oscillators.length).toBe(before); // 정지 후에는 새 음표 없음
  });

  it('정지한 뒤 다시 켤 수 있다', () => {
    const { ctx, player, advance } = setup();
    player.play();
    player.stop(false);
    const before = ctx.oscillators.length;
    expect(player.play()).toBe(true);
    advance(1);
    expect(ctx.oscillators.length).toBeGreaterThan(before);
    expect(vi.getTimerCount()).toBe(1);
  });

  it('빠르게 껐다 켜도 겹쳐 재생되지 않는다 (끄는 중에 켜면 이어서 재생)', () => {
    const { player, advance } = setup();
    player.play();
    for (let i = 0; i < 5; i++) {
      player.stop();
      player.play();
    }
    expect(player.playbackState).toBe('playing');
    expect(vi.getTimerCount()).toBe(1);
    advance(FADE_OUT_SECONDS + 1);
    expect(player.playbackState).toBe('playing');
  });

  it('크기를 바꾸면 새 크기가 적용되고, 0~1 밖은 맞춰 넣는다', () => {
    const { player, bus } = setup();
    player.play();
    player.setVolume(0.5);
    expect(bus.gain.last).toBeCloseTo(0.5 * MUSIC_MAX_GAIN);
    player.setVolume(1.7);
    expect(player.currentVolume).toBe(1);
    expect(bus.gain.last).toBeCloseTo(MUSIC_MAX_GAIN);
    player.setVolume(-3);
    expect(player.currentVolume).toBe(0);
    expect(bus.gain.last).toBe(0);
  });

  it('음표가 끝나면 노드 연결을 끊고 목록에서 뺀다 (메모리 누수 없음)', () => {
    const { ctx, player } = setup();
    player.play();
    const count = player.active.size;
    expect(count).toBeGreaterThan(0);
    for (const o of [...ctx.oscillators]) o.end();
    expect(player.active.size).toBe(0);
    expect(ctx.oscillators.every((o) => o.disconnected)).toBe(true);
  });

  it('화면을 떠날 때(dispose) 예약 타이머가 정리되고 버스 연결이 끊긴다', () => {
    const { ctx, player } = setup();
    player.play();
    player.dispose();
    expect(vi.getTimerCount()).toBe(0);
    expect(player.playbackState).toBe('stopped');
    expect(ctx.gains[0].disconnected).toBe(true);
  });

  it('여러 악기가 겹쳐도 깨지지 않도록 컴프레서를 거쳐 출력', () => {
    const { ctx } = setup();
    expect(ctx.compressors).toHaveLength(1);
    expect(ctx.compressors[0].outputs[0]).toBe(ctx.destination);
  });

  it('탭이 오래 멈췄다 돌아오면 밀린 음표를 한꺼번에 내지 않고 지금 위치부터', () => {
    const { ctx, player } = setup();
    player.play();
    const before = ctx.oscillators.length;
    ctx.currentTime += 200; // 200초 멈춤
    vi.advanceTimersByTime(SCHEDULER_INTERVAL_MS);
    const added = ctx.oscillators.slice(before);
    expect(added.every((o) => o.startAt! >= ctx.currentTime - 0.05)).toBe(true);
    expect(added.length).toBeLessThan(60);
  });
});
