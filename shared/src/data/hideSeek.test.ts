import { describe, expect, it } from 'vitest';
import {
  HIDE_COUNT_MS,
  HIDE_DONE_MS,
  HIDE_MAX_PLAYERS,
  HIDE_MIN_SEEK_MS,
  HIDE_REWARD,
  HIDE_REWARD_DAILY_MAX,
  HIDE_REWARD_MAX,
  HIDE_ROUND_HARD_CAP_MS,
  HIDE_SEEK_MS,
  canSeeInHide,
  hideRewardFor,
  hideStartCheck,
  nextHidePhase,
  pickHideSeeker,
  type HideRewardInput,
} from './hideSeek';

const base: HideRewardInput = { participated: true, role: 'hider', hiddenToEnd: false, allFound: false, seekElapsedMs: HIDE_SEEK_MS, completed: true };

describe('숨바꼭질 규칙 — 단계 전이', () => {
  it('대기는 스스로 넘어가지 않는다', () => {
    expect(nextHidePhase({ phase: 'lobby', elapsedMs: 9e9, hidersLeft: 3, participants: 4 })).toBe('lobby');
  });
  it('세는 시간이 지나면 찾는 시간, 사람이 모자라면 바로 끝', () => {
    expect(nextHidePhase({ phase: 'counting', elapsedMs: HIDE_COUNT_MS - 1, hidersLeft: 2, participants: 3 })).toBe('counting');
    expect(nextHidePhase({ phase: 'counting', elapsedMs: HIDE_COUNT_MS, hidersLeft: 2, participants: 3 })).toBe('seeking');
    expect(nextHidePhase({ phase: 'counting', elapsedMs: 100, hidersLeft: 0, participants: 1 })).toBe('done');
  });
  it('찾는 시간은 다 찾거나 시간이 끝나거나 사람이 모자라면 끝', () => {
    expect(nextHidePhase({ phase: 'seeking', elapsedMs: 1000, hidersLeft: 2, participants: 3 })).toBe('seeking');
    expect(nextHidePhase({ phase: 'seeking', elapsedMs: 1000, hidersLeft: 0, participants: 3 })).toBe('done');
    expect(nextHidePhase({ phase: 'seeking', elapsedMs: HIDE_SEEK_MS, hidersLeft: 2, participants: 3 })).toBe('done');
    expect(nextHidePhase({ phase: 'seeking', elapsedMs: 1000, hidersLeft: 2, participants: 1 })).toBe('done');
  });
  it('결과는 5초 뒤 대기로, 한 판은 어떤 경우에도 하드 캡 안에 끝난다', () => {
    expect(nextHidePhase({ phase: 'done', elapsedMs: HIDE_DONE_MS - 1, hidersLeft: 0, participants: 3 })).toBe('done');
    expect(nextHidePhase({ phase: 'done', elapsedMs: HIDE_DONE_MS, hidersLeft: 0, participants: 3 })).toBe('lobby');
    expect(HIDE_ROUND_HARD_CAP_MS).toBeGreaterThan(HIDE_COUNT_MS + HIDE_SEEK_MS);
  });
});

describe('숨바꼭질 규칙 — 시작·술래', () => {
  it('2명 이상이면 시작, 혼자면 "혼자 놀기"만', () => {
    expect(hideStartCheck(2, false)).toEqual({ ok: true, solo: false });
    expect(hideStartCheck(5, true)).toEqual({ ok: true, solo: false });
    expect(hideStartCheck(1, true)).toEqual({ ok: true, solo: true });
    expect(hideStartCheck(1, false).ok).toBe(false);
    expect(hideStartCheck(0, true).ok).toBe(false);
    expect(hideStartCheck(HIDE_MAX_PLAYERS + 1, false).ok).toBe(false);
  });
  it('자원자가 있으면 그중에서, 없으면 참가자 중에서 술래', () => {
    const people = ['a', 'b', 'c'];
    expect(pickHideSeeker(people, new Set(['c']), () => 0)).toBe('c');
    expect(pickHideSeeker(people, new Set(['b', 'c']), () => 0.99)).toBe('c');
    expect(pickHideSeeker(people, new Set(), () => 0)).toBe('a');
    expect(pickHideSeeker(people, new Set(), () => 0.99)).toBe('c');
    expect(pickHideSeeker(people, new Set(['zzz']), () => 0.5)).toBe('b');
    expect(pickHideSeeker([], new Set(), () => 0)).toBeNull();
  });
});

