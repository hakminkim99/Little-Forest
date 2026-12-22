import { useEffect, useState } from 'react';
import { useActivityStore } from '../activity/activityStore';
import { useQuestStore } from '../quest/questStore';
import { useFriendshipStore } from '../friendship/friendshipStore';
import { useUiStore } from '../store/uiStore';
import { useCompactHud } from './compactHud';

/**
 * 업데이트 26-0: 휴대폰 간단 화면의 작은 창 (친구 · 시계 · 지금 나오는 것 · 반려동물 · 감정 표현 · 같이 놀기).
 * 한 번에 하나만 열린다 — 하나를 열면 다른 것은 닫힌다. 컴퓨터·태블릿에서는 예전처럼 각자 열고 닫는다.
 */
export type HudPopupId = 'friends' | 'clock' | 'now' | 'pet' | 'emote' | 'visit';

/** 작은 창의 바깥 상자에 붙이는 표시 (여기 안을 누르면 닫지 않는다) */
export const HUD_POPUP_ATTR = 'data-hud-popup';

export function useHudPopup(id: HudPopupId): [open: boolean, setOpen: (open: boolean) => void] {
  const compact = useCompactHud();
  const [local, setLocal] = useState(false);
  const shared = useUiStore((s) => s.hudPopup === id);
  if (!compact) return [local, setLocal];
  return [shared, (open) => setHudPopup(id, open)];
}

export function setHudPopup(id: HudPopupId, open: boolean): void {
  const { hudPopup, setHudPopup: set } = useUiStore.getState();
  if (open) set(id);
  // 이미 다른 창으로 바뀌었으면 그대로 둔다
  else if (hudPopup === id) set(null);
}

/** 이 자리를 누르면 열린 작은 창을 닫을지. 창 안과 조이스틱·점프(움직이는 중)는 닫지 않는다 */
export function closesHudPopup(target: { closest(selector: string): unknown } | null, open: HudPopupId | null): boolean {
  if (!open) return false;
  if (!target) return true;
  return !target.closest(`[${HUD_POPUP_ATTR}="${open}"]`) && !target.closest('.mobile-controls');
}

/** 화면을 크게 쓰는 창이 열려 있는지 (가방·상점·대화·부탁 …) */
function useBigWindowOpen(): boolean {
  const ui = useUiStore(
    (s) => s.bagOpen || s.shopOpen || s.smithOpen || s.cookOpen || s.menuOpen || s.questJournalOpen || s.adminOpen || s.minimapOpen || s.guestPanelOpen || s.seedPickerPlot !== null,
  );
  const talking = useActivityStore((s) => s.dialogue !== null);
  const quest = useQuestStore((s) => s.panel !== null);
  const villagerGift = useFriendshipStore((s) => s.giftFor !== null);
  return ui || talking || quest || villagerGift;
}

/** 바깥을 누르거나 큰 창이 열리면 작은 창을 닫는다 (Hud 에서 한 번만 쓴다) */
export function useHudPopupCloser(): void {
  const open = useUiStore((s) => s.hudPopup);
  const big = useBigWindowOpen();
  useEffect(() => {
    if (big) useUiStore.getState().setHudPopup(null);
  }, [big]);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (closesHudPopup(e.target instanceof Element ? e.target : null, open)) useUiStore.getState().setHudPopup(null);
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [open]);
}
