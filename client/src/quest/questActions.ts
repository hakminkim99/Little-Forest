import { getVillageConnection } from '../net/villageConnection';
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
  const sent = action === 'start' ? conn?.questStart(villagerId) : conn?.questClaim(villagerId);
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

/** E·Enter·Space: 창의 첫 번째 버튼 (수락 / 보상 받기 / 닫기) */
export function questPrimary(): void {
  const q = useQuestStore.getState();
  if (!q.panel || q.pending) return;
  if (q.panel.mode === 'offer') acceptQuest();
  else if (q.panel.mode === 'claim') claimQuest();
  else closeQuestPanel();
}
