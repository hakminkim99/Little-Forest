import {
  dailyCountedDone,
  getDailyTemplate,
  getVillager,
  type DailyBoardEntry,
  type DailyState,
  type DailyTemplateDef,
} from '@little-forest/shared';
import { giverPlaceName } from './questJournal';

/**
 * 업데이트 8-2: 오늘의 부탁 화면 계산 (순수 함수).
 * 상태·진행도는 서버가 보낸 DailyState 그대로 읽는다. deliver(건네주기) 목표만 내 가방 수량으로 보여 준다
 * — 실제로 건네받을 수 있는지는 보고할 때 DB 가 다시 확인한다.
 */

type Inventory = readonly { itemId: string; quantity: number }[] | null | undefined;

export type DailyKind = 'offer' | 'progress' | 'claim' | 'done';

export interface DailyInteraction {
  kind: DailyKind;
  entry: DailyBoardEntry;
  template: DailyTemplateDef;
}

const have = (inventory: Inventory, itemId: string | null) => (itemId ? (inventory?.find((i) => i.itemId === itemId)?.quantity ?? 0) : 0);

/** 목표 줄: 세는 목표는 서버 진행도, 건네주기는 가방 수량 */
export interface DailyObjectiveRow {
  id: string;
  emoji: string;
  label: string;
  count: number;
  target: number;
  done: boolean;
  deliver: boolean;
}

export function dailyObjectiveRows(template: DailyTemplateDef, entry: DailyBoardEntry | null, inventory: Inventory): DailyObjectiveRow[] {
  return template.objectives.map((o) => {
    const deliver = o.event === 'deliver';
    const count = Math.min(deliver ? have(inventory, o.itemId) : (entry?.progress[o.id] ?? 0), o.target);
    return { id: o.id, emoji: o.emoji, label: o.label, count, target: o.target, done: count >= o.target, deliver };
  });
}

/** 보고할 수 있어 보이는지 (세는 목표 완료 + 건네줄 물건이 가방에 다 있음) */
export function dailyReadyToReport(template: DailyTemplateDef, entry: DailyBoardEntry, inventory: Inventory): boolean {
  if (entry.status === 'not_started' || entry.status === 'completed') return false;
  return dailyCountedDone(template, entry.progress) && template.objectives.every((o) => o.event !== 'deliver' || have(inventory, o.itemId) >= o.target);
}

/** 이 주민과 지금 할 수 있는 오늘의 부탁 일 (오늘 부탁이 없으면 null) */
export function dailyInteraction(state: DailyState | null, villagerId: string, inventory: Inventory): DailyInteraction | null {
  const entry = state?.board.find((e) => e.villagerId === villagerId);
  const template = entry ? getDailyTemplate(entry.templateId) : undefined;
  if (!entry || !template) return null;
  const kind: DailyKind =
    entry.status === 'not_started' ? 'offer' : entry.status === 'completed' ? 'done' : dailyReadyToReport(template, entry, inventory) ? 'claim' : 'progress';
  return { kind, entry, template };
}

/** 주민 머리 위 표시: 받을 수 있거나 진행 중이면 📋, 보고 가능하면 ❗, 끝났거나 없으면 없음 */
export function dailyMark(state: DailyState | null, villagerId: string, inventory: Inventory): '📋' | '❗' | null {
  const it = dailyInteraction(state, villagerId, inventory);
  if (!it || it.kind === 'done') return null;
  return it.kind === 'claim' ? '❗' : '📋';
}

/** "3시간 12분" (1분이 안 남았으면 "1분") */
export function formatResetCountdown(ms: number): string {
  const minutes = Math.max(1, Math.floor(Math.max(0, ms) / 60_000));
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m}분`;
  return m === 0 ? `${h}시간` : `${h}시간 ${m}분`;
}

/** 왼쪽 위 한 줄: "📋 오늘의 부탁 1/4" (보상까지 받은 수 / 오늘 부탁 수) */
export function dailyTrackerText(state: DailyState | null): string | null {
  if (!state || state.board.length === 0) return null;
  const done = state.board.filter((e) => e.status === 'completed').length;
  return `📋 오늘의 부탁 ${done}/${state.board.length}`;
}

const STATUS_LABEL: Record<DailyKind, string> = { offer: '받기 전', progress: '진행 중', claim: '보고 가능', done: '완료' };

export interface DailyJournalRow {
  villagerId: string;
  villagerName: string;
  villagerEmoji: string;
  template: DailyTemplateDef;
  kind: DailyKind;
  statusLabel: string;
  place: string;
  objectives: DailyObjectiveRow[];
}

/** 퀘스트 창 '오늘의 부탁' 탭 */
export function buildDailyJournal(state: DailyState | null, inventory: Inventory): DailyJournalRow[] {
  if (!state) return [];
  return state.board.flatMap((entry) => {
    const it = dailyInteraction(state, entry.villagerId, inventory);
    if (!it) return [];
    const v = getVillager(entry.villagerId);
    return [
      {
        villagerId: entry.villagerId,
        villagerName: v?.name ?? '주민',
        villagerEmoji: v?.emoji ?? '🐾',
        template: it.template,
        kind: it.kind,
        statusLabel: STATUS_LABEL[it.kind],
        place: giverPlaceName(entry.villagerId),
        objectives: dailyObjectiveRows(it.template, entry, inventory),
      },
    ];
  });
}
