/**
 * 업데이트 8-3B: 공격·기술 쓰기 (마우스 왼쪽 클릭·J·⚔️ 버튼 / Shift·🌀 버튼이 모두 여기로).
 * 클라는 "공격할래요" 의도만 보낸다. 대상·데미지·쿨다운·MP 는 서버가 확인한다.
 * 여기서 하는 확인은 헛된 요청을 줄이고 바로 휘두르는 모습을 그리기 위한 것뿐이다.
 */
import {
  BASIC_ATTACK,
  EAT_COOLDOWN_MS,
  EAT_OUTSIDE_MESSAGE,
  MP_SHORT_MESSAGE,
  WHIRL,
  eatBlockedReason,
  isBuffItemId,
  getCollectible,
  isAdventureSpace,
  withJosa,
  type CombatMove,
  type UsableItemId,
} from '@little-forest/shared';
import { useProgressStore } from '../../progress/progressStore';
import { newRequestId } from '../../shop/shopActions';
import { useNetworkStore } from '../../net/networkStore';
import { getVillageConnection } from '../../net/villageConnection';
import { useUiStore } from '../../store/uiStore';
import { useActivityStore } from '../../activity/activityStore';
import { useQuestStore } from '../../quest/questStore';
import { useSocialStore } from '../../social/socialStore';
import { isSpaceTransitioning } from '../space/spaceTransition';
import { lastLocalUse, markLocalSwing } from './combatFx';
import { isSelfFainted, useCombatStore } from './combatStore';

let mpToastAt = -Infinity;

export const COOLDOWN_MS: Record<CombatMove, number> = { attack: BASIC_ATTACK.cooldownMs, whirl: WHIRL.cooldownMs };

/** 지금 싸울 수 있는 상황인지 (모험의 숲 안, 창·대화가 닫혀 있음, 기절 아님) */
export function canFightNow(): boolean {
  const net = useNetworkStore.getState();
  if (!isAdventureSpace(net.selfSpace) || net.status === 'replaced') return false;
  const ui = useUiStore.getState();
  if (ui.menuOpen || ui.adminOpen || ui.bagOpen || ui.shopOpen || ui.smithOpen || ui.cookOpen || ui.questJournalOpen || ui.minimapOpen || ui.guestPanelOpen) return false;
  if (useActivityStore.getState().dialogue || useQuestStore.getState().panel) return false;
  if (isSpaceTransitioning() || isSelfFainted()) return false;
  if (net.players.find((p) => p.isSelf)?.furnitureAction) return false;
  return true;
}

/** 공격·기술 한 번. 보냈으면 true */
export function tryCombat(move: CombatMove, now = performance.now()): boolean {
  if (!canFightNow()) return false;
  const last = lastLocalUse[move];
  // 서버 쿨다운보다 아주 조금 짧게 (네트워크 흔들림으로 서버가 거절하지 않게는 서버가 판단)
  if (last !== undefined && now - last < COOLDOWN_MS[move] - 40) return false;
  if (move === 'whirl') {
    const self = useCombatStore.getState().self;
    if (self && self.mp < WHIRL.mpCost) {
      // 안내가 연달아 뜨지 않게 잠깐 동안은 한 번만
      if (now - mpToastAt > 1500) useSocialStore.getState().toast(MP_SHORT_MESSAGE, 'warn');
      mpToastAt = now;
      return false;
    }
  }
  const connection = getVillageConnection();
  const sent = move === 'attack' ? connection?.attack() : connection?.skill(move);
  if (!sent) return false;
  markLocalSwing(useNetworkStore.getState().selfSessionId, move, now);
  return true;
}

/** 쿨다운이 얼마나 남았는지 (0 = 쓸 수 있음, 1 = 막 씀) — 버튼의 원형 표시 */
export function cooldownLeft(move: CombatMove, now = performance.now()): number {
  const last = lastLocalUse[move];
  if (last === undefined) return 0;
  return Math.max(0, Math.min(1, 1 - (now - last) / COOLDOWN_MS[move]));
}

// ───────────── 업데이트 8-4: 복숭아·레몬 먹기 ─────────────

let lastEatAt = -Infinity;
let eatToastAt = -Infinity;

/** 가방에 있는 개수 (서버가 보낸 PLAYER_DATA) */
export function consumableCount(itemId: UsableItemId): number {
  return useProgressStore.getState().progress?.inventory.find((i) => i.itemId === itemId)?.quantity ?? 0;
}

function eatToast(text: string, now: number) {
  if (now - eatToastAt > 1200) useSocialStore.getState().toast(text, 'warn');
  eatToastAt = now;
}

/**
 * 먹기 한 번 (1·2 키, 🍑·🍋 버튼, 가방의 "먹기"). 보냈으면 true.
 * 회복량·쿨다운·가득 찼는지는 서버가 다시 확인한다. 여기서는 헛된 요청을 줄이고 바로 안내만 한다.
 * fromBag: 가방 창의 "먹기" 버튼 — 가방이 열려 있어도 먹을 수 있다.
 */
export function tryEat(itemId: UsableItemId, { fromBag = false, now = performance.now() }: { fromBag?: boolean; now?: number } = {}): boolean {
  const net = useNetworkStore.getState();
  if (!isAdventureSpace(net.selfSpace)) {
    eatToast(EAT_OUTSIDE_MESSAGE, now);
    return false;
  }
  if (net.status === 'replaced') return false;
  const ui = useUiStore.getState();
  if (ui.menuOpen || ui.adminOpen || (ui.bagOpen && !fromBag) || ui.shopOpen || ui.smithOpen || ui.cookOpen || ui.questJournalOpen || ui.minimapOpen || ui.guestPanelOpen) return false;
  if (useActivityStore.getState().dialogue || useQuestStore.getState().panel) return false;
  if (isSpaceTransitioning() || isSelfFainted()) return false;
  if (now - lastEatAt < EAT_COOLDOWN_MS - 40) return false;
  const name = getCollectible(itemId)?.name ?? itemId;
  if (consumableCount(itemId) <= 0) {
    eatToast(`가방에 ${withJosa(name, '이/가')} 없어요. ${itemId === 'peach' || itemId === 'lemon' ? '포근이 잡화점이나 텃밭에서 구할 수 있어요.' : isBuffItemId(itemId) || itemId === 'potion_hp' || itemId === 'potion_mp' || itemId === 'rice_ball' ? '포근이의 실용품 탭에서 살 수 있어요.' : '모닥불 부엌에서 만들 수 있어요.'}`, now);
    return false;
  }
  const self = useCombatStore.getState().self;
  const full = self && !isBuffItemId(itemId) ? eatBlockedReason(itemId, self) : null;
  if (full) {
    eatToast(full, now);
    return false;
  }
  if (!getVillageConnection()?.useItem({ requestId: newRequestId(), itemId })) return false;
  lastEatAt = now;
  return true;
}
