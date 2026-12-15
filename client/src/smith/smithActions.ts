import { SMITH_ID, type EquipmentSlot, type EquipmentTier } from '@little-forest/shared';
import { useActivityStore } from '../activity/activityStore';
import { getVillageConnection } from '../net/villageConnection';
import { useUiStore } from '../store/uiStore';
import { newRequestId } from '../shop/shopActions';
import { useSmithStore } from './smithStore';

/** 대장간 열기를 서버가 이 시간 안에 답하지 않으면 다시 누를 수 있게 되돌린다 */
const OPEN_TIMEOUT_MS = 6000;
let openTimer: ReturnType<typeof setTimeout> | null = null;

function notify(text: string) {
  useUiStore.getState().setMessage({ sourceId: `villager:${SMITH_ID}`, title: '🔨 대장간', text });
}

/** 업데이트 8-3C: 뚝딱과의 대화 마지막 줄이면 대장간 열기 */
export function isSmithDialogueEnd(): boolean {
  const d = useActivityStore.getState().dialogue;
  return !!d && d.villagerId === SMITH_ID && d.index + 1 >= d.lines.length;
}

/** 서버에 대장간 열기 요청 (이미 열려 있거나 여는 중이면 무시) */
export function openSmithy(): boolean {
  if (useSmithStore.getState().status !== 'closed' || useUiStore.getState().smithOpen) return false;
  useSmithStore.getState().requestOpen();
  if (!getVillageConnection()?.smithOpen()) {
    useSmithStore.getState().close();
    notify('마을 서버에 연결되어 있을 때만 대장간을 쓸 수 있어요.');
    return false;
  }
  if (openTimer) clearTimeout(openTimer);
  openTimer = setTimeout(() => {
    openTimer = null;
    if (useSmithStore.getState().status === 'opening') {
      useSmithStore.getState().close();
      notify('대장간을 열지 못했어요. 잠시 후 다시 말을 걸어 주세요.');
    }
  }, OPEN_TIMEOUT_MS);
  return true;
}

export function closeSmithy(): void {
  useSmithStore.getState().close();
  useUiStore.getState().setSmithOpen(false);
}

/** 만들기·업그레이드 보내기. 앞 요청이 끝나기 전에는 보내지 않는다 (버튼도 잠김). 결과는 서버 답으로 */
export function craftEquipment(slot: EquipmentSlot, toTier: EquipmentTier): boolean {
  const smith = useSmithStore.getState();
  if (smith.status !== 'open' || smith.pending) return false;
  const pending = { requestId: newRequestId(), slot, toTier };
  smith.beginCraft(pending);
  if (!getVillageConnection()?.smithCraft(pending)) {
    smith.abortCraft('마을 서버에 연결되어 있지 않아요. 다시 연결되면 시도해 주세요.');
    return false;
  }
  return true;
}
