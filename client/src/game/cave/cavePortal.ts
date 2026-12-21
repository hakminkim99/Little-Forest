import { create } from 'zustand';
import { CAVE_NAME, CAVE_WARNING, cavePortalAdvice } from '@little-forest/shared';

/**
 * 업데이트 23-C: 모험의 숲 포탈 앞 확인창 ("여기 몬스터는 숲보다 훨씬 강해요!").
 * E 를 누르면 열리고, [들어가기]를 눌러야 서버에 ENTER_CAVE 를 보낸다 (거리·공간은 서버가 다시 확인).
 */
export interface CavePortalView {
  title: string;
  warning: string;
  /** 추천 장비보다 약할 때만 한 줄 더 */
  advice: string | null;
  enterLabel: string;
  cancelLabel: string;
}

/** 확인창 내용 (지금 칼·갑옷 등급으로) */
export function cavePortalView(weaponTier: number, armorTier: number): CavePortalView {
  return {
    title: `🔮 ${CAVE_NAME}`,
    warning: CAVE_WARNING,
    advice: cavePortalAdvice(weaponTier, armorTier),
    enterLabel: '들어가기',
    cancelLabel: '다음에',
  };
}

interface CavePortalState {
  open: boolean;
  setOpen(open: boolean): void;
}

export const useCavePortalStore = create<CavePortalState>((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
}));
