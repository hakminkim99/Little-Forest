import { describe, expect, it } from 'vitest';
import { cavePortalView, useCavePortalStore } from './cavePortal';

describe('업데이트 23-C: 숲 포탈 확인창', () => {
  it('경고 문구와 들어가기·다음에 버튼', () => {
    const v = cavePortalView(3, 3);
    expect(v.title).toBe('🔮 수정 동굴');
    expect(v.warning).toBe('여기 몬스터는 숲보다 훨씬 강해요! (추천: 철 칼·철 갑옷 이상)');
    expect(v.enterLabel).toBe('들어가기');
    expect(v.cancelLabel).toBe('다음에');
    expect(v.advice).toBeNull();
  });

  it('철 장비보다 약하면 한 줄 더 (들어갈 수는 있다)', () => {
    expect(cavePortalView(0, 0).advice).toContain('철 장비');
    expect(cavePortalView(3, 2).advice).not.toBeNull();
    expect(cavePortalView(5, 5).advice).toBeNull();
  });

  it('열기·닫기', () => {
    useCavePortalStore.getState().setOpen(true);
    expect(useCavePortalStore.getState().open).toBe(true);
    useCavePortalStore.getState().setOpen(false);
    expect(useCavePortalStore.getState().open).toBe(false);
  });
});
