import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { QuestState } from '@little-forest/shared';

// 실제 서버 대신 "무엇을 보냈는지"만 기록한다 (서버 검증은 server/src/rooms/quest.test.ts 에서 실제 서버로 확인)
const questStart = vi.fn((_v: string) => true);
const questClaim = vi.fn((_v: string) => true);
const shopOpen = vi.fn(() => true);
vi.mock('../net/villageConnection', () => ({ getVillageConnection: () => ({ questStart, questClaim, shopOpen }) }));
vi.mock('../sound/soundscape', () => ({ playSfx: () => undefined }));
const memoryStorage = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), clear: () => m.clear(), key: () => null, length: 0 };
};
vi.stubGlobal('window', { location: { protocol: 'http:', hostname: 'localhost', origin: 'http://localhost' } });
vi.stubGlobal('sessionStorage', memoryStorage());
vi.stubGlobal('localStorage', memoryStorage());

const { confirmDialogue } = await import('../shop/shopActions');
const { acceptQuest, claimQuest, closeQuestPanel, questPrimary } = await import('./questActions');
const { useQuestStore } = await import('./questStore');
const { useActivityStore } = await import('../activity/activityStore');
const { useShopStore } = await import('../shop/shopStore');

const fresh: QuestState = { current: null, completed: [], next: 'gather_wildflowers' };
const ready: QuestState = {
  current: { questId: 'gather_wildflowers', status: 'ready_to_claim', progress: { wildflower: 5 }, startedAt: 1, completedAt: 2, claimedAt: null },
  completed: [],
  next: null,
};
const dialogue = (villagerId: string, index: number, n = 4) =>
  useActivityStore.setState({ dialogue: { villagerId, lines: Array.from({ length: n }, (_, i) => `줄${i}`), index, gift: null, visits: 1 } as never });

beforeEach(() => {
  questStart.mockClear();
  questClaim.mockClear();
  shopOpen.mockClear();
  useQuestStore.getState().reset();
  useShopStore.getState().reset();
  useActivityStore.setState({ dialogue: null });
});

describe('대화 → 부탁 창', () => {
  it('보리 대화의 마지막 줄에서 확인하면 부탁 창이 열린다 (서버 상태가 "다음은 1번" 일 때)', () => {
    useQuestStore.getState().receiveState(fresh);
    dialogue('bori', 3);
    confirmDialogue();
    expect(useActivityStore.getState().dialogue).toBeNull();
    expect(useQuestStore.getState().panel).toEqual({ villagerId: 'bori', mode: 'offer' });
  });

  it('나루는 1번 부탁을 주지 않는다 (대화만 닫힘). 상태를 아직 못 받았으면 아무 부탁도 없다', () => {
    useQuestStore.getState().receiveState(fresh);
    dialogue('naru', 3);
    confirmDialogue();
    expect(useQuestStore.getState().panel).toBeNull();
    useQuestStore.getState().reset();
    dialogue('bori', 3);
    confirmDialogue();
    expect(useQuestStore.getState().panel).toBeNull();
  });

  it('포근이에게 부탁할 일이 없으면 예전처럼 상점을 연다', () => {
    useQuestStore.getState().receiveState(fresh);
    dialogue('pogeun', 3);
    confirmDialogue();
    expect(useQuestStore.getState().panel).toBeNull();
    expect(shopOpen).toHaveBeenCalledTimes(1);
  });
});

describe('수락·보상 버튼', () => {
  it('수락은 주민 id 만 보내고, 서버 답이 올 때까지 다시 보내지 않는다. 답이 와야 진행 중으로 바뀐다', () => {
    useQuestStore.getState().receiveState(fresh);
    useQuestStore.getState().openFor('bori');
    expect(acceptQuest()).toBe(true);
    expect(questStart).toHaveBeenCalledWith('bori');
    expect(acceptQuest()).toBe(false);
    questPrimary();
    expect(questStart).toHaveBeenCalledTimes(1);
    expect(useQuestStore.getState().panel?.mode).toBe('offer');
    useQuestStore.getState().receiveResult({ ok: true, action: 'start', questId: 'gather_wildflowers', message: '받았어요' });
    expect(useQuestStore.getState().panel?.mode).toBe('progress');
    expect(useQuestStore.getState().pending).toBeNull();
  });

  it('보상: 서버가 거절하면 오류만, 성공하면 고마움 인사로. 요청하지 않은 결과는 무시', () => {
    useQuestStore.getState().receiveState(ready);
    useQuestStore.getState().openFor('bori');
    expect(useQuestStore.getState().panel?.mode).toBe('claim');
    useQuestStore.getState().receiveResult({ ok: true, action: 'claim', questId: 'gather_wildflowers', reward: 20, message: '완료' });
    expect(useQuestStore.getState().panel?.mode).toBe('claim'); // 보내지 않은 요청의 답
    claimQuest();
    expect(questClaim).toHaveBeenCalledWith('bori');
    useQuestStore.getState().receiveResult({ ok: false, action: 'claim', code: 'not_ready', message: '아직이에요' });
    expect(useQuestStore.getState().panel?.mode).toBe('claim');
    expect(useQuestStore.getState().notice).toEqual({ ok: false, text: '아직이에요' });
    claimQuest();
    useQuestStore.getState().receiveResult({ ok: true, action: 'claim', questId: 'gather_wildflowers', reward: 20, message: '완료' });
    expect(useQuestStore.getState().panel).toEqual({ villagerId: 'bori', mode: 'thanks', questId: 'gather_wildflowers' });
    closeQuestPanel();
    expect(useQuestStore.getState().panel).toBeNull();
  });

  it('진행도는 서버가 보낸 상태로만 바뀐다 (클라가 계산하지 않음)', () => {
    useQuestStore.getState().receiveState(fresh);
    expect(useQuestStore.getState().state).toEqual(fresh);
    useQuestStore.getState().receiveState(ready);
    expect(useQuestStore.getState().state?.current?.progress).toEqual({ wildflower: 5 });
  });
});
