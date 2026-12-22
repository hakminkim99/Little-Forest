import { describe, expect, it, vi } from 'vitest';
import type { DailyState, QuestState } from '@little-forest/shared';
import type { QueuedToast } from './compactModel';

vi.stubGlobal('window', { location: { protocol: 'http:', hostname: 'localhost', origin: 'http://localhost' } });
const storage = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };
vi.stubGlobal('sessionStorage', storage);
vi.stubGlobal('localStorage', storage);
const { PET_FOLD_MS, TOAST_QUEUE_MAX, TOAST_SHOW_BUSY_MS, TOAST_SHOW_MS, compactQuestLine, enqueueToasts, petFoldDelay, showsInteractButton, toastShowMs } = await import('./compactModel');

const quest = (progress: Record<string, number>, status: 'active' | 'ready_to_claim' = 'active'): QuestState => ({
  current: { questId: 'gather_forest_materials', status, progress, startedAt: 1, completedAt: null, claimedAt: null },
  completed: ['gather_wildflowers'],
  next: null,
});
const daily = { day: '2026-12-22', resetAt: 0, board: [{ status: 'completed' }, { status: 'available' }] } as unknown as DailyState;

describe('휴대폰 부탁 한 줄 (업데이트 26-0)', () => {
  it('아직 안 끝난 첫 목표를 보여 준다', () => {
    expect(compactQuestLine(quest({ mushroom: 1 }), daily)).toEqual({ text: '🍄 버섯 1/3', ready: false, tab: 'inProgress' });
    expect(compactQuestLine(quest({ mushroom: 3, branch: 2 }), daily)?.text).toBe('🪵 나뭇가지 2/3');
  });
  it('다 했으면 보고하라고 강조한다', () => {
    const line = compactQuestLine(quest({ mushroom: 3, branch: 3 }, 'ready_to_claim'), daily);
    expect(line?.ready).toBe(true);
    expect(line?.text).toMatch(/^✅ .+에게 보고하기$/);
  });
  it('진행 중인 부탁이 없으면 말을 걸 주민 → 오늘의 부탁 → 없음', () => {
    const next = compactQuestLine({ current: null, completed: [], next: 'gather_wildflowers' }, daily);
    expect(next).toMatchObject({ ready: false, tab: 'available' });
    expect(next?.text).toContain('에게 말 걸기');
    expect(compactQuestLine({ current: null, completed: [], next: null }, daily)).toEqual({ text: '📋 오늘의 부탁 1/2', ready: false, tab: 'daily' });
    expect(compactQuestLine(null, null)).toBeNull();
  });
});

describe('휴대폰 상호작용 단추 (업데이트 26-0)', () => {
  it('할 일이 없거나 내 반려동물뿐이면 숨긴다', () => {
    expect(showsInteractButton(null, 'me')).toBe(false);
    expect(showsInteractButton(undefined, 'me')).toBe(false);
    expect(showsInteractButton('pet:me', 'me')).toBe(false);
  });
  it('친구의 반려동물·찾은 보물·주민은 보인다', () => {
    expect(showsInteractButton('pet:friend', 'me')).toBe(true);
    expect(showsInteractButton('treasure:s1', 'me')).toBe(true);
    expect(showsInteractButton('villager:naru', 'me')).toBe(true);
    // 내가 누군지 아직 모르면 숨기지 않는다
    expect(showsInteractButton('pet:me', null)).toBe(true);
  });
});

describe('반려동물 칸 자동 접기', () => {
  it('5초 뒤 접고, 간식·이름 창이 열려 있거나 이미 접혔으면 접지 않는다', () => {
    expect(petFoldDelay(true, false)).toBe(PET_FOLD_MS);
    expect(PET_FOLD_MS).toBe(5000);
    expect(petFoldDelay(true, true)).toBeNull();
    expect(petFoldDelay(false, false)).toBeNull();
  });
});

describe('휴대폰 알림 차례', () => {
  const t = (id: number, tone = 'info', text = `알림 ${id}`): QueuedToast => ({ id, text, tone });
  it('새 알림만 온 순서대로 넣는다', () => {
    expect(enqueueToasts([], [t(1), t(2), t(3)], 1, null).map((x) => x.id)).toEqual([2, 3]);
    expect(enqueueToasts([t(2)], [t(2), t(3)], 2, null).map((x) => x.id)).toEqual([2, 3]);
  });
  it('보이는 것·기다리는 것과 같은 글은 한 번만', () => {
    expect(enqueueToasts([t(2, 'info', 'ㄱ')], [t(3, 'info', 'ㄱ'), t(4, 'info', 'ㄴ')], 2, t(1, 'info', 'ㄴ')).map((x) => x.id)).toEqual([2]);
  });
  it('넘치면 오래된 보통 알림부터 버리고 경고는 버리지 않는다', () => {
    const q = enqueueToasts([], [t(1, 'warn'), t(2), t(3), t(4), t(5), t(6)], 0, null);
    expect(q).toHaveLength(TOAST_QUEUE_MAX);
    expect(q.map((x) => x.id)).toEqual([1, 4, 5, 6]);
    const warns = [1, 2, 3, 4, 5, 6].map((id) => t(id, 'warn'));
    expect(enqueueToasts([], warns, 0, null)).toHaveLength(6);
  });
  it('기다리는 알림이 있으면 빨리 넘긴다', () => {
    expect(toastShowMs(0)).toBe(TOAST_SHOW_MS);
    expect(toastShowMs(2)).toBe(TOAST_SHOW_BUSY_MS);
  });
});
