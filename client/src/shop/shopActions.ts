import { HIDE_DURI_ID, HIDE_RULES_LINES, SHOP_KEEPER_ID, SMITH_ID, petProductId, questInteraction, type PetKind, type ShopTradeType } from '@little-forest/shared';
import { useActivityStore } from '../activity/activityStore';
import { openDailyPanel, questPrimary } from '../quest/questActions';
import { useQuestStore } from '../quest/questStore';
import { getVillageConnection } from '../net/villageConnection';
import { useUiStore } from '../store/uiStore';
import { useShopStore } from './shopStore';
import { openSmithy } from '../smith/smithActions';
import { enterHideSeek } from '../hideseek/hideSeekActions';
import { dailyInteraction } from '../quest/dailyJournal';
import { useProgressStore } from '../progress/progressStore';
import { dialogueEndChoice, type DialogueEndAction, type DialogueEndChoice } from '../activity/dialogueEnd';

/** 상점 열기를 서버가 이 시간 안에 답하지 않으면 다시 누를 수 있게 되돌린다 */
const OPEN_TIMEOUT_MS = 6000;
let openTimer: ReturnType<typeof setTimeout> | null = null;

function notify(text: string) {
  useUiStore.getState().setMessage({ sourceId: `villager:${SHOP_KEEPER_ID}`, title: '도토리 상점', text });
}

/** 이 주민이 여는 곳 (포근이 상점·뚝딱 대장간·두리 숨바꼭질) */
export function dialoguePlace(villagerId: string): 'shop' | 'smith' | 'hide' | null {
  return villagerId === SHOP_KEEPER_ID ? 'shop' : villagerId === SMITH_ID ? 'smith' : villagerId === HIDE_DURI_ID ? 'hide' : null;
}

/** 지금 대화의 마지막 줄 버튼 (마지막 줄이 아니면 null). 대화창 그림과 E 키가 같이 쓴다 */
export function currentDialogueEnd(): DialogueEndChoice | null {
  const d = useActivityStore.getState().dialogue;
  if (!d || d.index + 1 < d.lines.length) return null;
  const q = useQuestStore.getState();
  const daily = dailyInteraction(q.daily, d.villagerId, useProgressStore.getState().progress?.inventory);
  return dialogueEndChoice({
    quest: !!questInteraction(q.state, d.villagerId),
    daily: daily?.kind ?? null,
    place: dialoguePlace(d.villagerId),
  });
}

/** 대화 마지막 줄의 버튼 하나를 실행한다 (대화창을 닫고 그 창을 연다) */
export function runDialogueEnd(action: DialogueEndAction): void {
  const activity = useActivityStore.getState();
  const d = activity.dialogue;
  if (!d) return;
  if (action === 'thanks') {
    activity.advanceDialogue();
    return;
  }
  activity.closeDialogue();
  if (action === 'quest') useQuestStore.getState().openFor(d.villagerId);
  else if (action === 'daily') openDailyPanel(d.villagerId);
  else if (action === 'shop') openShop();
  else if (action === 'hide') enterHideSeek();
  else if (action === 'hideRules') useUiStore.getState().setMessage({ sourceId: `villager:${d.villagerId}`, title: '두리의 숨바꼭질 규칙', text: HIDE_RULES_LINES.join(' ') });
  else openSmithy();
}

/**
 * 대화창의 "다음/고마워" (E·Enter·Space·버튼).
 * - 퀘스트 창이 열려 있으면 그 창의 첫 버튼 (Stage 5-4)
 * - 마지막 줄이면 dialogueEndChoice 의 큰 버튼: 연속 퀘스트 → 오늘의 부탁(받기·보고) → 상점·대장간 → 오늘의 부탁(진행) → 고마워
 *   (업데이트 13: 뚝딱·포근이에게 받을 부탁이 있으면 대장간·상점보다 부탁이 먼저. 대장간·상점은 옆 버튼)
 */
export function confirmDialogue(): void {
  if (useQuestStore.getState().panel) {
    questPrimary();
    return;
  }
  const activity = useActivityStore.getState();
  if (!activity.dialogue) return;
  const end = currentDialogueEnd();
  if (end) runDialogueEnd(end.primary);
  else activity.advanceDialogue();
}

