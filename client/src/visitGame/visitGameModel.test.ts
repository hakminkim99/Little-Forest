import { beforeEach, describe, expect, it } from 'vitest';
import type { VisitGameView } from '@little-forest/shared';
import {
  canOfferVisitGame,
  describeValue,
  inviteText,
  noRewardText,
  parseVisitGameEvent,
  playStatusText,
  resultText,
  rpsButtons,
  secondsLeft,
} from './visitGameModel';
import { useVisitGameStore } from './visitGameStore';

type Play = Extract<VisitGameView, { phase: 'play' }>;
type Result = Extract<VisitGameView, { phase: 'result' }>;

const play = (o: Partial<Play> = {}): Play => ({ phase: 'play', kind: 'rps', partnerName: '친구', round: 1, maxRounds: 3, myDone: false, partnerDone: false, expiresAt: 10_000, ...o });
const result = (o: Partial<Result> = {}): Result => ({ phase: 'result', kind: 'rps', partnerName: '친구', round: 1, maxRounds: 3, mine: 'rock', theirs: 'scissors', outcome: 'win', final: true, noReward: null, ...o });

describe('서버 값 걸러 받기 (parseVisitGameEvent)', () => {
  it('올바른 화면은 그대로, 모르는 단계·이상한 값은 버린다', () => {
    expect(parseVisitGameEvent({ view: play(), serverNow: 5 })).toEqual({ view: play(), serverNow: 5 });
    expect(parseVisitGameEvent({ view: result(), serverNow: 5 })?.view).toEqual(result());
    for (const bad of [null, 1, {}, { view: null }, { view: { phase: 'cheat' } }, { view: play({ kind: 'poker' as never }) }, { view: play({ myDone: 'yes' as never }) }]) {
      expect(parseVisitGameEvent(bad)).toBeNull();
    }
  });

  it('결과의 값이 놀이 종류에 맞지 않으면 버린다 (가위바위보에 숫자·주사위에 글자)', () => {
    expect(parseVisitGameEvent({ view: result({ mine: 3 }) })).toBeNull();
    expect(parseVisitGameEvent({ view: result({ kind: 'dice', mine: 3, theirs: 9 }) })).toBeNull();
    expect(parseVisitGameEvent({ view: result({ kind: 'dice', mine: 'rock' }) })).toBeNull();
    expect(parseVisitGameEvent({ view: result({ kind: 'dice', mine: 3, theirs: 4, outcome: 'lose' }) })).not.toBeNull();
    expect(parseVisitGameEvent({ view: result({ outcome: 'jackpot' as never }) })).toBeNull();
  });

  it('끝남 안내는 이유를 확인하고 문구를 짧게 자른다', () => {
    const r = parseVisitGameEvent({ view: { phase: 'ended', reason: 'left', message: '가'.repeat(500) } });
    expect(r?.view.phase === 'ended' && r.view.message.length).toBe(120);
    expect(parseVisitGameEvent({ view: { phase: 'ended', reason: 'weird', message: 'x' } })).toBeNull();
  });
});

describe('놀이 버튼을 보이는 자리 (canOfferVisitGame)', () => {
  const base = { connected: true, selfSpace: 'home:a', ownHomeSpace: 'home:a', ownVisitors: 1, guestSpace: '' };
  it('내 집에 손님이 정확히 한 명일 때, 또는 친구 집에 놀러 가 있을 때만', () => {
    expect(canOfferVisitGame(base)).toBe(true);
    expect(canOfferVisitGame({ ...base, ownVisitors: 0 })).toBe(false);
    expect(canOfferVisitGame({ ...base, ownVisitors: 2 })).toBe(false);
    expect(canOfferVisitGame({ ...base, selfSpace: '' })).toBe(false);
    expect(canOfferVisitGame({ ...base, connected: false })).toBe(false);
    expect(canOfferVisitGame({ ...base, selfSpace: 'home:b', guestSpace: 'home:b' })).toBe(true);
    expect(canOfferVisitGame({ ...base, selfSpace: 'home:b', guestSpace: 'home:c' })).toBe(false);
    expect(canOfferVisitGame({ ...base, selfSpace: 'village', ownHomeSpace: null, guestSpace: '' })).toBe(false);
  });
});

