import { getQuest, getVillager, type DailyState, type QuestState } from '@little-forest/shared';
import { dailyTrackerText } from '../quest/dailyJournal';
import type { JournalTab } from '../quest/questJournal';

/**
 * 업데이트 26-0: 휴대폰 간단 화면(.hud.compact)의 판단 모음 — 순수 함수라 시간을 넣어 테스트한다.
 */

// ───────────── 부탁 안내 한 줄 ─────────────

export interface QuestLine {
  text: string;
  /** 보고할 수 있다 (색으로 강조) */
  ready: boolean;
  /** 누르면 열 퀘스트 일지 탭 */
  tab: JournalTab;
}

/** 진행 중인 부탁(아직 안 끝난 첫 목표) → 말을 걸 주민 → 오늘의 부탁. 보여 줄 것이 없으면 null */
export function compactQuestLine(state: QuestState | null, daily: DailyState | null): QuestLine | null {
  const current = state?.current;
  const quest = current ? getQuest(current.questId) : undefined;
  if (current && quest) {
    if (current.status === 'ready_to_claim') {
      return { text: `✅ ${getVillager(quest.giver)?.name ?? '주민'}에게 보고하기`, ready: true, tab: 'inProgress' };
    }
    const o = quest.objectives.find((x) => (current.progress[x.id] ?? 0) < x.target) ?? quest.objectives[0];
    if (o) return { text: `${o.emoji} ${o.label} ${current.progress[o.id] ?? 0}/${o.target}`, ready: false, tab: 'inProgress' };
  }
  const next = state?.next ? getQuest(state.next) : undefined;
  if (next) {
    const giver = getVillager(next.giver);
    return { text: `📜 ${giver?.emoji ?? ''} ${giver?.name ?? '주민'}에게 말 걸기`, ready: false, tab: 'available' };
  }
  const text = dailyTrackerText(daily);
  return text ? { text, ready: false, tab: 'daily' } : null;
}

// ───────────── 상호작용 단추 ─────────────

/**
 * 큰 상호작용 단추를 보일지. 내 반려동물은 늘 곁에 있어서 그것뿐이면 숨긴다 (쓰다듬기는 반려동물 단추에 있다).
 * 친구의 반려동물·찾은 보물·주민·문 등은 그대로 보인다.
 */
export function showsInteractButton(targetId: string | null | undefined, selfSessionId: string | null | undefined): boolean {
  if (!targetId) return false;
  return !selfSessionId || targetId !== `pet:${selfSessionId}`;
}

// ───────────── 반려동물 단추 자동 접기 ─────────────

export const PET_FOLD_MS = 5000;

/** 펼친 반려동물 칸을 몇 ms 뒤에 접을지. 간식·이름 창이 열려 있으면 접지 않는다 (null) */
export function petFoldDelay(open: boolean, popupOpen: boolean): number | null {
  return open && !popupOpen ? PET_FOLD_MS : null;
}

// ───────────── 이벤트 배너 ─────────────

/** 이벤트 배너를 펼쳐 두는 시간 (그 뒤에는 아이콘 하나) */
export const EVENT_BANNER_OPEN_MS = 4000;

// ───────────── 알림 차례로 보이기 ─────────────

export interface QueuedToast {
  id: number;
  text: string;
  tone: string;
}

/** 혼자 있을 때 / 뒤에 기다리는 알림이 있을 때 보여 주는 시간 */
export const TOAST_SHOW_MS = 3200;
export const TOAST_SHOW_BUSY_MS = 1600;
/** 기다리는 알림은 이만큼까지 (넘치면 오래된 보통 알림부터 버린다. 경고는 버리지 않는다) */
export const TOAST_QUEUE_MAX = 4;

/** 새로 온 알림(id > lastId)을 기다리는 줄에 넣는다. 지금 보이거나 이미 기다리는 것과 같은 글이면 한 번만 */
export function enqueueToasts(
  queue: readonly QueuedToast[],
  incoming: readonly QueuedToast[],
  lastId: number,
  showing: QueuedToast | null,
): QueuedToast[] {
  const next = [...queue];
  for (const t of incoming) {
    if (t.id <= lastId || t.text === showing?.text || next.some((q) => q.text === t.text)) continue;
    next.push(t);
  }
  while (next.length > TOAST_QUEUE_MAX) {
    const i = next.findIndex((t) => t.tone !== 'warn');
    if (i < 0) break;
    next.splice(i, 1);
  }
  return next;
}

export function toastShowMs(waiting: number): number {
  return waiting > 0 ? TOAST_SHOW_BUSY_MS : TOAST_SHOW_MS;
}
