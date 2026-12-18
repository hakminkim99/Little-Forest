import { create } from 'zustand';
import type { HideDuriEvent, HidePoseEvent, HideResultEvent, HideStateEvent } from '@little-forest/shared';

/**
 * 업데이트 20-C: 숨바꼭질 화면 상태 (서버가 보낸 값 그대로).
 * - state: 서버가 나에게 보낸 판 상태 (역할별로 걸러져 있다 — 다른 사람이 어디에 숨었는지는 없다). 숲 밖이면 null.
 * - result: 방금 끝난 판의 결과 (결과 창)
 * 두리의 움직임·내 자리 보정처럼 매 프레임 쓰는 값은 React 상태가 아니라 아래 모듈 변수에 둔다.
 */
interface HideSeekState {
  state: HideStateEvent | null;
  /** state 를 받은 시각 (performance.now) — 남은 시간을 화면에서 줄여 가며 보여 줄 때 기준 */
  receivedAt: number;
  result: HideResultEvent | null;
  /** 새 판이 시작될 때마다 올라가는 번호 (효과를 한 번만 보여 주려고) */
  receiveState: (e: HideStateEvent, now: number) => void;
  receiveResult: (e: HideResultEvent) => void;
  dismissResult: () => void;
  clear: () => void;
}

export const useHideSeekStore = create<HideSeekState>((set) => ({
  state: null,
  receivedAt: 0,
  result: null,
  receiveState: (e, now) =>
    set((s) => ({
      state: e,
      receivedAt: now,
      // 새 판이 시작되면 이전 결과 창은 닫는다
      result: e.phase === 'counting' ? null : s.result,
    })),
  receiveResult: (e) => set({ result: e }),
  dismissResult: () => set({ result: null }),
  clear: () => {
    duriPose.active = false;
    set({ state: null, receivedAt: 0, result: null });
  },
}));

/** 두리가 술래일 때의 자리 (서버가 보낸 최신 값). 매 프레임 그리기용 */
export const duriPose = { x: 0, z: 0, rotY: 0, moving: false, active: false };

export function receiveDuri(e: HideDuriEvent): void {
  if (![e.x, e.z, e.rotY].every(Number.isFinite)) return;
  duriPose.x = e.x;
  duriPose.z = e.z;
  duriPose.rotY = e.rotY;
  duriPose.moving = !!e.moving;
  duriPose.active = true;
}

/**
 * 서버가 내 자리를 옮겼다 (숨기·나오기·정자로 돌아오기). LocalPlayer 가 다음 프레임에 꺼내 예측 이동을 새 자리로 맞춘다.
 * 한 번에 하나만 (마지막 것이 맞다).
 */
export const hidePoseRequest = { pending: null as HidePoseEvent | null };

export function receiveHidePose(e: HidePoseEvent): void {
  if (![e.x, e.z, e.rotY, e.lastInputSeq].every(Number.isFinite)) return;
  hidePoseRequest.pending = e;
}
