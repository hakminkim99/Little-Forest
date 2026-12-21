import { QUESTS, findPlaceAt, getHouseInterior, getQuest, getVillager, type PlayerQuest, type QuestDef, type QuestState } from '@little-forest/shared';
import { useActivityStore } from '../activity/activityStore';
import { useHomeEditStore } from '../game/homeEdit/homeEditStore';
import { useUiStore } from '../store/uiStore';
import { useQuestStore } from './questStore';

/**
 * 업데이트 6-2: Q 키로 여는 퀘스트 일지 (시작 가능 · 진행 중 · 완료).
 * 서버가 보낸 QuestState 만 읽어 화면에 나눠 보여 준다 — 진행도·완료를 여기서 계산하거나 바꾸지 않는다.
 * 퀘스트 목록은 QUESTS 에서 읽으므로 퀘스트가 늘어나도 이 파일을 고칠 필요가 없다.
 */

/** 업데이트 8-2: 'daily' = 오늘의 부탁 */
export type JournalTab = 'available' | 'inProgress' | 'completed' | 'daily';

export interface QuestJournal {
  /** 서버에서 퀘스트 상태를 받았는지 */
  ready: boolean;
  /** 지금 주민에게 말을 걸어 시작할 수 있는 퀘스트 */
  available: QuestDef | null;
  inProgress: { quest: QuestDef; current: PlayerQuest } | null;
  /** 보상까지 받은 퀘스트 (서버가 보낸 순서대로) */
  completed: QuestDef[];
  /** 앞의 퀘스트를 끝내야 열리는 퀘스트 수 (내용은 보여 주지 않는다) */
  lockedCount: number;
  /** 지금 있는 퀘스트를 모두 끝냈는지 */
  allDone: boolean;
}

const EMPTY_JOURNAL: QuestJournal = { ready: false, available: null, inProgress: null, completed: [], lockedCount: 0, allDone: false };

export function buildQuestJournal(state: QuestState | null): QuestJournal {
  if (!state) return EMPTY_JOURNAL;
  const completed = state.completed.map((id) => getQuest(id)).filter((q): q is QuestDef => Boolean(q));
  const currentQuest = state.current ? getQuest(state.current.questId) : undefined;
  const inProgress = currentQuest && state.current ? { quest: currentQuest, current: state.current } : null;
  const available = !inProgress && state.next ? (getQuest(state.next) ?? null) : null;
  const done = new Set<string>(state.completed);
  const lockedCount = QUESTS.filter((q) => !done.has(q.id) && q.id !== available?.id && q.id !== inProgress?.quest.id).length;
  const allDone = !inProgress && !available && QUESTS.every((q) => done.has(q.id));
  return { ready: true, available, inProgress, completed, lockedCount, allDone };
}

/** 창을 열 때 기본 탭: 진행 중인 게 있으면 '진행 중', 없으면 '시작 가능' */
export function defaultJournalTab(journal: QuestJournal): JournalTab {
  return journal.inProgress ? 'inProgress' : 'available';
}

/** 주민이 사는 곳 이름 (주민 home 근처 장소). 가까운 장소가 없으면 "마을 어딘가" */
export function giverPlaceName(villagerId: string): string {
  const v = getVillager(villagerId);
  if (!v) return '마을 어딘가';
  // 업데이트 25-C: 다른 공간에 사는 주민 (포근이 = 작은 상점 안 "포근이네 상점")
  if (v.space) return getHouseInterior(v.space)?.building.name ?? '마을 어딘가';
  return findPlaceAt(v.home.x, v.home.z, 4)?.name ?? '마을 어딘가';
}

/** Q 로 퀘스트 일지를 열어도 되는지 (다른 창·대화·가구 편집 중에는 열지 않는다) */
export function canOpenQuestJournal(): boolean {
  const ui = useUiStore.getState();
  if (ui.menuOpen || ui.adminOpen || ui.shopOpen || ui.smithOpen || ui.cookOpen || ui.bagOpen || ui.guestPanelOpen) return false;
  if (useActivityStore.getState().dialogue) return false;
  if (useQuestStore.getState().panel) return false;
  if (useHomeEditStore.getState().target) return false;
  return true;
}

/**
 * 퀘스트 일지 키 처리 (GameScreen 의 onKeyPress 에서 부른다). 처리했으면 true → 다른 조작으로 가지 않는다.
 * - 열려 있으면: Q·Esc 로 닫기, 다른 키는 받지 않음
 * - 닫혀 있으면: Q 로 열기 (열 수 있을 때만)
 */
export function handleQuestJournalKey(code: string): boolean {
  const ui = useUiStore.getState();
  if (ui.questJournalOpen) {
    if (code === 'KeyQ' || code === 'Escape') ui.closeQuestJournal();
    return true;
  }
  if (code === 'KeyQ' && canOpenQuestJournal()) {
    ui.openQuestJournal();
    return true;
  }
  return false;
}
