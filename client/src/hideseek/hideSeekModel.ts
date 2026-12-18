import {
  HIDE_SPACE,
  isHideSeekSpace,
  type HideResultEvent,
  type HideRole,
  type HideStateEvent,
} from '@little-forest/shared';

/**
 * 업데이트 20-C: 숨바꼭질 화면에 무엇을 보여 줄지 정하는 순수 함수들 (React 없이 테스트한다).
 * 서버가 나에게만 보낸 상태(HideStateEvent)로만 정한다 — 숨은 사람이 어디 있는지는 이 값에 없다.
 */

/** 지금 단계의 남은 초 (서버가 보낸 값에서 받은 뒤 흐른 시간을 뺀다) */
export function remainingSeconds(state: HideStateEvent | null, receivedAt: number, now: number): number | null {
  if (!state || state.remainingMs === null) return null;
  return Math.max(0, Math.ceil((state.remainingMs - (now - receivedAt)) / 1000));
}

/** 판이 진행 중인지 (세는 중·찾는 중) */
export const isRoundActive = (s: HideStateEvent | null): boolean => !!s && (s.phase === 'counting' || s.phase === 'seeking');

/** 내가 움직일 수 없는 상태 (자리에 숨어 있거나, 술래로 세는 중) */
export function isHideFrozen(s: HideStateEvent | null): boolean {
  if (!s) return false;
  if (s.phase === 'counting' && s.role === 'seeker') return true;
  return isRoundActive(s) && s.hiding;
}

/** 숨은 사람(숨기 전 포함)은 말·인사·점프를 하지 않는다 */
export const isHider = (s: HideStateEvent | null): boolean => isRoundActive(s) && s?.role === 'hider';

/** 술래가 세는 동안 화면을 가리는지 ("눈 감고 하나, 둘, 셋…") */
export const showBlindOverlay = (s: HideStateEvent | null): boolean => !!s && s.phase === 'counting' && s.role === 'seeker';

/** 숨은 내 모습을 반투명하게 + "나를 못 찾겠지~" 를 보여 줄지 */
export const showHiddenSelf = (s: HideStateEvent | null): boolean => !!s && isRoundActive(s) && s.hiding;

/**
 * 미니맵에 다른 사람 점을 찍는지: 대기·결과 단계에서만 (판 중에는 누가 어디 있는지 알 수 없게).
 * 숲 밖(마을·집 등)이면 지금처럼 찍는다.
 */
export function showOtherPlayerDots(space: string, s: HideStateEvent | null): boolean {
  if (!isHideSeekSpace(space)) return true;
  return !s || s.phase === 'lobby' || s.phase === 'done';
}

/** 위쪽 안내 띠 */
export interface HideBanner {
  emoji: string;
  title: string;
  hint: string;
}

export function hideBanner(s: HideStateEvent | null, seconds: number | null): HideBanner | null {
  if (!s) return null;
  const time = seconds === null ? '' : ` · ${seconds}초`;
  const left = s.hiddenLeft;
  switch (s.phase) {
    case 'lobby':
      return { emoji: '🌳', title: '숨바꼭질 숲', hint: '친구가 모이면 시작해요. 혼자라면 두리와 놀 수 있어요.' };
    case 'counting':
      if (s.role === 'seeker') return { emoji: '🙈', title: `하나, 둘, 셋…${time}`, hint: '눈을 감고 세는 중이에요. 다 세면 찾으러 가요!' };
      if (s.hiding) return { emoji: '🤫', title: `나를 못 찾겠지~${time}`, hint: '조용히 기다려요. 나오고 싶으면 E 를 눌러요.' };
      if (s.role === 'hider') return { emoji: '🏃', title: `${s.seekerName}가 세는 중!${time}`, hint: '숨는 자리 가까이 가서 E 를 눌러 숨어요.' };
      return { emoji: '👀', title: `${s.seekerName}가 세는 중${time}`, hint: '구경하고 있어요. 다음 판에 같이 해요!' };
    case 'seeking':
      if (s.role === 'seeker') return { emoji: '🔍', title: `숨은 친구 ${left}명${time}`, hint: '숨는 자리 앞에서 E 를 눌러 찾아봐요.' };
      if (s.hiding) return { emoji: '🤫', title: `나를 못 찾겠지~${time}`, hint: '들키면 괜찮아요, 같이 구경해요. 나오려면 E.' };
      if (s.role === 'hider') return { emoji: '🙈', title: `아직 ${left}명 숨어 있어요${time}`, hint: '' };
      return { emoji: '👀', title: `아직 ${left}명 숨어 있어요${time}`, hint: '구경 중이에요. 곧 다음 판이 시작돼요!' };
    case 'done':
      return { emoji: '🎉', title: '한 판 끝!', hint: '잠시 뒤 정자로 돌아가요.' };
  }
}

