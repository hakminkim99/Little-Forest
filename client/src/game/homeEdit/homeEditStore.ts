import { create } from 'zustand';
import {
  HOME_ORIGIN,
  MESSAGE,
  homeRotStepOf,
  homeSpaceId,
  type HomeEditAction,
  type HomeEditResultEvent,
  type HomeFurnitureKind,
  type MoveHomeFurnitureMessage,
  type PlaceHomeFurnitureMessage,
  type RemoveHomeFurnitureMessage,
} from '@little-forest/shared';
import { useHomeStore } from '../../net/homeStore';
import { useNetworkStore } from '../../net/networkStore';
import { useSocialStore } from '../../social/socialStore';
import {
  checkPreview,
  editMessage,
  findStartSpot,
  furnitureName,
  nudgeDraft,
  overlapsCharacter,
  previewRow,
  rotateDraft,
  type Draft,
  type EditTarget,
  type NudgeDir,
  type PreviewCheck,
  withObjectParticle,
} from './homeEditModel';

/**
 * 내 집 꾸미기 상태 (개인 집 4-4단계) — 이 화면에만 있는 값.
 *
 * - 배치·보관함·revision 은 homeStore(서버가 보낸 MY_HOME)만 믿는다. 여기서는 "미리 보기 자리"만 들고 있다.
 * - 확정하면 서버에 요청만 보낸다. 서버가 성공하면 MY_HOME(새 배치·보관함)이 먼저 오고 결과가 뒤따른다
 *   → 그때 편집 모드를 끝낸다. 실패하면 배치는 그대로, 이유를 보여 준다.
 * - 내 집 밖으로 나가거나(공간이 바뀜) 집 정보가 지워지면 모두 정리한다.
 */

/** 요청을 보내는 쪽 (villageConnection 이 채운다 — 테스트에서는 가짜로) */
export interface HomeEditSender {
  send(type: string, payload: PlaceHomeFurnitureMessage | MoveHomeFurnitureMessage | RemoveHomeFurnitureMessage): boolean;
}

/** 편집에 필요한 바깥 값 (테스트에서 바꿀 수 있게) */
export const homeEditEnv: {
  sender: HomeEditSender | null;
  /** 카메라 방향 (방향키를 화면 기준으로) */
  cameraYaw: () => number;
  /** 내 캐릭터 월드 위치·방향 (처음 자리·겹침 확인) */
  selfPose: () => { x: number; z: number; rotY: number } | null;
} = { sender: null, cameraYaw: () => 0, selfPose: () => null };

/** 답이 이만큼 오지 않으면 버튼을 다시 쓸 수 있게 */
export const HOME_EDIT_TIMEOUT_MS = 10_000;

interface Pending {
  action: HomeEditAction;
  furnitureId: string | null;
  timer: ReturnType<typeof setTimeout>;
}

interface HomeEditState {
  /** 편집 중인 가구 (없으면 편집 모드 아님) */
  target: EditTarget | null;
  draft: Draft | null;
  /** 미리 보기 검사 결과 */
  check: PreviewCheck | null;
  /** 안내 (처음 자리를 못 찾음, 서버 거절 이유 등) */
  notice: string | null;
  /** 서버 답을 기다리는 요청 (있으면 확정·보관 버튼을 막는다) */
  pending: Omit<Pending, 'timer'> | null;

  startPlace(kind: HomeFurnitureKind): boolean;
  startMove(furnitureId: string): boolean;
  nudge(dir: NudgeDir, fine?: boolean): void;
  rotate(dir: 1 | -1): void;
  confirm(): boolean;
  cancel(): void;
  requestRemove(furnitureId: string): boolean;
  receiveResult(event: HomeEditResultEvent): void;
  /** 집 정보·공간이 바뀌었을 때 다시 맞추기 */
  sync(): void;
  reset(): void;
}

let pendingTimer: ReturnType<typeof setTimeout> | null = null;
function clearPendingTimer() {
  if (pendingTimer) clearTimeout(pendingTimer);
  pendingTimer = null;
}

/** 지금 내 집 안에 있는지 (집 정보가 있고, 서버가 정한 내 공간이 그 집) */
export function inOwnHome(): boolean {
  const home = useHomeStore.getState().home;
  const space = useNetworkStore.getState().selfSpace;
  return Boolean(home && useHomeStore.getState().status === 'ready' && space === homeSpaceId(home.homeId));
}