describe('숨바꼭질 규칙 — 보상', () => {
  it('끝까지 참가 5, 끝까지 숨은 사람 +8, 술래가 전부 찾으면 +8, 벌칙 없음(0 미만 없음)', () => {
    expect(hideRewardFor(base)).toBe(HIDE_REWARD.participate);
    expect(hideRewardFor({ ...base, hiddenToEnd: true })).toBe(HIDE_REWARD.participate + HIDE_REWARD.survivor);
    expect(hideRewardFor({ ...base, role: 'seeker', allFound: true })).toBe(HIDE_REWARD.participate + HIDE_REWARD.allFound);
    expect(hideRewardFor({ ...base, role: 'seeker', allFound: false })).toBe(HIDE_REWARD.participate);
    expect(hideRewardFor({ ...base, role: 'spectator' })).toBe(HIDE_REWARD.participate);
  });
  it('한 판 최대 보상은 HIDE_REWARD_MAX, 하루 최대는 한도 × 최대', () => {
    const all = [
      hideRewardFor({ ...base, hiddenToEnd: true }),
      hideRewardFor({ ...base, role: 'seeker', allFound: true }),
      hideRewardFor(base),
    ];
    expect(Math.max(...all)).toBe(HIDE_REWARD_MAX);
    expect(HIDE_REWARD_MAX * HIDE_REWARD_DAILY_MAX).toBe(78);
  });
  it('중간에 나갔거나 늦게 들어온 사람, 너무 일찍 끝난 판, 중단된 판은 보상 없음', () => {
    expect(hideRewardFor({ ...base, participated: false })).toBe(0);
    expect(hideRewardFor({ ...base, seekElapsedMs: HIDE_MIN_SEEK_MS - 1 })).toBe(0);
    expect(hideRewardFor({ ...base, completed: false, seekElapsedMs: HIDE_SEEK_MS / 2 - 1 })).toBe(0);
  });
  it('중단돼도 찾는 시간의 절반 이상 진행됐으면 참가 보상은 있다', () => {
    expect(hideRewardFor({ ...base, completed: false, seekElapsedMs: HIDE_SEEK_MS / 2 })).toBe(HIDE_REWARD.participate);
  });
  it('정상으로 끝나면 찾는 시간이 짧아도(15초 이상) 받는다', () => {
    expect(hideRewardFor({ ...base, seekElapsedMs: HIDE_MIN_SEEK_MS, hiddenToEnd: false })).toBe(HIDE_REWARD.participate);
  });
});

describe('숨바꼭질 규칙 — 누가 누구를 보나', () => {
  it('대기·결과에서는 모두 서로 보인다', () => {
    for (const phase of ['lobby', 'done'] as const) for (const role of ['seeker', 'hider', 'spectator'] as const) expect(canSeeInHide(phase, false, { role })).toBe(true);
  });
  it('판 중에는 숨은 사람(숨기 전 포함)이 본인 말고 누구에게도 안 보이고, 술래·구경꾼은 보인다', () => {
    for (const phase of ['counting', 'seeking'] as const) {
      expect(canSeeInHide(phase, false, { role: 'hider' })).toBe(false);
      expect(canSeeInHide(phase, true, { role: 'hider' })).toBe(true);
      expect(canSeeInHide(phase, false, { role: 'seeker' })).toBe(true);
      expect(canSeeInHide(phase, false, { role: 'spectator' })).toBe(true);
    }
  });
});
