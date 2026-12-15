/**
 * 업데이트 8-2 오늘의 부탁 — 화면 계산(순수 함수)과 창 흐름(받기·보고 버튼이 보내는 것, 서버 답 처리).
 * 실제 서버 대신 "무엇을 보냈는지"만 기록한다 (서버 검증은 server/src/rooms/systems/dailyQuestSystem.test.ts·DB 테스트).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dailyKey, dailyResetAt, getDailyTemplate, pickDailyBoard, type DailyBoardEntry, type DailyState } from '@little-forest/shared';

const dailyStart = vi.fn((_v: string) => true);
const dailyClaim = vi.fn((_v: string) => true);
const questStart = vi.fn((_v: string) => true);
vi.mock('../net/villageConnection', () => ({ getVillageConnection: () => ({ dailyStart, dailyClaim, questStart, questClaim: questStart }) }));
vi.mock('../sound/soundscape', () => ({ playSfx: () => undefined }));
let inventory: { itemId: string; quantity: number }[] = [];
vi.mock('../progress/progressStore', () => ({
  useProgressStore: { getState: () => ({ progress: { inventory }, settings: { mutedUserIds: [] } }) },
}));
vi.hoisted(() => {
  const g = globalThis as { window?: unknown };
  g.window ??= { location: { protocol: 'http:', hostname: 'localhost', origin: 'http://localhost' } };
});

const { buildDailyJournal, dailyInteraction, dailyMark, dailyObjectiveRows, dailyTrackerText, formatResetCountdown } = await import('./dailyJournal');
const { acceptQuest, claimQuest, openDailyPanel, questPrimary, dailyPanelKind } = await import('./questActions');
const { useQuestStore } = await import('./questStore');

const NOW = Date.parse('2026-12-15T03:00:00Z');
const entry = (villagerId: string, templateId: string, status: DailyBoardEntry['status'], progress: Record<string, number> = {}): DailyBoardEntry =>
  ({ villagerId, templateId, status, progress }) as DailyBoardEntry;
const state = (board: DailyBoardEntry[]): DailyState => ({ day: dailyKey(NOW), resetAt: dailyResetAt(NOW), board });

const BOARD = state([
  entry('gomdol', 'd_branch', 'active', { branch: 4 }),
  entry('mango', 'd_apple_deliver', 'active'),
  entry('yeoul', 'd_fish_any', 'not_started'),
  entry('coco', 'd_wish', 'completed', { wish: 1 }),
]);

beforeEach(() => {
  inventory = [];
  useQuestStore.getState().reset();
  dailyStart.mockClear();
  dailyClaim.mockClear();
  questStart.mockClear();
});

describe('오늘의 부탁 화면 계산', () => {
  it('상태별 할 일: 받기 전 → offer, 진행 중 → progress, 다 하면 → claim, 보상 받음 → done, 없으면 null', () => {
    expect(dailyInteraction(BOARD, 'yeoul', inventory)?.kind).toBe('offer');
    expect(dailyInteraction(BOARD, 'gomdol', inventory)?.kind).toBe('progress');
    expect(dailyInteraction(BOARD, 'coco', inventory)?.kind).toBe('done');
    expect(dailyInteraction(BOARD, 'momo', inventory)).toBeNull();
    expect(dailyInteraction(null, 'yeoul', inventory)).toBeNull();
    expect(dailyInteraction(state([entry('gomdol', 'd_branch', 'ready_to_claim', { branch: 10 })]), 'gomdol', inventory)?.kind).toBe('claim');
  });

  it('건네주기는 가방 수량으로: 모자라면 진행 중, 다 있으면 보고 가능', () => {
    expect(dailyInteraction(BOARD, 'mango', [{ itemId: 'apple', quantity: 2 }])?.kind).toBe('progress');
    expect(dailyInteraction(BOARD, 'mango', [{ itemId: 'apple', quantity: 5 }])?.kind).toBe('claim');
    const rows = dailyObjectiveRows(getDailyTemplate('d_apple_deliver')!, BOARD.board[1], [{ itemId: 'apple', quantity: 5 }]);
    expect(rows).toEqual([expect.objectContaining({ id: 'apple', count: 3, target: 3, done: true, deliver: true })]);
  });

  it('머리 위 표시: 받을 수 있거나 진행 중 📋, 보고 가능 ❗, 끝났거나 없으면 없음', () => {
    expect(dailyMark(BOARD, 'yeoul', [])).toBe('📋');
    expect(dailyMark(BOARD, 'gomdol', [])).toBe('📋');
    expect(dailyMark(BOARD, 'mango', [{ itemId: 'apple', quantity: 3 }])).toBe('❗');
    expect(dailyMark(BOARD, 'coco', [])).toBeNull();
    expect(dailyMark(BOARD, 'momo', [])).toBeNull();
  });

  it('카운트다운 글자', () => {
    expect(formatResetCountdown((3 * 60 + 12) * 60_000 + 30_000)).toBe('3시간 12분');
    expect(formatResetCountdown(2 * 3_600_000)).toBe('2시간');
    expect(formatResetCountdown(5 * 60_000)).toBe('5분');
    expect(formatResetCountdown(10_000)).toBe('1분');
    expect(formatResetCountdown(-5)).toBe('1분');
  });

  it('트래커 한 줄: 보상까지 받은 수 / 오늘 부탁 수', () => {
    expect(dailyTrackerText(BOARD)).toBe('📋 오늘의 부탁 1/4');
    expect(dailyTrackerText(null)).toBeNull();
  });

  it('퀘스트 창 탭: 4명 각각 상태 글자·위치·목표', () => {
    const rows = buildDailyJournal(BOARD, []);
    expect(rows.map((r) => [r.villagerId, r.statusLabel])).toEqual([
      ['gomdol', '진행 중'],
      ['mango', '진행 중'],
      ['yeoul', '받기 전'],
      ['coco', '완료'],
    ]);
    expect(rows[0].objectives[0]).toMatchObject({ count: 4, target: 10 });
    expect(rows[0].place).toBeTruthy();
    expect(rows[0].villagerName).toBe('곰돌');
    expect(buildDailyJournal(null, [])).toEqual([]);
  });

  it('서버 게시판(pickDailyBoard) 그대로 받아도 모든 줄이 그려진다', () => {
    const board = pickDailyBoard('v', dailyKey(NOW)).map((s) => ({ ...s, status: 'not_started' as const, progress: {} }));
    expect(buildDailyJournal(state(board), [])).toHaveLength(4);
  });
});

describe('오늘의 부탁 창 흐름', () => {
  it('받을 수 있는 주민만 창이 열리고, E 는 받기 → 주민 id 만 보낸다', () => {
    useQuestStore.getState().receiveDaily(BOARD);
    expect(openDailyPanel('coco')).toBe(false);
    expect(openDailyPanel('momo')).toBe(false);
    expect(openDailyPanel('yeoul')).toBe(true);
    expect(useQuestStore.getState().panel).toMatchObject({ villagerId: 'yeoul', daily: true });
    questPrimary();
    expect(dailyStart).toHaveBeenCalledWith('yeoul');
    expect(questStart).not.toHaveBeenCalled();
    // 답이 오기 전에는 다시 보내지 않는다
    acceptQuest();
    expect(dailyStart).toHaveBeenCalledTimes(1);
  });

  it('받기 성공 답 → 진행 중, 다른 주민의 답이나 연속 퀘스트 답은 무시', () => {
    useQuestStore.getState().receiveDaily(BOARD);
    openDailyPanel('yeoul');
    acceptQuest();
    useQuestStore.getState().receiveResult({ ok: true, action: 'start', questId: 'gather_wildflowers', message: 'x' });
    useQuestStore.getState().receiveDailyResult({ ok: true, action: 'start', villagerId: 'gomdol', templateId: 'd_branch', message: 'x' });
    expect(useQuestStore.getState().pending).toBe('start');
    useQuestStore.getState().receiveDailyResult({ ok: true, action: 'start', villagerId: 'yeoul', templateId: 'd_fish_any', message: '📋 받았어요' });
    expect(useQuestStore.getState().pending).toBeNull();
    expect(useQuestStore.getState().notice).toEqual({ ok: true, text: '📋 받았어요' });
  });

  it('건네줄 물건을 모으면 열린 창이 바로 보고하기가 되고, 보고 성공 → 고마워', () => {
    useQuestStore.getState().receiveDaily(BOARD);
    openDailyPanel('mango');
    expect(dailyPanelKind()).toBe('progress');
    questPrimary(); // 진행 중이면 닫기
    expect(useQuestStore.getState().panel).toBeNull();
    openDailyPanel('mango');
    inventory = [{ itemId: 'apple', quantity: 3 }];
    expect(dailyPanelKind()).toBe('claim');
    questPrimary();
    expect(dailyClaim).toHaveBeenCalledWith('mango');
    useQuestStore.getState().receiveDailyResult({ ok: true, action: 'claim', villagerId: 'mango', templateId: 'd_apple_deliver', reward: { currency: 25, coins: 3 }, message: '🎉' });
    expect(useQuestStore.getState().panel).toEqual({ villagerId: 'mango', mode: 'thanks', daily: true, templateId: 'd_apple_deliver' });
    expect(dailyPanelKind()).toBe('thanks');
  });

  it('실패 답은 글자로 보여 주고 다시 누를 수 있다', () => {
    useQuestStore.getState().receiveDaily(BOARD);
    inventory = [{ itemId: 'apple', quantity: 3 }];
    openDailyPanel('mango');
    claimQuest();
    useQuestStore.getState().receiveDailyResult({ ok: false, action: 'claim', villagerId: 'mango', code: 'not_enough_items', message: '🍎 사과가 가방에 모자라요.' });
    expect(useQuestStore.getState().notice).toEqual({ ok: false, text: '🍎 사과가 가방에 모자라요.' });
    claimQuest();
    expect(dailyClaim).toHaveBeenCalledTimes(2);
  });
});
