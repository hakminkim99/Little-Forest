import { describe, expect, it, vi } from 'vitest';

const mem = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, v),
  removeItem: (k: string) => void mem.delete(k),
});

describe('시간대 설정 (업데이트 7-A)', () => {
  it('처음은 자동, 고르면 브라우저에 저장되고 다시 열어도 유지. 이상한 값은 무시', async () => {
    mem.set('lf.timeMode', 'evening'); // 모르는 값 → 자동
    const { useTimeModeStore, TIME_MODE_STORAGE_KEY } = await import('./timeModeStore');
    expect(useTimeModeStore.getState().mode).toBe('auto');
    useTimeModeStore.getState().setMode('night');
    expect(useTimeModeStore.getState().mode).toBe('night');
    expect(mem.get(TIME_MODE_STORAGE_KEY)).toBe('night');
    useTimeModeStore.getState().setMode('dusk' as never);
    expect(useTimeModeStore.getState().mode).toBe('night');

    vi.resetModules();
    const again = await import('./timeModeStore');
    expect(again.useTimeModeStore.getState().mode).toBe('night');
  });

  it('저장이 막힌 브라우저에서도 이번 접속에는 적용된다', async () => {
    vi.resetModules();
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    });
    const { useTimeModeStore } = await import('./timeModeStore');
    expect(useTimeModeStore.getState().mode).toBe('auto');
    useTimeModeStore.getState().setMode('morning');
    expect(useTimeModeStore.getState().mode).toBe('morning');
  });
});
