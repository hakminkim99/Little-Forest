import { describe, expect, it } from 'vitest';
import type { HideResultEvent, HideRole, HideStateEvent } from '@little-forest/shared';
import {
  canGreetInForest,
  hideBanner,
  isHideFrozen,
  isHider,
  lobbyView,
  remainingSeconds,
  resultView,
  showBlindOverlay,
  showHiddenSelf,
  showOtherPlayerDots,
  spotAction,
} from './hideSeekModel';

function state(over: Partial<HideStateEvent> = {}): HideStateEvent {
  return {
    phase: 'lobby',
    round: 1,
    remainingMs: null,
    role: null,
    seekerSessionId: null,
    seekerName: '',
    duriSeeker: false,
    hiddenLeft: 0,
    hiding: false,
    participants: [],
    volunteer: false,
    canStart: false,
    canSolo: false,
    ...over,
  };
}
const round = (phase: 'counting' | 'seeking', role: HideRole | null, over: Partial<HideStateEvent> = {}) =>
  state({ phase, role, seekerName: '모모', hiddenLeft: 2, remainingMs: 10_000, ...over });

describe('숨바꼭질 화면 모델 (업데이트 20-C)', () => {
  it('대기 정자 패널: 2명 이상이면 시작, 혼자면 두리와 놀기만, 술래 손들기는 늘 된다', () => {
    const people = [{ sessionId: 'a', name: '가', volunteer: false }, { sessionId: 'b', name: '나', volunteer: true }];
    const two = lobbyView(state({ participants: people, canStart: true }))!;
    expect(two).toMatchObject({ canStart: true, canSolo: false });
    expect(two.people).toHaveLength(2);
    const alone = lobbyView(state({ participants: [people[0]], canSolo: true }))!;
    expect(alone).toMatchObject({ canStart: false, canSolo: true });
    expect(lobbyView(state({ volunteer: true }))!.volunteerLabel).toContain('취소');
    expect(lobbyView(round('counting', 'hider'))).toBeNull();
    expect(lobbyView(null)).toBeNull();
  });

  it('세는 동안 술래만 화면이 가려지고 움직이지 못한다', () => {
    expect(showBlindOverlay(round('counting', 'seeker'))).toBe(true);
    expect(showBlindOverlay(round('counting', 'hider'))).toBe(false);
    expect(showBlindOverlay(round('seeking', 'seeker'))).toBe(false);
    expect(isHideFrozen(round('counting', 'seeker'))).toBe(true);
    expect(isHideFrozen(round('seeking', 'seeker'))).toBe(false);
  });

  it('숨은 사람: 숨기 전에도 말·점프는 못 하고, 숨으면 움직이지 못하고 웅크린 모습·나오기만 있다', () => {
    const before = round('counting', 'hider');
    const hidden = round('counting', 'hider', { hiding: true });
    expect(isHider(before)).toBe(true);
    expect(isHideFrozen(before)).toBe(false);
    expect(isHideFrozen(hidden)).toBe(true);
    expect(showHiddenSelf(hidden)).toBe(true);
    expect(showHiddenSelf(before)).toBe(false);
    // 구경꾼·술래는 숨은 사람이 아니다
    expect(isHider(round('seeking', 'spectator'))).toBe(false);
    expect(isHider(round('seeking', 'seeker'))).toBe(false);
    // 대기·결과 때는 숨은 사람 규칙이 없다
    expect(isHider(state({ role: 'hider' }))).toBe(false);
  });

  it('숨는 자리 앞 행동: 세는 중 숨는 사람 = 숨기, 찾는 중 술래 = 찾아보기, 숨어 있으면 어디서든 나오기만', () => {
    expect(spotAction(round('counting', 'hider'), true)?.kind).toBe('hide');
    expect(spotAction(round('counting', 'hider'), false)).toBeNull();
    expect(spotAction(round('seeking', 'seeker'), true)?.kind).toBe('search');
    expect(spotAction(round('seeking', 'seeker'), false)).toBeNull();
    expect(spotAction(round('counting', 'seeker'), true)).toBeNull();
    expect(spotAction(round('seeking', 'hider', { hiding: true }), false)?.kind).toBe('unhide');
    expect(spotAction(round('seeking', 'hider', { hiding: true }), true)?.kind).toBe('unhide');
    expect(spotAction(round('seeking', 'spectator'), true)).toBeNull();
    expect(spotAction(state(), true)).toBeNull();
    expect(spotAction(null, true)).toBeNull();
  });

  it('미니맵의 다른 사람 점: 숨바꼭질 숲에서는 대기·결과 때만, 다른 곳은 늘', () => {
    expect(showOtherPlayerDots('hideseek', state())).toBe(true);
    expect(showOtherPlayerDots('hideseek', state({ phase: 'done' }))).toBe(true);
    expect(showOtherPlayerDots('hideseek', round('counting', 'hider'))).toBe(false);
    expect(showOtherPlayerDots('hideseek', round('seeking', 'seeker'))).toBe(false);
    expect(showOtherPlayerDots('', round('seeking', 'seeker'))).toBe(true);
    expect(showOtherPlayerDots('adventure', null)).toBe(true);
  });

  it('친구 인사는 대기·결과 때만', () => {
    expect(canGreetInForest(state())).toBe(true);
    expect(canGreetInForest(state({ phase: 'done' }))).toBe(true);
    expect(canGreetInForest(round('seeking', 'seeker'))).toBe(false);
  });

  it('남은 시간: 서버가 보낸 값에서 받은 뒤 흐른 시간을 뺀다', () => {
    const s = round('counting', 'hider', { remainingMs: 10_000 });
    expect(remainingSeconds(s, 1000, 1000)).toBe(10);
    expect(remainingSeconds(s, 1000, 4500)).toBe(7);
    expect(remainingSeconds(s, 1000, 99_000)).toBe(0);
    expect(remainingSeconds(state(), 0, 0)).toBeNull();
    expect(remainingSeconds(null, 0, 0)).toBeNull();
  });

  it('안내 띠: 단계·역할마다 다르고, 숨은 사람의 자리 같은 건 글에 없다', () => {
    expect(hideBanner(null, null)).toBeNull();
    expect(hideBanner(round('counting', 'seeker'), 12)!.title).toContain('하나, 둘, 셋');
    expect(hideBanner(round('counting', 'hider'), 12)!.hint).toContain('E');
    expect(hideBanner(round('counting', 'hider', { hiding: true }), 5)!.title).toContain('나를 못 찾겠지');
    expect(hideBanner(round('seeking', 'seeker'), 30)!.title).toContain('2명');
    expect(hideBanner(round('seeking', 'spectator'), 30)!.title).toContain('아직 2명');
    expect(hideBanner(state({ phase: 'done' }), null)!.title).toContain('끝');
    for (const s of [round('counting', 'seeker'), round('seeking', 'seeker'), round('seeking', 'hider', { hiding: true })]) {
      expect(JSON.stringify(hideBanner(s, 9))).not.toMatch(/spot-\d/);
    }
  });

  it('결과 창: 결과별 제목, 도토리·한도·첫 칭호 안내, 벌칙 같은 말은 없다', () => {
    const base: HideResultEvent = { outcome: 'allFound', seekerName: '모모', survivors: [], acorns: 13, first: true, capped: false };
    const a = resultView(base, 'seeker');
    expect(a.title).toContain('모두 찾았어요');
    expect(a.lines.join(' ')).toContain('도토리 13개');
    expect(a.lines.join(' ')).toContain('숨바꼭질 꿈나무');
    const t = resultView({ ...base, outcome: 'timeUp', survivors: ['토토', '구구'], acorns: 5, first: false }, 'hider');
    expect(t.title).toContain('시간');
    expect(t.lines.join(' ')).toContain('토토, 구구');
    expect(t.lines.join(' ')).not.toContain('꿈나무');
    const cap = resultView({ ...base, acorns: 0, first: false, capped: true }, 'hider');
    expect(cap.lines.join(' ')).toContain('충분히');
    const failed = resultView({ ...base, acorns: 0, first: false, failed: true }, 'hider');
    expect(failed.lines.join(' ')).toContain('받지 못했어요');
    const abandoned = resultView({ ...base, outcome: 'abandoned', acorns: 0, first: false }, null);
    expect(abandoned.title).toContain('여기까지');
    for (const v of [a, t, cap, failed, abandoned]) expect(v.lines.join(' ')).not.toMatch(/실패|벌|잃/);
  });
});
