import type { HudPopupId } from '../ui/hudPopup';
import { create } from 'zustand';
import type { JournalTab } from '../quest/questJournal';

/** 지금 가까이 있어서 상호작용할 수 있는 대상 */
export interface InteractTarget {
  id: string;
  /** 버튼에 표시할 행동 이름 (예: "표지판 읽기") */
  actionLabel: string;
  /** 키보드(PC)에서 대신 보여 줄 안내 (예: "E 키를 눌러 집에 들어가기"). 없으면 actionLabel */
  keyboardLabel?: string;
}

/** 화면 가운데 아래에 뜨는 말풍선 (표지판 글 등) */
export interface MessageBubble {
  sourceId: string;
  title: string;
  text: string;
}

/**
 * 화면(UI)용 상태. 매 프레임 바뀌는 값(위치 등)은 넣지 않는다 — 리렌더가 많아지면 느려진다.
 */
interface UiState {
  /** 지금 내 캐릭터가 있는 장소 이름 */
  placeName: string | null;
  setPlaceName: (name: string | null) => void;

  menuOpen: boolean;
  setMenuOpen: (open: boolean) => void;

  /** Stage 5-3: 포근이의 도토리 상점 창 (서버가 열어도 된다고 답한 뒤에만 열린다) */
  shopOpen: boolean;
  setShopOpen: (open: boolean) => void;
  /** 업데이트 8-3C: 뚝딱의 대장간 창 */
  smithOpen: boolean;
  setSmithOpen: (open: boolean) => void;
  /** 업데이트 10: 모닥불 부엌 요리 창 */
  cookOpen: boolean;
  setCookOpen: (open: boolean) => void;
  /** 업데이트 8-4: 텃밭 씨앗 고르기 창 (고르는 칸 id, 닫혀 있으면 null) */
  seedPickerPlot: string | null;
  setSeedPickerPlot: (plotId: string | null) => void;

  /** 가방 창 (가방·도감·장식물·설정) */
  bagOpen: boolean;
  setBagOpen: (open: boolean) => void;

  /** 업데이트 6-2: 퀘스트 일지 창 (Q 키 / 📜 버튼) */
  questJournalOpen: boolean;
  /** 열 때 고른 탭 (null = 상태에 맞는 기본 탭) */
  questJournalTab: JournalTab | null;
  openQuestJournal: (tab?: JournalTab) => void;
  closeQuestJournal: () => void;

  /** 업데이트 8-1: 크게 본 미니맵 (M 키 / 미니맵 누르기) */
  minimapOpen: boolean;
  setMinimapOpen: (open: boolean) => void;

  /** 내 집 손님 관리 창 (초대·보낸 초대·놀러 온 손님) — 내 집 안에서만 */
  guestPanelOpen: boolean;
  setGuestPanelOpen: (open: boolean) => void;

  /** 마을 관리 창 (관리자만) */
  adminOpen: boolean;
  setAdminOpen: (open: boolean) => void;

  /** 업데이트 26-0: 휴대폰 간단 화면에서 지금 열린 작은 창 (한 번에 하나, ui/hudPopup.ts) */
  hudPopup: HudPopupId | null;
  setHudPopup: (id: HudPopupId | null) => void;

  interactTarget: InteractTarget | null;
  setInteractTarget: (target: InteractTarget | null) => void;

  message: MessageBubble | null;
  setMessage: (message: MessageBubble | null) => void;

  /** 3D 마을을 처음으로 다 그렸는지 (로딩 화면을 닫는 기준) */
  sceneReady: boolean;
  setSceneReady: (ready: boolean) => void;

  /** 개발용: 충돌 영역 표시 */
  showColliders: boolean;
  toggleColliders: () => void;
}

export const useUiStore = create<UiState>()((set) => ({
  placeName: null,
  setPlaceName: (placeName) => set((s) => (s.placeName === placeName ? s : { placeName })),

  menuOpen: false,
  setMenuOpen: (menuOpen) => set({ menuOpen }),
  sceneReady: false,
  setSceneReady: (sceneReady) => set({ sceneReady }),

  bagOpen: false,
  setBagOpen: (bagOpen) => set({ bagOpen }),

  questJournalOpen: false,
  questJournalTab: null,
  openQuestJournal: (tab) => set({ questJournalOpen: true, questJournalTab: tab ?? null }),
  closeQuestJournal: () => set({ questJournalOpen: false, questJournalTab: null }),

  minimapOpen: false,
  setMinimapOpen: (minimapOpen) => set({ minimapOpen }),

  shopOpen: false,
  setShopOpen: (shopOpen) => set({ shopOpen }),
  smithOpen: false,
  setSmithOpen: (smithOpen) => set({ smithOpen }),
  cookOpen: false,
  setCookOpen: (cookOpen) => set({ cookOpen }),
  seedPickerPlot: null,
  setSeedPickerPlot: (seedPickerPlot) => set({ seedPickerPlot }),

  guestPanelOpen: false,
  setGuestPanelOpen: (guestPanelOpen) => set((s) => (s.guestPanelOpen === guestPanelOpen ? s : { guestPanelOpen })),

  adminOpen: false,
  setAdminOpen: (adminOpen) => set({ adminOpen }),

  hudPopup: null,
  setHudPopup: (hudPopup) => set((s) => (s.hudPopup === hudPopup ? s : { hudPopup })),

  interactTarget: null,
  setInteractTarget: (target) =>
    set((s) => {
      if (s.interactTarget?.id === target?.id) return s;
      // 대상에서 멀어지면 그 대상의 말풍선도 닫는다
      const message = s.message && s.message.sourceId !== target?.id ? null : s.message;
      return { interactTarget: target, message };
    }),

  message: null,
  setMessage: (message) => set({ message }),

  showColliders: false,
  toggleColliders: () => set((s) => ({ showColliders: !s.showColliders })),
}));
