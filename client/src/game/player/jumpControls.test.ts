import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { JUMP_CLIENT_EXTRA_GAP_MS, JUMP_DURATION_MS } from '@little-forest/shared';

// 실제 서버 연결 대신 "점프 요청을 보냈는지"만 기록한다 (서버 쿨다운·jumpSeq 는 server/src/rooms/jump.test.ts 에서 실제 서버로 확인)
const sendJump = vi.fn(() => true);
vi.mock('../../net/villageConnection', () => ({ getVillageConnection: () => ({ sendJump }) }));
vi.mock('../../sound/soundscape', () => ({ playSfx: () => undefined }));
// 상태 저장소(store)가 함께 불러오는 로그인·설정 코드가 브라우저 주소·저장소를 읽으므로, 테스트(Node)에서는 최소한의 흉내를 준다
const memoryStorage = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), clear: () => m.clear(), key: () => null, length: 0 };
};
vi.stubGlobal('window', { location: { protocol: 'http:', hostname: 'localhost', origin: 'http://localhost' } });
vi.stubGlobal('sessionStorage', memoryStorage());
vi.stubGlobal('localStorage', memoryStorage());

const { pressJumpButton, currentSpaceContext } = await import('./jumpControls');
const { localJump } = await import('./localJump');
const { useUiStore } = await import('../../store/uiStore');
const { useActivityStore } = await import('../../activity/activityStore');
const { useNetworkStore } = await import('../../net/networkStore');

let now = 10_000;

beforeEach(() => {
  now = 10_000;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  sendJump.mockClear();
  localJump.reset();
  useUiStore.setState({ menuOpen: false, adminOpen: false, bagOpen: false, interactTarget: null });
  useActivityStore.setState({ dialogue: null, fishing: 'idle' });
  useNetworkStore.setState({ status: 'connected', players: [] });
});
afterEach(() => vi.restoreAllMocks());

describe('모바일 점프 버튼 → 기존 점프 요청', () => {
  it('한 번 누르면 기존 점프(tryLocalJump)가 한 번 실행되고 서버에 한 번 요청한다', () => {
    expect(pressJumpButton()).toBe(true);
    expect(sendJump).toHaveBeenCalledTimes(1);
    expect(localJump.offset(now + JUMP_DURATION_MS / 2)).toBeGreaterThan(0.7);
  });

  it('공중에서는 다시 뛰지 않고, 착지한 뒤에는 다시 뛸 수 있다', () => {
    pressJumpButton();
    now += JUMP_DURATION_MS / 2;
    expect(pressJumpButton()).toBe(false);
    now += JUMP_DURATION_MS / 2 + JUMP_CLIENT_EXTRA_GAP_MS;
    expect(pressJumpButton()).toBe(true);
    expect(sendJump).toHaveBeenCalledTimes(2);
  });

  it('대화·낚시·메뉴·가방 중에는 점프하지 않는다 (PC Space 와 같은 규칙)', () => {
    useActivityStore.setState({ dialogue: { villagerId: 'x', lines: ['안녕'], index: 0 } as never });
    expect(pressJumpButton()).toBe(false);
    useActivityStore.setState({ dialogue: null, fishing: 'waiting' as never });
    expect(pressJumpButton()).toBe(false);
    useActivityStore.setState({ fishing: 'idle' });
    useUiStore.setState({ interactTarget: { id: 'fish:pond' } as never });
    expect(pressJumpButton()).toBe(false);
    useUiStore.setState({ interactTarget: null, menuOpen: true });
    expect(pressJumpButton()).toBe(false);
    useUiStore.setState({ menuOpen: false, bagOpen: true });
    expect(pressJumpButton()).toBe(false);
    expect(sendJump).not.toHaveBeenCalled();
    useUiStore.setState({ bagOpen: false });
    expect(pressJumpButton()).toBe(true);
  });

  it('서버가 거절하면 남은 점프를 거두고 바로 다시 시도할 수 있다 (3단계 처리 그대로)', () => {
    pressJumpButton();
    now += 100;
    localJump.cancel(now);
    now += 200;
    expect(localJump.offset(now)).toBe(0);
    expect(pressJumpButton()).toBe(true);
  });

  it('PC Space 와 같은 상태 판단을 쓴다', () => {
    expect(currentSpaceContext()).toEqual({ typing: false, dialogueOpen: false, fishingTarget: false, fishingActive: false, uiBlocking: false });
  });
});
