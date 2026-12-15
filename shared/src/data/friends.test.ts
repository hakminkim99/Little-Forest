import { describe, expect, it } from 'vitest';
import { BOARD_COLORS, BOARD_COLOR_INFO, boardTimeAgo, giftLabel, hasUnreadPosts, isBoardColor, isGiftableItem, type BoardPost } from './friends';
import { NOTICE_BOARD, PLAZA } from '../world/layout';

const post = (createdAt: number, userId = 'b'): BoardPost => ({ id: 'x', userId, name: '곰', text: '안녕', color: 'yellow', createdAt, hearts: [] });

describe('업데이트 18: 친구와 함께', () => {
  it('선물할 수 있는 것은 가방 속 모을거리뿐', () => {
    expect(isGiftableItem('peach')).toBe(true);
    expect(isGiftableItem('silver_coin')).toBe(true);
    expect(isGiftableItem('flower_pot')).toBe(false); // 장식물
    expect(isGiftableItem('acorn')).toBe(false); // 도토리(재화)
    expect(isGiftableItem(3)).toBe(false);
  });

  it('선물 이름 한 줄', () => {
    expect(giftLabel('peach', 1)).toBe('🍑 복숭아');
    expect(giftLabel('peach', 3)).toBe('🍑 복숭아 3개');
  });

  it('쪽지 색', () => {
    for (const c of BOARD_COLORS) expect(BOARD_COLOR_INFO[c].paper).toMatch(/^#[0-9a-f]{6}$/);
    expect(isBoardColor('mint')).toBe(true);
    expect(isBoardColor('black')).toBe(false);
  });

  it('몇 분 전', () => {
    const now = 1_000_000_000;
    expect(boardTimeAgo(now - 5_000, now)).toBe('방금 전');
    expect(boardTimeAgo(now - 5 * 60_000, now)).toBe('5분 전');
    expect(boardTimeAgo(now - 3 * 3600_000, now)).toBe('3시간 전');
    expect(boardTimeAgo(now - 2 * 86400_000, now)).toBe('2일 전');
    expect(boardTimeAgo(now + 9999, now)).toBe('방금 전');
  });

  it('새 쪽지: 마지막으로 본 뒤에 다른 사람이 붙인 것만', () => {
    expect(hasUnreadPosts([post(10)], 5, 'a')).toBe(true);
    expect(hasUnreadPosts([post(10)], 10, 'a')).toBe(false);
    expect(hasUnreadPosts([post(10, 'a')], 5, 'a')).toBe(false);
    expect(hasUnreadPosts([], 0, 'a')).toBe(false);
  });

  it('게시판은 광장 가장자리 안에 있다', () => {
    const r = Math.hypot(NOTICE_BOARD.x - PLAZA.x, NOTICE_BOARD.z - PLAZA.z);
    expect(r).toBeLessThan(PLAZA.radius);
    expect(r).toBeGreaterThan(PLAZA.radius - 1);
  });
});
