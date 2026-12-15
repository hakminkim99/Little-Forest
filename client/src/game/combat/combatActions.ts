/**
 * 업데이트 8-3B: 공격·기술 쓰기 (마우스 왼쪽 클릭·J·⚔️ 버튼 / Shift·🌀 버튼이 모두 여기로).
 * 클라는 "공격할래요" 의도만 보낸다. 대상·데미지·쿨다운·MP 는 서버가 확인한다.
 * 여기서 하는 확인은 헛된 요청을 줄이고 바로 휘두르는 모습을 그리기 위한 것뿐이다.
 */
import { BASIC_ATTACK, MP_SHORT_MESSAGE, WHIRL, isAdventureSpace, type CombatMove } from '@little-forest/shared';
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
  if (ui.menuOpen || ui.adminOpen || ui.bagOpen || ui.shopOpen || ui.smithOpen || ui.questJournalOpen || ui.minimapOpen || ui.guestPanelOpen) return false;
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
