import { describe, expect, it, vi } from 'vitest';
import { CONTROLS_HELP_STORAGE_KEY, loadControlsHelpOpen, saveControlsHelpOpen } from './controlsHelp';

describe('조작 안내 접기·펼치기', () => {
  it('처음에는 펼쳐져 있고, 접으면 기억했다가 다시 펼 수 있다', () => {
    const mem = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) });
    expect(loadControlsHelpOpen()).toBe(true);
    saveControlsHelpOpen(false);
    expect(mem.get(CONTROLS_HELP_STORAGE_KEY)).toBe('0');
    expect(loadControlsHelpOpen()).toBe(false);
    saveControlsHelpOpen(true);
    expect(loadControlsHelpOpen()).toBe(true);
    vi.unstubAllGlobals();
  });

  it('저장이 막힌 브라우저에서도 오류 없이 펼쳐진 채로', () => {
    const blocked = () => {
      throw new Error('blocked');
    };
    vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked });
    expect(loadControlsHelpOpen()).toBe(true);
    expect(() => saveControlsHelpOpen(false)).not.toThrow();
    vi.unstubAllGlobals();
  });
});
