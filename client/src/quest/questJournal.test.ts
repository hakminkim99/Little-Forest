/**
 * 업데이트 6-2 퀘스트 일지 — 서버가 보낸 QuestState 를 세 탭으로 나누는 계산과 Q 키 처리.
 * 화면(DOM)은 브라우저에서 따로 확인한다.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QUESTS, VILLAGERS, type QuestState } from '@little-forest/shared';
// activityStore 가 개발 모드에서 window 에 들여다보기 값을 단다 → 가짜 window (다른 클라 테스트와 같게)
vi.hoisted(() => {
  const g = globalThis as { window?: unknown };
  g.window ??= { location: { protocol: 'http:', hostname: 'localhost', origin: 'http://localhost' } };
});
// 진짜 진행 상황 저장소는 서버 주소(window)를 읽으므로 대신한다
vi.mock('../progress/progressStore', () => ({ useProgressStore: { getState: () => ({ settings: { mutedUserIds: [] } }) } }));
import { useUiStore } from '../store/uiStore';
import { useActivityStore } from '../activity/activityStore';
import { useHomeEditStore } from '../game/homeEdit/homeEditStore';
import { useQuestStore } from './questStore';
import { buildQuestJournal, canOpenQuestJournal, defaultJournalTab, giverPlaceName, handleQuestJournalKey } from './questJournal';

const ids = QUESTS.map((q) => q.id);
const progressOf = (n: number, status: 'active' | 'ready_to_claim' = 'active') => {
  const q = QUESTS[n];
  return {
    questId: q.id,
    status,
    progress: Object.fromEntries(q.objectives.map((o) => [o.id, status === 'ready_to_claim' ? o.target : 1])),
    startedAt: 1,
    completedAt: status === 'ready_to_claim' ? 2 : null,
    claimedAt: null,
  } as QuestState['current'];
};

describe('buildQuestJournal', () => {
  it('state 가 없으면 불러오는 중 (아무 탭에도 퀘스트가 없음)', () => {
    const j = buildQuestJournal(null);
    expect(j).toEqual({ ready: false, available: null, inProgress: null, completed: [], lockedCount: 0, allDone: false });
    expect(defaultJournalTab(j)).toBe('available');
  });

  it('처음: 첫 퀘스트만 시작 가능, 나머지는 잠김', () => {
    const j = buildQuestJournal({ current: null, completed: [], next: ids[0] });
    expect(j.ready).toBe(true);
    expect(j.available?.id).toBe(ids[0]);
    expect(j.inProgress).toBeNull();
    expect(j.completed).toEqual([]);
    expect(j.lockedCount).toBe(QUESTS.length - 1);
    expect(j.allDone).toBe(false);
    expect(defaultJournalTab(j)).toBe('available');
  });

  it('진행 중: 시작 가능은 비고, 진행도는 서버 값 그대로', () => {
    const current = progressOf(2);
    const j = buildQuestJournal({ current, completed: [ids[0], ids[1]], next: null });
    expect(j.available).toBeNull();
    expect(j.inProgress?.quest.id).toBe(ids[2]);
    expect(j.inProgress?.current).toBe(current);
    expect(j.completed.map((q) => q.id)).toEqual([ids[0], ids[1]]);
    expect(j.lockedCount).toBe(QUESTS.length - 3);
    expect(j.allDone).toBe(false);
    expect(defaultJournalTab(j)).toBe('inProgress');
  });

  it('보고 가능 상태도 진행 중 탭에 (상태를 그대로 넘긴다)', () => {
    const j = buildQuestJournal({ current: progressOf(0, 'ready_to_claim'), completed: [], next: null });
    expect(j.inProgress?.current.status).toBe('ready_to_claim');
    expect(defaultJournalTab(j)).toBe('inProgress');
  });

  it('중간까지 완료: 완료는 서버가 보낸 순서대로, 다음 퀘스트가 시작 가능', () => {
    const j = buildQuestJournal({ current: null, completed: ids.slice(0, 4), next: ids[4] });
    expect(j.completed.map((q) => q.id)).toEqual(ids.slice(0, 4));
    expect(j.available?.id).toBe(ids[4]);
    expect(j.lockedCount).toBe(QUESTS.length - 5);
  });

  it('전부 완료: 시작 가능·진행 중 없음, 잠긴 것 없음', () => {
    const j = buildQuestJournal({ current: null, completed: [...ids], next: null });
    expect(j.allDone).toBe(true);
    expect(j.available).toBeNull();
    expect(j.inProgress).toBeNull();
    expect(j.lockedCount).toBe(0);
    expect(j.completed).toHaveLength(QUESTS.length);
  });

  it('모르는 퀘스트 id 는 건너뛴다 (서버가 더 새 버전이어도 깨지지 않게)', () => {
    const j = buildQuestJournal({ current: null, completed: [ids[0], 'unknown_quest' as never], next: 'unknown_next' as never });
    expect(j.completed.map((q) => q.id)).toEqual([ids[0]]);
    expect(j.available).toBeNull();
  });
});

describe('giverPlaceName', () => {
  it('모든 주민이 사는 곳 이름을 받는다', () => {
    for (const v of VILLAGERS) expect(giverPlaceName(v.id)).not.toBe('마을 어딘가');
    expect(giverPlaceName('bori')).toBe('숲속 산책로');
    expect(giverPlaceName('pogeun')).toBe('포근이네 상점'); // 업데이트 25-C: 작은 상점 안
  });

  it('모르는 주민은 "마을 어딘가"', () => {
    expect(giverPlaceName('nobody')).toBe('마을 어딘가');
  });
});

describe('Q 키 (canOpenQuestJournal · handleQuestJournalKey)', () => {
  beforeEach(() => {
    useUiStore.setState({ menuOpen: false, adminOpen: false, shopOpen: false, bagOpen: false, guestPanelOpen: false, questJournalOpen: false, questJournalTab: null });
    useActivityStore.setState({ dialogue: null });
    useQuestStore.getState().reset();
    useHomeEditStore.getState().reset();
  });

  it('Q 로 열고, Q·Esc 로 닫는다. 열려 있는 동안 다른 키는 받지 않는다', () => {
    expect(handleQuestJournalKey('KeyQ')).toBe(true);
    expect(useUiStore.getState().questJournalOpen).toBe(true);
    expect(useUiStore.getState().questJournalTab).toBeNull();
    expect(handleQuestJournalKey('KeyE')).toBe(true);
    expect(useUiStore.getState().questJournalOpen).toBe(true);
    handleQuestJournalKey('KeyQ');
    expect(useUiStore.getState().questJournalOpen).toBe(false);
    handleQuestJournalKey('KeyQ');
    handleQuestJournalKey('Escape');
    expect(useUiStore.getState().questJournalOpen).toBe(false);
  });

  it('닫혀 있을 때 Q 가 아닌 키는 그냥 지나간다', () => {
    expect(handleQuestJournalKey('KeyE')).toBe(false);
    expect(handleQuestJournalKey('Escape')).toBe(false);
  });

  it.each([['menuOpen'], ['adminOpen'], ['shopOpen'], ['bagOpen'], ['guestPanelOpen']] as const)('%s 가 열려 있으면 열지 않는다', (k) => {
    useUiStore.setState({ [k]: true });
    expect(canOpenQuestJournal()).toBe(false);
    expect(handleQuestJournalKey('KeyQ')).toBe(false);
    expect(useUiStore.getState().questJournalOpen).toBe(false);
  });

  it('주민과 대화 중·부탁 창이 열려 있으면 열지 않는다', () => {
    useActivityStore.setState({ dialogue: { villagerId: 'momo', lines: ['안녕'], index: 0, gift: null, visits: 1 } as never });
    expect(canOpenQuestJournal()).toBe(false);
    useActivityStore.setState({ dialogue: null });
    useQuestStore.setState({ panel: { villagerId: 'momo', mode: 'offer' } });
    expect(canOpenQuestJournal()).toBe(false);
  });

  it('가구 편집 중이면 열지 않는다', () => {
    useHomeEditStore.setState({ target: { type: 'place', kind: 'chair' } as never });
    expect(canOpenQuestJournal()).toBe(false);
    expect(handleQuestJournalKey('KeyQ')).toBe(false);
  });

  it('트래커·📜 버튼처럼 탭을 골라 열 수 있다', () => {
    useUiStore.getState().openQuestJournal('inProgress');
    expect(useUiStore.getState().questJournalTab).toBe('inProgress');
    useUiStore.getState().closeQuestJournal();
    expect(useUiStore.getState()).toMatchObject({ questJournalOpen: false, questJournalTab: null });
  });
});
