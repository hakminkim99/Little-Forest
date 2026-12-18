import type { DailyKind } from '../quest/dailyJournal';

/**
 * 주민 대화 마지막 줄의 버튼 정하기 (대화창과 E·Enter·Space 가 같은 순서를 쓴다).
 *
 * - primary: 큰 버튼 (E 키) / secondary: 그 옆 작은 버튼 (없으면 null)
 * - 순서: 연속 퀘스트 → 오늘의 부탁(받기·보고) → 상점·대장간 → 오늘의 부탁(진행 상황) → 고마워
 * - 업데이트 13: 뚝딱·포근이는 예전엔 E 가 늘 대장간·상점을 열어서 오늘의 부탁을 받기 어려웠다.
 *   이제 받을 부탁이나 보고할 부탁이 있으면 그게 큰 버튼이 되고, 대장간·상점은 옆 버튼으로 간다.
 */
export type DialogueEndAction = 'quest' | 'daily' | 'shop' | 'smith' | 'hide' | 'hideRules' | 'thanks';

export interface DialogueEndInput {
  /** 이 주민과 할 연속 퀘스트 일이 있는지 */
  quest: boolean;
  /** 오늘 이 주민의 부탁 상태 (없거나 끝났으면 null) */
  daily: DailyKind | null;
  /** 이 주민이 여는 가게 (포근이 상점·뚝딱 대장간) */
  place: 'shop' | 'smith' | 'hide' | null;
}

export interface DialogueEndChoice {
  primary: DialogueEndAction;
  secondary: DialogueEndAction | null;
}

export function dialogueEndChoice({ quest, daily, place }: DialogueEndInput): DialogueEndChoice {
  const dailyOpen = daily !== null && daily !== 'done';
  const dailyUrgent = daily === 'offer' || daily === 'claim';
  const order: DialogueEndAction[] = [];
  if (quest) order.push('quest');
  if (dailyUrgent) order.push('daily');
  // 업데이트 20-C: 두리는 "놀러 들어가기"가 큰 버튼, "규칙 듣기"가 옆 버튼
  if (place === 'hide') order.push('hide', 'hideRules');
  else if (place) order.push(place);
  if (dailyOpen && !dailyUrgent) order.push('daily');
  if (order.length === 0) return { primary: 'thanks', secondary: null };
  return { primary: order[0], secondary: order[1] ?? null };
}
