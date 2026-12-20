import { create } from 'zustand';
import type { BugInstance } from '@little-forest/shared';

/**
 * 업데이트 22-C: 마을 곤충 (서버가 보낸 state.bugs — 마을 공간에 있을 때만 온다).
 * 곤충이 생기거나 사라질 때만 바뀌므로 React 상태에 둔다. 돌아다니는 위치는 매 프레임 bugPositionAt 으로 계산한다.
 */
export interface BugView extends BugInstance {
  id: string;
}

interface BugStore {
  bugs: BugView[];
  setBugs(bugs: BugView[]): void;
  clear(): void;
}

export const useBugStore = create<BugStore>((set) => ({
  bugs: [],
  setBugs: (bugs) => set({ bugs }),
  clear: () => set({ bugs: [] }),
}));