/** 보관함에 있는 그 종류 수 (모르면 0) */
export function storedQuantity(kind: HomeFurnitureKind): number {
  return useHomeStore.getState().storage?.find((s) => s.kind === kind)?.quantity ?? 0;
}

const toast = (text: string, tone: 'info' | 'warn' = 'info') => useSocialStore.getState().toast(text, tone);

const EMPTY = { target: null, draft: null, check: null, notice: null } as const;

export const useHomeEditStore = create<HomeEditState>()((set, get) => {
  const recheck = (target: EditTarget, draft: Draft): PreviewCheck => checkPreview(useHomeStore.getState().home?.furniture ?? [], target, draft);
  const setDraft = (draft: Draft) => {
    const { target } = get();
    if (!target) return;
    set({ draft, check: recheck(target, draft), notice: null });
  };
  const begin = (action: HomeEditAction, furnitureId: string | null, type: string, payload: Parameters<HomeEditSender['send']>[1]): boolean => {
    if (get().pending) return false;
    if (!homeEditEnv.sender?.send(type, payload)) {
      toast('마을 서버에 연결되어 있지 않아요.', 'warn');
      return false;
    }
    clearPendingTimer();
    pendingTimer = setTimeout(() => {
      pendingTimer = null;
      if (get().pending) {
        set({ pending: null, notice: '서버 답이 늦어요. 잠시 후 다시 해 주세요.' });
      }
    }, HOME_EDIT_TIMEOUT_MS);
    set({ pending: { action, furnitureId } });
    return true;
  };

  return {
    ...EMPTY,
    pending: null,

    startPlace(kind) {
      if (!inOwnHome() || get().pending) return false;
      if (storedQuantity(kind) < 1) {
        toast('보관함에 그 가구가 없어요.', 'warn');
        return false;
      }
      const home = useHomeStore.getState().home!;
      const pose = homeEditEnv.selfPose();
      const self = pose ? { x: pose.x - HOME_ORIGIN.x, z: pose.z - HOME_ORIGIN.z } : { x: 0, z: 0 };
      // 내 앞쪽 1.5 m 근처부터 찾는다
      const anchor = pose ? { x: self.x + Math.sin(pose.rotY) * 1.5, z: self.z + Math.cos(pose.rotY) * 1.5 } : { x: 0, z: 0 };
      const target: EditTarget = { type: 'place', kind };
      const spot = findStartSpot(home.furniture, kind, anchor, pose);
      const draft: Draft = spot ?? { x: Math.round(anchor.x * 4) / 4, z: Math.round(anchor.z * 4) / 4, rotStep: 0 };
      const check = recheck(target, draft);
      set({
        target,
        draft,
        check,
        notice: spot ? null : '놓을 수 있는 빈자리를 찾지 못했어요. 방향 버튼으로 직접 옮겨 주세요.',
      });
      return true;
    },

    startMove(furnitureId) {
      if (!inOwnHome() || get().pending) return false;
      const row = useHomeStore.getState().home!.furniture.find((f) => f.id === furnitureId);
      const rotStep = row ? homeRotStepOf(row.rotY) : null;
      if (!row || rotStep === null) return false;
      const target: EditTarget = { type: 'move', furnitureId, kind: row.kind };
      const draft: Draft = { x: row.x, z: row.z, rotStep };
      set({ target, draft, check: recheck(target, draft), notice: null });
      return true;
    },

    nudge(dir, fine = false) {
      const { draft, pending } = get();
      if (!draft || pending) return;
      setDraft(nudgeDraft(draft, dir, fine, homeEditEnv.cameraYaw()));
    },

    rotate(dir) {
      const { draft, pending } = get();
      if (!draft || pending) return;
      setDraft(rotateDraft(draft, dir));
    },

    confirm() {
      const { target, draft, check, pending } = get();
      if (!target || !draft || pending || !inOwnHome()) return false;
      if (!check?.ok) return false;
      // 내 캐릭터와 겹치면 보내지 않는다 (다른 캐릭터·쓰는 중인 가구는 서버가 판단)
      const pose = homeEditEnv.selfPose();
      if (pose && overlapsCharacter(previewRow(target, draft), pose)) {
        set({ notice: editMessage('player_blocked') });
        return false;
      }
      const revision = useHomeStore.getState().home!.revision;
      if (target.type === 'place') {
        return begin('place', null, MESSAGE.PLACE_HOME_FURNITURE, { kind: target.kind, x: draft.x, z: draft.z, rotStep: draft.rotStep, revision });
      }
      return begin('move', target.furnitureId, MESSAGE.MOVE_HOME_FURNITURE, {
        furnitureId: target.furnitureId,
        x: draft.x,
        z: draft.z,
        rotStep: draft.rotStep,
        revision,
      });
    },

    cancel() {
      // 기다리는 요청은 그대로 둔다 (답이 오면 그때 정리)
      set({ ...EMPTY });
    },

    requestRemove(furnitureId) {
      if (!inOwnHome() || get().pending) return false;
      const home = useHomeStore.getState().home!;
      if (!home.furniture.some((f) => f.id === furnitureId)) return false;
      return begin('remove', furnitureId, MESSAGE.REMOVE_HOME_FURNITURE, { furnitureId, revision: home.revision });
    },

    receiveResult(event) {
      const pending = get().pending;
      if (!event || typeof event !== 'object' || !pending || event.action !== pending.action) return;
      clearPendingTimer();
      if (event.ok) {
        const target = get().target;
        const name = withObjectParticle(target ? furnitureName(target.kind) : '가구');
        const text = event.action === 'place' ? `${name} 놓았어요.` : event.action === 'move' ? `${name} 옮겼어요.` : '가구를 보관함에 넣었어요.';
        // 보관은 편집 모드와 따로 — 편집 중이던 가구가 그대로 있으면 모드를 유지한다
        if (event.action === 'remove') set({ pending: null });
        else set({ ...EMPTY, pending: null });
        toast(`✅ ${text}`);
        get().sync();
        return;
      }
      const reason = editMessage(event.code);
      toast(`⚠️ ${reason}`, 'warn');
      // 배치가 바뀌었거나(최신 배치를 이미 받음) 가구가 없어졌으면 편집을 끝낸다. 그 밖에는 자리를 고쳐 다시 할 수 있게 남긴다
      if (event.code === 'conflict' || event.code === 'not_found' || event.code === 'not_owner') set({ ...EMPTY, pending: null, notice: null });
      else set({ pending: null, notice: get().target ? reason : null });
      get().sync();
    },

    sync() {
      if (!inOwnHome()) {
        if (get().target || get().pending) get().reset();
        return;
      }
      const { target, draft } = get();
      if (!target || !draft) return;
      const home = useHomeStore.getState().home!;
      if (target.type === 'move' && !home.furniture.some((f) => f.id === target.furnitureId)) {
        set({ ...EMPTY });
        return;
      }
      set({ check: recheck(target, draft) });
    },

    reset() {
      clearPendingTimer();
      set({ ...EMPTY, pending: null });
    },
  };
});