/** 서버에 상점 열기 요청 (이미 열려 있거나 여는 중이면 무시 → 창이 두 번 뜨지 않는다) */
export function openShop(): boolean {
  if (useShopStore.getState().status !== 'closed' || useUiStore.getState().shopOpen) return false;
  useShopStore.getState().requestOpen();
  if (!getVillageConnection()?.shopOpen()) {
    useShopStore.getState().close();
    notify('마을 서버에 연결되어 있을 때만 상점을 열 수 있어요.');
    return false;
  }
  if (openTimer) clearTimeout(openTimer);
  openTimer = setTimeout(() => {
    openTimer = null;
    if (useShopStore.getState().status === 'opening') {
      useShopStore.getState().close();
      notify('상점을 열지 못했어요. 잠시 후 다시 말을 걸어 주세요.');
    }
  }, OPEN_TIMEOUT_MS);
  return true;
}

export function closeShop(): void {
  useShopStore.getState().close();
  useUiStore.getState().setShopOpen(false);
}

export function newRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  // 오래된 브라우저: RFC 4122 v4 모양으로
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * 거래 보내기. 앞의 거래가 끝나기 전에는 보내지 않는다 (버튼도 막혀 있다).
 * 결과(성공·실패)는 서버 답이 오면 shopStore 가 보여 준다.
 */
export function sendTrade(type: ShopTradeType, productId: string, quantity: number): boolean {
  const shop = useShopStore.getState();
  if (shop.status !== 'open' || shop.pending) return false;
  const pending = { requestId: newRequestId(), type, productId, quantity };
  shop.beginTrade(pending);
  if (!getVillageConnection()?.shopTrade(pending)) {
    shop.abortTrade('마을 서버에 연결되어 있지 않아요. 다시 연결되면 시도해 주세요.');
    return false;
  }
  return true;
}

/**
 * 업데이트 6-1A: 반려동물 사기 (한 마리). 요청 id·종류만 보낸다.
 * 결과는 SHOP_RESULT(type 'pet')로, 바뀐 내 반려동물은 MY_PETS 로 온다.
 */
export function buyPet(kind: PetKind): boolean {
  const shop = useShopStore.getState();
  if (shop.status !== 'open' || shop.pending) return false;
  const requestId = newRequestId();
  shop.beginTrade({ requestId, type: 'pet', productId: petProductId(kind), quantity: 1 });
  if (!getVillageConnection()?.petBuy({ requestId, kind })) {
    shop.abortTrade('마을 서버에 연결되어 있지 않아요. 다시 연결되면 시도해 주세요.');
    return false;
  }
  return true;
}

/**
 * 업데이트 8-4: 잡화 🪙 — 은색 동전으로 복숭아·레몬·씨앗 사기. 요청 id·아이템·수량만 보낸다.
 * 결과는 SHOP_RESULT(type 'coin'), 바뀐 가방은 PLAYER_DATA 로 온다.
 */
export function buyWithCoins(itemId: string, quantity: number): boolean {
  const shop = useShopStore.getState();
  if (shop.status !== 'open' || shop.pending) return false;
  const requestId = newRequestId();
  shop.beginTrade({ requestId, type: 'coin', productId: itemId, quantity });
  if (!getVillageConnection()?.coinShopBuy({ requestId, itemId, quantity })) {
    shop.abortTrade('마을 서버에 연결되어 있지 않아요. 다시 연결되면 시도해 주세요.');
    return false;
  }
  return true;
}

/**
 * 업데이트 20-B: 실용품 🌰 — 도토리로 물약·숫돌·비료·꽃씨 꾸러미·요리 재료 사기. 요청 id·상품 id·수량만 보낸다.
 * 가격·하루 한도는 서버와 DB 가 정한다. 결과는 SHOP_RESULT(type 'goods'), 바뀐 가방·도토리는 PLAYER_DATA 로 온다.
 */
export function buyGoods(itemId: string, quantity: number): boolean {
  const shop = useShopStore.getState();
  if (shop.status !== 'open' || shop.pending) return false;
  const requestId = newRequestId();
  shop.beginTrade({ requestId, type: 'goods', productId: itemId, quantity });
  if (!getVillageConnection()?.goodsBuy({ requestId, itemId, quantity })) {
    shop.abortTrade('마을 서버에 연결되어 있지 않아요. 다시 연결되면 시도해 주세요.');
    return false;
  }
  return true;
}
