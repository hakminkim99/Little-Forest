import { resolveMinimapOn } from '@little-forest/shared';
import { useActivityStore } from '../../activity/activityStore';
import { useProgressStore } from '../../progress/progressStore';
import { useQuestStore } from '../../quest/questStore';
import { useUiStore } from '../../store/uiStore';
import { useHomeEditStore } from '../homeEdit/homeEditStore';

/** 미니맵을 보여 줄지 (메뉴의 "미니맵 보기", 계정에 저장) */
export function minimapEnabled(): boolean {
  return resolveMinimapOn(useProgressStore.getState().settings);
}

/** 대화 중·가구 편집 중이면 미니맵을 흐리게 하고 누를 수 없게 한다 (화면을 가리지 않게) */
export function minimapDimmed(): boolean {
  return Boolean(useActivityStore.getState().dialogue || useQuestStore.getState().panel || useHomeEditStore.getState().target);
}

/** M 으로 큰 지도를 열어도 되는지 (다른 창·대화·가구 편집 중이거나 미니맵을 꺼 두면 열지 않는다) */
export function canOpenMinimap(): boolean {
  const ui = useUiStore.getState();
  if (ui.menuOpen || ui.adminOpen || ui.shopOpen || ui.smithOpen || ui.cookOpen || ui.bagOpen || ui.guestPanelOpen || ui.questJournalOpen) return false;
  if (minimapDimmed()) return false;
  return minimapEnabled();
}

/**
 * 미니맵 키 처리 (GameScreen 의 onKeyPress 에서 부른다). 처리했으면 true → 다른 조작으로 가지 않는다.
 * - 크게 보는 중: M·Esc 로 닫기, 다른 키는 받지 않음
 * - 아니면: M 으로 크게 보기 (열 수 있을 때만)
 */
export function handleMinimapKey(code: string): boolean {
  const ui = useUiStore.getState();
  if (ui.minimapOpen) {
    if (code === 'KeyM' || code === 'Escape') ui.setMinimapOpen(false);
    return true;
  }
  if (code === 'KeyM' && canOpenMinimap()) {
    ui.setMinimapOpen(true);
    return true;
  }
  return false;
}