describe('선택 잠금 (rpsButtons)', () => {
  it('고르기 전에는 모두 열려 있고, 고르거나 이미 냈으면 모두 잠긴다 (고른 것만 표시)', () => {
    expect(rpsButtons(false, null).every((b) => !b.locked && !b.chosen)).toBe(true);
    expect(rpsButtons(false, null).map((b) => b.name)).toEqual(['가위', '바위', '보']);
    const after = rpsButtons(false, 'rock');
    expect(after.every((b) => b.locked)).toBe(true);
    expect(after.filter((b) => b.chosen).map((b) => b.pick)).toEqual(['rock']);
    expect(rpsButtons(true, null).every((b) => b.locked)).toBe(true);
  });
});

describe('안내 글', () => {
  it('선택 단계: 기다림 / 상대가 먼저 / 처음', () => {
    expect(playStatusText(play({ myDone: true }))).toContain('기다려요');
    expect(playStatusText(play({ partnerDone: true }))).toContain('친구 님이 준비했어요');
    expect(playStatusText(play())).toContain('골라');
    expect(playStatusText(play({ kind: 'dice' }))).toContain('굴려');
  });

  it('신청: 보낸 쪽 / 받은 쪽', () => {
    const v = { phase: 'invited', kind: 'rps', partnerName: '코코', expiresAt: 1 } as const;
    expect(inviteText({ ...v, mine: true })).toContain('기다려 주세요');
    expect(inviteText({ ...v, mine: false })).toContain('코코 님이 가위바위보');
  });

  it('결과: 지거나 비겨도 따뜻한 말 (벌칙·점수 표현 없음)', () => {
    expect(resultText(result({ outcome: 'win' }))).toContain('이겼어요');
    expect(resultText(result({ outcome: 'lose' }))).toContain('다음에 또');
    expect(resultText(result({ outcome: 'draw', final: false }))).toContain('한 번 더');
    expect(resultText(result({ outcome: 'draw', final: true }))).toContain('끝까지 비겼어요');
  });

  it('값 표시·보상 없는 이유·남은 초', () => {
    expect(describeValue('rps', 'paper')).toBe('✋ 보');
    expect(describeValue('dice', 4)).toBe('🎲 4');
    expect(noRewardText(null)).toBeNull();
    expect(noRewardText('cooldown')).toContain('바로 이어서');
    expect(noRewardText('daily_full')).toContain('오늘');
    expect(secondsLeft(10_000, 4_100)).toBe(6);
    expect(secondsLeft(10_000, 20_000)).toBe(0);
  });
});

describe('놀이 상태 (useVisitGameStore)', () => {
  beforeEach(() => useVisitGameStore.getState().reset());

  it('고른 것은 한 번만 정해지고, 상대를 기다리는 동안에만 남는다', () => {
    const st = () => useVisitGameStore.getState();
    st().receive({ view: play(), serverNow: 0 });
    st().choose('rock');
    st().choose('paper'); // 바꿀 수 없다
    expect(st().chosen).toBe('rock');
    st().receive({ view: play({ myDone: true }), serverNow: 0 });
    expect(st().chosen).toBe('rock');
    st().receive({ view: result(), serverNow: 0 });
    expect(st().chosen).toBeNull();
    // 다음 회차(비김 뒤)에는 다시 고를 수 있다
    st().receive({ view: play({ round: 2 }), serverNow: 0 });
    st().choose('paper');
    expect(st().chosen).toBe('paper');
  });

  it('끝났다는 알림은 화면을 비우고 문구를 돌려준다. 이상한 값은 받지 않는다', () => {
    const st = () => useVisitGameStore.getState();
    st().receive({ view: play(), serverNow: 0 });
    expect(st().receive({ view: { phase: 'ended', reason: 'timeout', message: '시간이 지났어요' }, serverNow: 0 })).toEqual({ ended: '시간이 지났어요' });
    expect(st().view).toBeNull();
    expect(st().receive({ view: { phase: 'nope' } })).toBeNull();
    st().dismiss();
    expect(st().view).toBeNull();
  });
});
