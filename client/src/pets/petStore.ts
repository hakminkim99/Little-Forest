import { create } from 'zustand';
import type { MyPets, OwnedPet, PetKind, PetResultEvent } from '@little-forest/shared';

/**
 * 업데이트 6-1A: 내 반려동물 (서버가 보낸 MY_PETS 그대로).
 * - 목록·데리고 다니는 반려동물은 서버 답으로만 바뀐다. 버튼을 눌러도 답이 오기 전에는 바뀐 척하지 않는다.
 * - 고르기 요청을 보내면 답(MY_PETS 또는 PET_RESULT)이 올 때까지 다른 고르기를 막는다.
 */
interface PetState {
  /** 서버에서 한 번이라도 받았는지 */
  loaded: boolean;
  pets: OwnedPet[];
  activePet: PetKind | null;
  /** 고르기 요청을 보내고 답을 기다리는 중 */
  busy: boolean;
  /** 업데이트 19-A: 간식·이름 요청을 보내고 답을 기다리는 중 (답이 올 때까지 다른 돌봄은 막는다) */
  careBusy: boolean;
  /** 실패 안내 (성공하면 지운다) */
  notice: string | null;
  receive: (e: MyPets) => void;
  receiveResult: (e: PetResultEvent) => void;
  beginSet: () => void;
  beginCare: () => void;
  endCare: () => void;
  abortSet: (text: string) => void;
  reset: () => void;
}

const initial = { loaded: false, pets: [] as OwnedPet[], activePet: null as PetKind | null, busy: false, careBusy: false, notice: null as string | null };

export const usePetStore = create<PetState>((set) => ({
  ...initial,
  receive: (e) => set({ loaded: true, pets: e.pets, activePet: e.activePet, busy: false, notice: null }),
  receiveResult: (e) => set(e.ok ? { busy: false } : { busy: false, notice: e.message }),
  beginSet: () => set({ busy: true, notice: null }),
  beginCare: () => set({ careBusy: true }),
  endCare: () => set({ careBusy: false }),
  abortSet: (text) => set({ busy: false, notice: text }),
  reset: () => set({ ...initial }),
}));
