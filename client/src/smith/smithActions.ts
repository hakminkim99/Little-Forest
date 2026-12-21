import { SMITH_ID, type EnhanceResultEvent, type EquipmentSlot, type EquipmentTier, type OreCraftId } from '@little-forest/shared';
import { playSfx } from '../sound/soundscape';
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

/** 업데이트 25-B: 구리·철 도구·장식물 만들기 (요청 id·물건 id 만). 앞 요청이 끝나기 전에는 보내지 않는다 */
export function makeOreCraft(itemId: OreCraftId): boolean {
  const smith = useSmithStore.getState();
  if (smith.status !== 'open' || smith.pending || smith.enhancing || smith.making) return false;
  const requestId = newRequestId();
  smith.beginMake(requestId, itemId);
  if (!getVillageConnection()?.smithMake({ requestId, itemId })) {
    smith.abortMake('마을 서버에 연결되어 있지 않아요. 다시 연결되면 시도해 주세요.');
    return false;
  }
  return true;
}

/** 업데이트 23-D: 망치질 연출 (땅·땅·땅) 시간. 서버 답이 먼저 와도 이만큼은 두근두근 기다린다 */
export const ENHANCE_SUSPENSE_MS = 1500;
const HAMMER_BEATS = [0, 450, 900];
let hammerTimers: ReturnType<typeof setTimeout>[] = [];

/** 다이아 칼 강화 보내기 (요청 id 만). 앞 요청이 끝나기 전에는 보내지 않는다 */
export function enhanceSword(): boolean {
  const smith = useSmithStore.getState();
  if (smith.status !== 'open' || smith.pending || smith.enhancing) return false;
  const requestId = newRequestId();
  smith.beginEnhance(requestId, performance.now());
  if (!getVillageConnection()?.swordEnhance({ requestId })) {
    useSmithStore.setState({ enhancing: null, notice: { ok: false, text: '마을 서버에 연결되어 있지 않아요. 다시 연결되면 시도해 주세요.' } });
    return false;
  }
  hammerTimers.forEach(clearTimeout);
  hammerTimers = HAMMER_BEATS.map((ms) => setTimeout(() => playSfx('enhanceHammer'), ms));
  return true;
}

/** 서버 답: 망치질이 끝난 뒤 결과를 보여 준다 (실패 답은 바로) */
export function receiveEnhanceResult(e: EnhanceResultEvent): void {
  const p = useSmithStore.getState().enhancing;
  if (!p || p.requestId !== e.requestId) return;
  const show = () => {
    if (!useSmithStore.getState().finishEnhance(e)) return;
    if (e.ok) playSfx(e.magicSword ? 'magicSword' : e.success ? 'enhanceSuccess' : 'enhanceFail');
  };
  if (!e.ok) {
    hammerTimers.forEach(clearTimeout);
    hammerTimers = [];
    show();
    return;
  }
  const wait = Math.max(0, ENHANCE_SUSPENSE_MS - (performance.now() - p.startedAt));
  if (wait === 0) show();
  else setTimeout(show, wait);
}