/** 편집 중에 숨길(미리 보기와 겹쳐 그리지 않을) 가구 id */
export function useHiddenFurnitureId(): string | null {
  return useHomeEditStore((s) => (s.target?.type === 'move' ? s.target.furnitureId : null));
}

/**
 * 편집 모드 키 (keyboardInput 의 가로채기로 연결). 처리했으면 true → 캐릭터 이동·다른 단축키로 가지 않는다.
 * 방향키: 0.25 m (Shift 0.05 m), Q: 반시계, E: 시계, Enter: 확정, Esc: 취소. 그 밖의 키(WASD 등)는 평소대로.
 */
export function handleEditKey(code: string, info: { shift: boolean; repeat: boolean }): boolean {
  const s = useHomeEditStore.getState();
  if (!s.target) return false;
  const dir: NudgeDir | null =
    code === 'ArrowUp' ? 'up' : code === 'ArrowDown' ? 'down' : code === 'ArrowLeft' ? 'left' : code === 'ArrowRight' ? 'right' : null;
  if (dir) {
    s.nudge(dir, info.shift);
    return true;
  }
  if (code === 'KeyQ' || code === 'KeyE') {
    if (!info.repeat) s.rotate(code === 'KeyQ' ? 1 : -1);
    return true;
  }
  if (code === 'Enter' || code === 'NumpadEnter') {
    if (!info.repeat) s.confirm();
    return true;
  }
  if (code === 'Escape') {
    if (!info.repeat) s.cancel();
    return true;
  }
  return false;
}
