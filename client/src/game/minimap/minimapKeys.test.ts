import { beforeEach, describe, expect, it, vi } from 'vitest';

// activityStore 가 개발 모드에서 window 에 들여다보기 값을 단다 → 가짜 window (다른 클라 테스트와 같게)
vi.hoisted(() => {
  const g = globalThis as { window?: unknown };
  g.window ??= { location: { protocol: 'http:', hostname: 'localhost', origin: 'http://localhost' } };
});
// 진짜 진행 상황 저장소는 서버 주소(window)를 읽으므로 대신한다. settings 는 테스트마다 바꾼다
const settings = vi.hoisted(() => ({ current: { mutedUserIds: [], chatOpen: true, soundOn: true } as Record<string, unknown> }));
vi.mock('../../progress/progressStore', () => ({ useProgressStore: { getState: () => ({ settings: settings.current }) } }));

import { useUiStore } from '../../store/uiStore';
import { useActivityStore } from '../../activity/activityStore';
import { useHomeEditStore } from '../homeEdit/homeEditStore';
import { useQuestStore } from '../../quest/questStore';
import { canOpenMinimap, handleMinimapKey, minimapDimmed } from './minimapKeys';

describe('미니맵 M 키 (업데이트 8-1)', () => {
  beforeEach(() => {
    settings.current = { mutedUserIds: [], chatOpen: true, soundOn: true };
    useUiStore.setState({ minimapOpen: false, menuOpen: false, bagOpen: false, shopOpen: false, adminOpen: false, guestPanelOpen: false, questJournalOpen: false });
    useActivityStore.setState({ dialogue: null });
    useQuestStore.setState({ panel: null } as never);
    useHomeEditStore.setState({ target: null } as never);
  });

  it('M 으로 크게 보고, M·Esc 로 닫는다. 크게 보는 중에는 다른 키를 받지 않는다', () => {
    expect(handleMinimapKey('KeyM')).toBe(true);
    expect(useUiStore.getState().minimapOpen).toBe(true);
    expect(handleMinimapKey('KeyB')).toBe(true);
    expect(useUiStore.getState().minimapOpen).toBe(true);
    expect(handleMinimapKey('KeyM')).toBe(true);
    expect(useUiStore.getState().minimapOpen).toBe(false);
    handleMinimapKey('KeyM');
    expect(handleMinimapKey('Escape')).toBe(true);
    expect(useUiStore.getState().minimapOpen).toBe(false);
    // 닫혀 있을 때 다른 키는 그냥 지나간다
    expect(handleMinimapKey('KeyB')).toBe(false);
    expect(handleMinimapKey('Escape')).toBe(false);
  });

  it('가방·메뉴·상점·퀘스트 창이 열려 있으면 M 을 무시한다', () => {
    for (const open of [{ bagOpen: true }, { menuOpen: true }, { shopOpen: true }, { questJournalOpen: true }, { guestPanelOpen: true }]) {
      useUiStore.setState(open);
      expect(canOpenMinimap()).toBe(false);
      expect(handleMinimapKey('KeyM')).toBe(false);
      expect(useUiStore.getState().minimapOpen).toBe(false);
      useUiStore.setState({ bagOpen: false, menuOpen: false, shopOpen: false, questJournalOpen: false, guestPanelOpen: false });
    }
  });

  it('대화 중·가구 편집 중에는 흐려지고 열리지 않는다', () => {
    useActivityStore.setState({ dialogue: { villagerId: 'momo', lines: ['안녕'], index: 0, gift: null, visits: 1 } as never });
    expect(minimapDimmed()).toBe(true);
    expect(canOpenMinimap()).toBe(false);
    useActivityStore.setState({ dialogue: null });
    useHomeEditStore.setState({ target: { type: 'place', kind: 'chair' } as never });
    expect(minimapDimmed()).toBe(true);
    expect(canOpenMinimap()).toBe(false);
    useHomeEditStore.setState({ target: null } as never);
    expect(minimapDimmed()).toBe(false);
    expect(canOpenMinimap()).toBe(true);
  });

  it('메뉴에서 미니맵을 꺼 두면 M 도 무시한다', () => {
    settings.current = { ...settings.current, minimapOn: false };
    expect(canOpenMinimap()).toBe(false);
    expect(handleMinimapKey('KeyM')).toBe(false);
  });
});
