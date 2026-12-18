import { describe, expect, it } from 'vitest';
import { getEvent, type VillageEventState } from '@little-forest/shared';
import { eventView, formatRemaining, parseVillageEvent } from './eventModel';

const HOUR = 3_600_000;
const state = (over: Partial<VillageEventState> = {}): VillageEventState => ({
  id: 'weekend_fishing',
  period: '2026-12-19',
  endsAt: 100 * HOUR,
  points: 0,
  dayPoints: 0,
  claimedStage: 0,
  ...over,
});

describe('남은 시간 표시', () => {
  it('일·시간·분 단위로 짧게', () => {
    expect(formatRemaining(2 * 24 * HOUR + 3 * HOUR + 5_000)).toBe('2일 3시간');
    expect(formatRemaining(2 * 24 * HOUR)).toBe('2일');
    expect(formatRemaining(5 * HOUR + 10 * 60_000)).toBe('5시간 10분');
    expect(formatRemaining(3 * HOUR)).toBe('3시간');
    expect(formatRemaining(12 * 60_000)).toBe('12분');
    expect(formatRemaining(30_000)).toBe('곧 끝나요');
    expect(formatRemaining(-5)).toBe('곧 끝나요');
  });
});

describe('서버 값 걸러 쓰기', () => {
  it('정상 값은 그대로, null 은 이벤트 없음', () => {
    expect(parseVillageEvent({ event: state(), serverNow: 5 })).toEqual({ state: state(), serverNow: 5 });
    expect(parseVillageEvent({ event: null, serverNow: 5 })).toEqual({ state: null, serverNow: 5 });
  });

  it('모르는 이벤트·이상한 숫자는 버린다', () => {
    expect(parseVillageEvent({ event: state({ id: 'mystery' }), serverNow: 1 })).toBeNull();
    expect(parseVillageEvent({ event: state({ points: -1 }), serverNow: 1 })).toBeNull();
    expect(parseVillageEvent({ event: state({ claimedStage: 4 }), serverNow: 1 })).toBeNull();
    expect(parseVillageEvent({ event: { ...state(), endsAt: 'x' }, serverNow: 1 })).toBeNull();
    expect(parseVillageEvent(null)).toBeNull();
    expect(parseVillageEvent('hello')).toBeNull();
  });
});

describe('안내 띠·단계 창 계산', () => {
  it('이벤트가 없거나 이미 끝났으면 보이지 않는다', () => {
    expect(eventView(null, 0)).toBeNull();
    expect(eventView(state(), 100 * HOUR)).toBeNull();
    expect(eventView(state(), 101 * HOUR)).toBeNull();
  });

  it('점수 0: 모두 잠김, 다음 단계는 5점, 진행 0', () => {
    const v = eventView(state(), 90 * HOUR)!;
    expect(v.event.id).toBe('weekend_fishing');
    expect(v.stages.map((s) => s.status)).toEqual(['locked', 'locked', 'locked']);
    expect(v.nextNeed).toBe(5);
    expect(v.fraction).toBe(0);
    expect(v.progressText).toBe('0/5점');
    expect(v.claimableStage).toBeNull();
    expect(v.remainingText).toBe('10시간');
  });

  it('점수가 되면 지금 받을 단계가 켜지고, 건너뛴 뒤 단계는 "앞 단계부터"', () => {
    const v = eventView(state({ points: 12 }), 0)!;
    expect(v.stages.map((s) => s.status)).toEqual(['claimable', 'queued', 'locked']);
    expect(v.claimableStage).toBe(1);
    // 1단계를 받으면 2단계가 켜진다
    const v2 = eventView(state({ points: 12, claimedStage: 1 }), 0)!;
    expect(v2.stages.map((s) => s.status)).toEqual(['claimed', 'claimable', 'locked']);
    expect(v2.claimableStage).toBe(2);
  });

  it('진행 막대는 이전 단계 점수부터 다음 단계까지로 센다', () => {
    // 1단계 5점, 2단계 12점: 점수 8 → (8-5)/(12-5)
    const v = eventView(state({ points: 8, claimedStage: 1 }), 0)!;
    expect(v.nextNeed).toBe(12);
    expect(v.fraction).toBeCloseTo(3 / 7, 5);
    expect(v.progressText).toBe('8/12점');
  });

  it('모두 채우고 모두 받으면 마지막 줄이 "모두 채웠어요"이고 받을 것이 없다', () => {
    const v = eventView(state({ points: 25, claimedStage: 3 }), 0)!;
    expect(v.stages.map((s) => s.status)).toEqual(['claimed', 'claimed', 'claimed']);
    expect(v.claimableStage).toBeNull();
    expect(v.nextNeed).toBeNull();
    expect(v.fraction).toBe(1);
    expect(v.progressText).toContain('모두 채웠어요');
  });

  it('3단계에만 한정 장식 이름이 붙는다', () => {
    const v = eventView(state(), 0)!;
    expect(v.stages[0]!.decoration).toBeNull();
    expect(v.stages[1]!.decoration).toBeNull();
    expect(v.stages[2]!.decoration).toEqual({ emoji: '🎏', name: '낚시 깃발' });
    const f = eventView(state({ id: 'flower_festival', period: '2027-01' }), 0)!;
    expect(f.stages[2]!.decoration?.name).toBe('꽃 아치');
    expect(f.stages[2]!.acorns).toBe(getEvent('flower_festival')!.stages[2].acorns);
  });

  it('오늘 점수 한도를 채우면 알려 준다', () => {
    expect(eventView(state({ dayPoints: 30 }), 0)!.dailyFull).toBe(true);
    expect(eventView(state({ dayPoints: 29 }), 0)!.dailyFull).toBe(false);
  });
});