/** 대기 정자 패널 */
export interface LobbyView {
  people: { sessionId: string; name: string; volunteer: boolean }[];
  canStart: boolean;
  canSolo: boolean;
  volunteer: boolean;
  startLabel: string;
  volunteerLabel: string;
  soloLabel: string;
}

export function lobbyView(s: HideStateEvent | null): LobbyView | null {
  if (!s || s.phase !== 'lobby') return null;
  return {
    people: s.participants,
    canStart: s.canStart,
    canSolo: s.canSolo,
    volunteer: s.volunteer,
    startLabel: '▶ 시작하기',
    volunteerLabel: s.volunteer ? '🙋 술래 할래요 (취소)' : '🙋 술래 할래요',
    soloLabel: '🦝 두리와 둘이 놀기',
  };
}

/** 숨는 자리 앞에서 E 로 할 수 있는 일 (없으면 null) */
export type HideSpotAction = { kind: 'hide' | 'unhide' | 'search'; label: string; keyboardLabel: string };

export function spotAction(s: HideStateEvent | null, nearSpot: boolean): HideSpotAction | null {
  if (!s) return null;
  // 숨어 있으면 어디서든 나오기만
  if (isRoundActive(s) && s.hiding) {
    return { kind: 'unhide', label: '🌿 나오기', keyboardLabel: 'E 키를 눌러 나오기' };
  }
  if (!nearSpot) return null;
  if (s.phase === 'counting' && s.role === 'hider') return { kind: 'hide', label: '🙈 여기에 숨기', keyboardLabel: 'E 키를 눌러 숨기' };
  if (s.phase === 'seeking' && s.role === 'seeker') return { kind: 'search', label: '🔍 찾아보기', keyboardLabel: 'E 키를 눌러 찾아보기' };
  return null;
}

/** 대기·결과 단계에서만 친구에게 인사할 수 있다 */
export const canGreetInForest = (s: HideStateEvent | null): boolean => !s || s.phase === 'lobby' || s.phase === 'done';

/** 결과 창 글 */
export interface ResultView {
  title: string;
  lines: string[];
}

export function resultView(r: HideResultEvent, myRole: HideRole | null): ResultView {
  const title = r.outcome === 'allFound' ? '모두 찾았어요! 🎉' : r.outcome === 'timeUp' ? '시간이 다 됐어요! ⏰' : '이번 판은 여기까지! 🍃';
  const lines: string[] = [];
  lines.push(`술래: ${r.seekerName}`);
  if (r.outcome === 'timeUp' && r.survivors.length > 0) lines.push(`끝까지 숨은 친구: ${r.survivors.join(', ')} 🙈`);
  if (r.failed) lines.push('도토리를 지금은 받지 못했어요. 다음 판에 또 놀아요!');
  else if (r.acorns > 0) lines.push(`🌰 도토리 ${r.acorns}개를 받았어요!`);
  else if (r.capped) lines.push('오늘은 도토리를 충분히 받았어요. 더 놀아도 괜찮아요! 💛');
  else lines.push(myRole === null ? '다음 판에 같이 해요!' : '같이 놀아서 즐거웠어요! 💛');
  if (r.first && r.acorns > 0) lines.push('🙈 처음 한 판을 끝냈어요! 칭호 "숨바꼭질 꿈나무"를 받았어요. 가방 → 도감에서 달 수 있어요.');
  return { title, lines };
}

/** 이 공간 id 가 숨바꼭질 숲인지 */
export const isInHideSeek = (space: string): boolean => space === HIDE_SPACE;
