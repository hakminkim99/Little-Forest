import { getVillageConnection } from '../net/villageConnection';
import { useProgressStore } from '../progress/progressStore';
import { dailyInteraction } from './dailyJournal';
import { useQuestStore } from './questStore';

/** 서버가 이 시간 안에 답하지 않으면 버튼을 다시 누를 수 있게 되돌린다 */
const REPLY_TIMEOUT_MS = 6000;
let timer: ReturnType<typeof setTimeout> | null = null;

function send(action: 'start' | 'claim'): boolean {
  const q = useQuestStore.getState();
  if (!q.panel || q.pending) return false;
  const villagerId = q.panel.villagerId;
  q.begin(action);
  const conn = getVillageConnection();
  const daily = q.panel.daily === true;
  const sent = daily
    ? action === 'start'
      ? conn?.dailyStart(villagerId)
      : conn?.dailyClaim(villagerId)
    : action === 'start'
      ? conn?.questStart(villagerId)
      : conn?.questClaim(villagerId);
  if (!sent) {
    q.abort('마을 서버에 연결되어 있지 않아요. 다시 연결되면 해 주세요.');
    return false;
  }
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    if (useQuestStore.getState().pending === action) useQuestStore.getState().abort('답이 늦어지고 있어요. 잠시 후 다시 해 주세요.');
  }, REPLY_TIMEOUT_MS);
  return true;
}

/** 수락 (주민 id 만 보낸다 — 어떤 퀘스트인지는 서버가 정한다) */
export const acceptQuest = () => send('start');
/** 보상 받기 (목표 달성 여부는 서버·DB 가 다시 확인한다) */
export const claimQuest = () => send('claim');

export function closeQuestPanel(): void {
  useQuestStore.getState().close();
}

/** 이 주민에게서 다음 부탁을 바로 이어서 들을 수 있으면 (포근이 3번 → 4번) 창을 바꾼다 */
export function nextQuestFromSameVillager(): boolean {
  const p = useQuestStore.getState().panel;
  return !!p && useQuestStore.getState().openFor(p.villagerId);
}

/**
 * 업데이트 8-2: 오늘의 부탁 창에서 지금 할 일 (thanks 가 아니면 서버 상태·내 가방으로 그때그때 정한다
 * — 창을 연 채로 건네줄 물건을 받으면 바로 "보고하기"가 된다)
 */
export function dailyPanelKind(): 'offer' | 'progress' | 'claim' | 'done' | 'thanks' | null {
  const q = useQuestStore.getState();
  if (!q.panel?.daily) return null;
  if (q.panel.mode === 'thanks') return 'thanks';
  return dailyInteraction(q.daily, q.panel.villagerId, useProgressStore.getState().progress?.inventory)?.kind ?? null;
}

/** 대화창의 "📋 오늘의 부탁 듣기": 이 주민의 오늘의 부탁 창 열기 */
export function openDailyPanel(villagerId: string): boolean {
  return useQuestStore.getState().openDailyFor(villagerId as never, useProgressStore.getState().progress?.inventory);
}

/** E·Enter·Space: 창의 첫 번째 버튼 (수락 / 보상 받기 / 닫기) */
export function questPrimary(): void {
  const q = useQuestStore.getState();
  if (!q.panel || q.pending) return;
  if (q.panel.daily) {
    const kind = dailyPanelKind();
    if (kind === 'offer') acceptQuest();
    else if (kind === 'claim') claimQuest();
    else closeQuestPanel();
    return;
  }
  if (q.panel.mode === 'offer') acceptQuest();
  else if (q.panel.mode === 'claim') claimQuest();
  else closeQuestPanel();
}
