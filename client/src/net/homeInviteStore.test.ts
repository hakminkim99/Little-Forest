/**
 * 초대·방문 관리 화면 상태 (개인 집 4-8단계).
 * 서버 응답 전에는 성공으로 표시하지 않고, 보낼 때는 서버가 준 id(targetSessionId·inviteId·visitorId)만 쓰는지 확인한다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EVENT, HOME_INVITE_POLICY, homeSpaceId, type MyHome } from '@little-forest/shared';

vi.mock('../progress/progressStore', () => ({
  useProgressStore: { getState: () => ({ settings: { mutedUserIds: [] }, reset: () => undefined, flushPending: async () => undefined, receive: () => undefined }) },
}));
// 연결 모듈이 불러오는 화면 모듈들은 브라우저의 window 를 잠깐 쓴다 → 테스트에서는 비어 있는 것으로
vi.hoisted(() => {
  const g = globalThis as Record<string, unknown>;
  if (!g.window) g.window = { addEventListener: () => undefined, removeEventListener: () => undefined, location: { hash: '', protocol: 'http:', hostname: 'localhost' } };
});
// 접속 주소·로그인은 브라우저에서만 정해진다 → 테스트에서는 가짜 (연결 모듈의 메시지 처리기만 확인한다)
vi.mock('./config', () => ({ GAME_SERVER_URL: 'http://test.local' }));
vi.mock('../auth/supabaseClient', () => ({ getAccessToken: async () => null }));
import {
  ENDED_VISIBLE_MS,
  KICK_TIMEOUT_MS,
  OFFLINE_MESSAGE,
  activeSentCount,
  canAnswer,
  homeInviteEnv,
  inviteFailText,
  isInvitePending,
  secondsLeft,
  stackPosition,
  useHomeInviteStore,
  type HomeInviteSender,
} from './homeInviteStore';
import { attachHomeInviteSync, canManageGuests, escapeGuestPanel, guestBannerOwner, invitablePlayers } from './homeInviteSync';
import { useNetworkStore, type NetPlayer } from './networkStore';
import { useHomeStore } from './homeStore';
import { useGuestHomeStore } from './guestHomeStore';
import { useUiStore } from '../store/uiStore';
import { VillageConnection } from './villageConnection';

const s = () => useHomeInviteStore.getState();
let clock = 1_000_000;
let calls: { type: string; arg: string }[] = [];
let accepts: ((ok: boolean) => void)[] = [];
let toasts: string[] = [];
let online = true;

const sender: HomeInviteSender = {
  invite: (id) => (calls.push({ type: 'invite', arg: id }), online),
  accept: (id) => {
    calls.push({ type: 'accept', arg: id });
    return new Promise((r) => accepts.push(r));
  },
  decline: (id) => (calls.push({ type: 'decline', arg: id }), online),
  cancel: (id) => (calls.push({ type: 'cancel', arg: id }), online),
  kick: (id) => (calls.push({ type: 'kick', arg: id }), online),
};

const MY_HOME: MyHome = {
  homeId: '33333333-3333-4333-8333-333333333333',
  template: 'cozy-basic',
  templateVersion: 1,
  name: null,
  revision: 2,
  furniture: [{ id: '44444444-4444-4444-8444-444444444444', kind: 'bed', x: -4.2, z: -3, rotY: 0, variant: null }],
};
const MY_SPACE = homeSpaceId(MY_HOME.homeId);
const OTHER_SPACE = homeSpaceId('55555555-5555-4555-8555-555555555555');

const player = (over: Partial<NetPlayer>): NetPlayer => ({
  sessionId: 's',
  userId: 'u',
  name: '이름',
  species: 'rabbit',
  colorId: 'snow',
  connected: true,
  emote: '',
  action: '',
  space: '',
  furnitureAction: '',
  furnitureId: '',
  furnitureSpot: 0,
  pet: '',
  isSelf: false,
  ...over,
});

beforeEach(() => {
  clock = 1_000_000;
  calls = [];
  accepts = [];
  toasts = [];
  online = true;
  homeInviteEnv.sender = sender;
  homeInviteEnv.now = () => clock;
  homeInviteEnv.toast = (t) => toasts.push(t);
  s().reset();
  useHomeStore.getState().reset();
  useGuestHomeStore.getState().reset();
  useUiStore.getState().setGuestPanelOpen(false);
  useNetworkStore.setState({ status: 'connected', selfSpace: '', players: [] });
});
afterEach(() => {
  homeInviteEnv.sender = null;
});

describe('초대 버튼·관리 창을 보여 줄 곳', () => {
  const base = { selfSpace: MY_SPACE, homeId: MY_HOME.homeId, homeReady: true, connected: true, editing: false };
  it('내 집 안에서만 보인다', () => {
    expect(canManageGuests(base)).toBe(true);
  });
  it('마을·공용 집·남의 집에서는 숨긴다', () => {
    expect(canManageGuests({ ...base, selfSpace: '' })).toBe(false);
    expect(canManageGuests({ ...base, selfSpace: 'house-sky' })).toBe(false);
    expect(canManageGuests({ ...base, selfSpace: OTHER_SPACE })).toBe(false);
  });
  it('내 집 정보를 아직 못 받았거나, 연결이 끊겼거나, 가구 편집 중이면 숨긴다', () => {
    expect(canManageGuests({ ...base, homeId: null })).toBe(false);
    expect(canManageGuests({ ...base, homeReady: false })).toBe(false);
    expect(canManageGuests({ ...base, connected: false })).toBe(false);
    expect(canManageGuests({ ...base, editing: true })).toBe(false);
  });
});

describe('초대할 수 있는 사람 목록', () => {
  it('나·집 안(공용 집·남의 집)·연결 끊긴 사람은 빼고 마을에 있는 사람만', () => {
    const list = invitablePlayers([
      player({ sessionId: 'me', isSelf: true }),
      player({ sessionId: 'a', name: '마을' }),
      player({ sessionId: 'b', space: 'house-sky' }),
      player({ sessionId: 'c', space: OTHER_SPACE }),
      player({ sessionId: 'd', connected: false }),
    ]);
    expect(list.map((p) => p.sessionId)).toEqual(['a']);
  });
  it('방 상태로 보이지 않는 사람은 목록에도 없다 (추측해서 넣지 않는다)', () => {
    expect(invitablePlayers([])).toEqual([]);
  });
});

describe('초대 보내기', () => {
  it('targetSessionId 로 보내고, 서버 답 전에는 "보내는 중" — 다른 초대 버튼도 잠긴다', () => {
    expect(s().invite('sess-b', '비')).toBe(true);
    expect(calls).toEqual([{ type: 'invite', arg: 'sess-b' }]);
    expect(s().sending).toMatchObject({ targetSessionId: 'sess-b' });
    expect(s().sent).toEqual([]);
    expect(isInvitePending(s(), 'sess-b')).toBe(true);
    expect(s().invite('sess-c', '씨')).toBe(false);
    expect(calls).toHaveLength(1);
  });

  it('서버가 받아들이면 "수락 대기 중", 같은 사람에게는 다시 못 보낸다', () => {
    s().invite('sess-b', '비');
    s().receiveResult({ ok: true, action: 'invite', inviteId: 'inv1', status: 'pending', expiresAt: 5, targetName: '비' });
    expect(s().sending).toBeNull();
    expect(s().sent).toEqual([{ inviteId: 'inv1', targetName: '비', targetSessionId: 'sess-b', expiresAt: 5, status: 'pending', endedAt: null }]);
    expect(toasts.at(-1)).toContain('초대를 보냈어요');
    expect(s().invite('sess-b', '비')).toBe(false);
    expect(activeSentCount(s().sent)).toBe(1);
  });

  it('서버가 거절하면 그 이유를 보여 주고 보낸 목록에 넣지 않는다 (invite_limit 등)', () => {
    s().invite('sess-b', '비');
    s().receiveResult({ ok: false, action: 'invite', code: 'invite_limit', reason: '서버 문구' });
    expect(s().sent).toEqual([]);
    expect(s().notice).toBe(inviteFailText('invite_limit'));
    expect(s().notice).toContain('가득 찼어요');
    expect(s().invite('sess-b', '비')).toBe(true);
  });

  it('연결이 없어 못 보내면 보내는 중으로 남기지 않는다', () => {
    online = false;
    expect(s().invite('sess-b', '비')).toBe(false);
    expect(s().sending).toBeNull();
    expect(s().notice).toBe(OFFLINE_MESSAGE);
  });

  it('답이 오지 않으면 잠시 뒤 잠금을 풀고 안내한다', () => {
    s().invite('sess-b', '비');
    clock += 6000;
    s().tick();
    expect(s().sending).toBeNull();
    expect(s().notice).toContain('답이 없어요');
  });

  it('보낸 초대 취소: 대기 중일 때만, 서버 답이 오면 "초대 취소"로 바뀌고 잠시 뒤 사라진다', () => {
    s().invite('sess-b', '비');
    s().receiveResult({ ok: true, action: 'invite', inviteId: 'inv1', status: 'pending', expiresAt: 5, targetName: '비' });
    expect(s().cancel('inv1')).toBe(true);
    expect(calls.at(-1)).toEqual({ type: 'cancel', arg: 'inv1' });
    expect(s().sent[0].status).toBe('cancelling');
    expect(s().cancel('inv1')).toBe(false);
    s().receiveResult({ ok: true, action: 'cancel', inviteId: 'inv1', status: 'cancelled', expiresAt: 5 });
    expect(s().sent[0].status).toBe('cancelled');
    expect(isInvitePending(s(), 'sess-b')).toBe(false);
    clock += ENDED_VISIBLE_MS + 1;
    s().tick();
    expect(s().sent).toEqual([]);
  });

  it('상대 수락·거절·만료는 HOME_INVITE_UPDATE 로만 바뀐다 (수락 = 방문 입장 완료)', () => {
    for (const [id, sid] of [
      ['i1', 's1'],
      ['i2', 's2'],
      ['i3', 's3'],
    ]) {
      s().invite(sid, sid);
      s().receiveResult({ ok: true, action: 'invite', inviteId: id, status: 'pending', expiresAt: 5, targetName: sid });
    }
    expect(s().sent.every((x) => x.status === 'pending')).toBe(true);
    s().receiveUpdate({ inviteId: 'i1', status: 'accepted', message: '' });
    s().receiveUpdate({ inviteId: 'i2', status: 'declined', message: '' });
    s().receiveUpdate({ inviteId: 'i3', status: 'expired', message: '' });
    expect(s().sent.map((x) => x.status)).toEqual(['entered', 'declined', 'expired']);
    expect(toasts.join('|')).toContain('놀러 왔어요');
    expect(activeSentCount(s().sent)).toBe(0);
  });
});

describe('받은 초대 팝업', () => {
  const inv = { inviteId: 'inv-9', fromName: '주인공', expiresAt: 123 };

  it('HOME_INVITE 가 오면 보낸 사람 이름으로 팝업, 같은 id 는 두 번 뜨지 않는다', () => {
    expect(s().receiveInvite(inv)).toBe(true);
    expect(s().received).toMatchObject({ inviteId: 'inv-9', fromName: '주인공', status: 'pending' });
    expect(s().receiveInvite(inv)).toBe(false);
    // 화면이 들고 있는 것: 집 id·주인 userId 없음
    expect(Object.keys(s().received!).sort()).toEqual(['error', 'expiresAt', 'fromName', 'inviteId', 'localDeadline', 'status']);
  });

  it('수락: inviteId 만 보내고 결과가 올 때까지 버튼이 꺼진다 → 서버 성공 → VISIT_HOME 에 팝업이 닫힌다', async () => {
    s().receiveInvite(inv);
    const done = s().accept();
    expect(calls).toEqual([{ type: 'accept', arg: 'inv-9' }]);
    expect(s().received!.status).toBe('accepting');
    expect(canAnswer(s().received)).toBe(false);
    expect(toasts.at(-1)).toContain('수락하고 집에 들어갑니다');
    s().receiveResult({ ok: true, action: 'accept', inviteId: 'inv-9', status: 'accepted', expiresAt: 123 });
    expect(s().received!.status).toBe('entering');
    s().onVisitStarted();
    expect(s().received).toBeNull();
    accepts[0](true);
    expect(await done).toBe(true);
    // 끝난 초대가 다시 와도 팝업이 다시 뜨지 않는다
    expect(s().receiveInvite(inv)).toBe(false);
  });

  it('수락 실패: 다시 할 수 있는 실패면 이유와 함께 다시 고를 수 있고, 끝난 초대면 버튼이 꺼진다', async () => {
    s().receiveInvite(inv);
    const p = s().accept();
    s().receiveResult({ ok: false, action: 'accept', code: 'target_busy', reason: 'x', inviteId: 'inv-9' });
    accepts[0](false);
    await p;
    expect(s().received).toMatchObject({ status: 'pending', error: inviteFailText('target_busy') });
    const p2 = s().accept();
    s().receiveResult({ ok: false, action: 'accept', code: 'invite_expired', reason: 'x', inviteId: 'inv-9' });
    accepts[1](false);
    await p2;
    expect(s().received).toMatchObject({ status: 'expired' });
    expect(canAnswer(s().received)).toBe(false);
  });

  it('결과를 모른 채 끝나면(응답 없음·연결 없음) 성공으로 보지 않는다', async () => {
    s().receiveInvite(inv);
    const p = s().accept();
    accepts[0](false);
    expect(await p).toBe(false);
    expect(s().received).toMatchObject({ status: 'pending' });
    expect(s().received!.error).toContain('들어가지 못했어요');
  });

  it('거절: 보내고, 서버 답이 오면 팝업을 닫는다', () => {
    s().receiveInvite(inv);
    expect(s().decline()).toBe(true);
    expect(calls).toEqual([{ type: 'decline', arg: 'inv-9' }]);
    expect(s().received!.status).toBe('declining');
    s().receiveResult({ ok: true, action: 'decline', inviteId: 'inv-9', status: 'declined', expiresAt: 123 });
    expect(s().received).toBeNull();
    expect(toasts.at(-1)).toContain('거절했어요');
    expect(s().receiveInvite(inv)).toBe(false);
  });

  it('주인이 취소하면 "초대가 취소됐어요", 버튼은 꺼지고 닫을 수 있다', () => {
    s().receiveInvite(inv);
    s().receiveUpdate({ inviteId: 'inv-9', status: 'cancelled', message: '' });
    expect(s().received).toMatchObject({ status: 'cancelled' });
    expect(canAnswer(s().received)).toBe(false);
    s().dismissReceived();
    expect(s().received).toBeNull();
  });

  it('이 기기 시계로 시간이 지나면 수락 버튼을 끈다 (서버 만료 알림이 오면 그것도 만료)', () => {
    s().receiveInvite(inv);
    expect(canAnswer(s().received)).toBe(true);
    clock += HOME_INVITE_POLICY.ttlMs;
    expect(canAnswer(s().received)).toBe(false);
    s().tick();
    expect(s().received!.status).toBe('expired');
    s().receiveUpdate({ inviteId: 'inv-9', status: 'expired', message: '' });
    expect(s().received!.status).toBe('expired');
  });

  it('답하지 않은 초대는 닫기로 없애지 않는다 (거절은 거절 버튼으로)', () => {
    s().receiveInvite(inv);
    s().dismissReceived();
    expect(s().received).not.toBeNull();
  });

  it('놀러 가는 중에는 다른 초대가 덮지 않는다', () => {
    s().receiveInvite(inv);
    void s().accept();
    expect(s().receiveInvite({ inviteId: 'inv-10', fromName: '다른', expiresAt: 1 })).toBe(false);
    expect(s().received!.inviteId).toBe('inv-9');
  });
});

describe('놀러 온 손님 관리 (내보내기)', () => {
  const v = { visitorId: 'vis-1', name: '손님' };

  it('확인을 취소하면 아무것도 보내지 않는다', () => {
    s().askKick(v);
    expect(s().confirmKick).toEqual(v);
    s().cancelKick();
    expect(s().confirmKick).toBeNull();
    expect(calls).toEqual([]);
  });

  it('확인하면 visitorId 로 KICK 을 보낸다. 결과 전에는 목록을 지우지 않는다', () => {
    useHomeStore.getState().receiveVisitors({ visitors: [v] });
    s().askKick(v);
    expect(s().confirmKickNow()).toBe(true);
    expect(calls).toEqual([{ type: 'kick', arg: 'vis-1' }]);
    expect(s().kicking).toMatchObject({ visitorId: 'vis-1' });
    expect(useHomeStore.getState().visitors).toEqual([v]);
    s().receiveVisitResult({ ok: true, action: 'kick', visitorId: 'vis-1' });
    expect(s().kicking).toBeNull();
    expect(toasts.at(-1)).toContain('내보냈어요');
  });

  it('서버가 실패하면 이유만 보여 주고 목록은 그대로 (visitor_not_found 등)', () => {
    useHomeStore.getState().receiveVisitors({ visitors: [v] });
    s().askKick(v);
    s().confirmKickNow();
    s().receiveVisitResult({ ok: false, action: 'kick', code: 'visitor_not_found', reason: 'x' });
    expect(s().notice).toBe(inviteFailText('visitor_not_found'));
    expect(useHomeStore.getState().visitors).toEqual([v]);
  });

  it('답이 없으면 잠시 뒤 "내보내는 중"을 푼다', () => {
    s().askKick(v);
    s().confirmKickNow();
    clock += KICK_TIMEOUT_MS + 1;
    s().tick();
    expect(s().kicking).toBeNull();
  });

  it('손님 목록이 줄면 "나갔어요" 안내 (내가 내보낸 손님은 결과 안내만)', () => {
    s().onVisitorsChanged([v, { visitorId: 'vis-2', name: '둘째' }], [v]);
    expect(toasts).toEqual(['둘째 님이 집을 나갔어요.']);
    s().askKick(v);
    s().confirmKickNow();
    s().onVisitorsChanged([v], []);
    expect(toasts).toEqual(['둘째 님이 집을 나갔어요.']);
  });

  it('HOME_VISITORS 는 visitorId·이름만 저장한다 (userId 없음)', () => {
    useHomeStore.getState().receiveVisitors({ visitors: [{ visitorId: 'x', name: 'y', userId: 'secret' } as never] });
    expect(useHomeStore.getState().visitors).toEqual([{ visitorId: 'x', name: 'y' }]);
  });
});

describe('손님 화면', () => {
  it('서버가 보낸 방문 공간에 실제로 있을 때만 "○○ 님의 집" 안내', () => {
    expect(guestBannerOwner({ guestSpace: OTHER_SPACE, ownerName: '주인', selfSpace: OTHER_SPACE })).toBe('주인');
    expect(guestBannerOwner({ guestSpace: OTHER_SPACE, ownerName: '주인', selfSpace: '' })).toBeNull();
    expect(guestBannerOwner({ guestSpace: '', ownerName: '', selfSpace: MY_SPACE })).toBeNull();
  });

  it('남의 집에서는 초대·관리 화면이 숨겨지고, 내 집 정보·보관함은 그대로', () => {
    useHomeStore.getState().receive({ ok: true, created: false, home: MY_HOME, storage: [{ kind: 'chair', quantity: 1 }] });
    useGuestHomeStore.getState().receiveVisit({ space: OTHER_SPACE, ownerName: '주인', template: 'cozy-basic', furniture: [] });
    useNetworkStore.setState({ selfSpace: OTHER_SPACE });
    const h = useHomeStore.getState();
    expect(canManageGuests({ selfSpace: OTHER_SPACE, homeId: h.home!.homeId, homeReady: h.status === 'ready', connected: true, editing: false })).toBe(false);
    expect(h.home).toEqual(MY_HOME);
    // 방문 끝
    useGuestHomeStore.getState().end(OTHER_SPACE);
    expect(guestBannerOwner({ guestSpace: useGuestHomeStore.getState().space, ownerName: '', selfSpace: '' })).toBeNull();
  });
});

describe('연결·공간 변화', () => {
  it('연결이 끊기면 요청 중 상태·받은 초대·보낸 초대를 비우고 관리 창을 닫는다 (다시 붙어도 옛 초대를 새것처럼 보이지 않게)', () => {
    const off = attachHomeInviteSync();
    s().receiveInvite({ inviteId: 'old', fromName: '옛', expiresAt: 1 });
    void s().accept();
    s().invite('sess-b', '비');
    useUiStore.getState().setGuestPanelOpen(true);
    useNetworkStore.setState({ status: 'reconnecting' });
    expect(s().received).toBeNull();
    expect(s().sending).toBeNull();
    expect(s().sent).toEqual([]);
    expect(useUiStore.getState().guestPanelOpen).toBe(false);
    expect(toasts.at(-1)).toBe(OFFLINE_MESSAGE);
    useNetworkStore.setState({ status: 'connected' });
    expect(s().receiveInvite({ inviteId: 'old', fromName: '옛', expiresAt: 1 })).toBe(false);
    expect(s().receiveInvite({ inviteId: 'new', fromName: '새', expiresAt: 1 })).toBe(true);
    off();
  });

  it('내 집에서 나가면 보낸 초대와 관리 창을 정리한다', () => {
    useHomeStore.getState().receive({ ok: true, created: false, home: MY_HOME, storage: [] });
    useNetworkStore.setState({ selfSpace: MY_SPACE });
    const off = attachHomeInviteSync();
    s().invite('sess-b', '비');
    s().receiveResult({ ok: true, action: 'invite', inviteId: 'inv1', status: 'pending', expiresAt: 5, targetName: '비' });
    useUiStore.getState().setGuestPanelOpen(true);
    useNetworkStore.setState({ selfSpace: '' });
    expect(s().sent).toEqual([]);
    expect(useUiStore.getState().guestPanelOpen).toBe(false);
    off();
    // 구독을 끊은 뒤에는 바뀌지 않는다
    s().receiveInvite({ inviteId: 'z', fromName: 'z', expiresAt: 1 });
    useNetworkStore.setState({ status: 'reconnecting' });
    expect(s().received).not.toBeNull();
  });

  it('4-9: 다시 붙은 뒤 서버가 알려 준 대기 중 초대만 되살린다 (취소할 수 있게)', () => {
    const off = attachHomeInviteSync();
    s().invite('sess-b', '비');
    s().receiveResult({ ok: true, action: 'invite', inviteId: 'inv1', status: 'pending', expiresAt: 5, targetName: '비' });
    useNetworkStore.setState({ status: 'reconnecting' });
    expect(s().sent).toEqual([]);
    useNetworkStore.setState({ status: 'connected' });
    s().receiveSentSync({ sent: [{ inviteId: 'inv1', targetName: '비', targetSessionId: 'sess-b', expiresAt: 5 }] });
    expect(s().sent).toMatchObject([{ inviteId: 'inv1', targetName: '비', targetSessionId: 'sess-b', status: 'pending' }]);
    expect(isInvitePending(s(), 'sess-b')).toBe(true);
    expect(toasts.at(-1)).toContain('1개를 다시 불러왔어요');
    expect(s().cancel('inv1')).toBe(true);
    expect(calls.at(-1)).toEqual({ type: 'cancel', arg: 'inv1' });
    off();
  });

  it('4-9: 서버 목록이 기준 — 서버에 없는 대기 줄은 지우고, 이상한 항목은 무시하고, 빈 목록이면 안내 없음', () => {
    useHomeInviteStore.setState({
      sent: [
        { inviteId: 'stale', targetName: '옛', targetSessionId: 'sess-x', expiresAt: 1, status: 'pending', endedAt: null },
        { inviteId: 'done', targetName: '끝', targetSessionId: 'sess-y', expiresAt: 1, status: 'declined', endedAt: clock },
      ],
    });
    const before = toasts.length;
    s().receiveSentSync({ sent: [] });
    expect(s().sent.map((x) => x.inviteId)).toEqual(['done']);
    expect(toasts.length).toBe(before);
    s().receiveSentSync({ sent: [{ inviteId: 42, targetName: '이상' } as never, null as never] });
    expect(s().sent.map((x) => x.inviteId)).toEqual(['done']);
    s().receiveSentSync(undefined as never);
    expect(s().sent.map((x) => x.inviteId)).toEqual(['done']);
  });

  it('4-9: Esc 는 한 겹씩 — 내보내기 확인이 떠 있으면 확인만, 다음 Esc 에 관리 창', () => {
    useUiStore.getState().setGuestPanelOpen(true);
    s().askKick({ visitorId: 'v1', name: '손' });
    expect(escapeGuestPanel()).toBe('confirm');
    expect(s().confirmKick).toBeNull();
    expect(useUiStore.getState().guestPanelOpen).toBe(true);
    expect(calls.some((c) => c.type === 'kick')).toBe(false);
    expect(escapeGuestPanel()).toBe('panel');
    expect(useUiStore.getState().guestPanelOpen).toBe(false);
  });

  it('4-9: 관리 창이 닫히면 열려 있던 내보내기 확인도 닫혀, 다시 열었을 때 남아 있지 않다', () => {
    const off = attachHomeInviteSync();
    useUiStore.getState().setGuestPanelOpen(true);
    s().askKick({ visitorId: 'v1', name: '손' });
    useUiStore.getState().setGuestPanelOpen(false);
    expect(s().confirmKick).toBeNull();
    useUiStore.getState().setGuestPanelOpen(true);
    expect(s().confirmKick).toBeNull();
    expect(calls.some((c) => c.type === 'kick')).toBe(false);
    off();
  });

  it('4-9: 남은 초는 그 순간의 시각으로 계산하고 정책 시간(60초)을 넘지 않는다', () => {
    expect(secondsLeft({ localDeadline: clock + 60_000 }, clock)).toBe(60);
    expect(secondsLeft({ localDeadline: clock + 62_000 }, clock)).toBe(60);
    expect(secondsLeft({ localDeadline: clock + 1 }, clock)).toBe(1);
    expect(secondsLeft({ localDeadline: clock }, clock + 5)).toBe(0);
  });

  it('4-9: 낮은 가로 화면의 안내 자리 — 버튼 줄이 둘째 줄로 내려오면 그 오른쪽, 아니면 그 아래', () => {
    // 667×375 터치: 버튼 줄이 왼쪽 둘째 줄(14~317) → 왼쪽 묶음 아래 높이, 317 오른쪽에만
    expect(stackPosition({ bottom: 88 }, { top: 98, bottom: 144, right: 317 })).toEqual({ top: 96, padLeft: 327 });
    // 812×375: 버튼 줄이 첫 줄 오른쪽 → 그 아래, 왼쪽 여백 없음
    expect(stackPosition({ bottom: 88 }, { top: 15, bottom: 61, right: 798 })).toEqual({ top: 69, padLeft: 0 });
    expect(stackPosition(null, null)).toEqual({ top: 8, padLeft: 0 });
  });

  it('모르는 오류 코드는 일반 안내', () => {
    expect(inviteFailText('made_up')).toContain('처리하지 못했어요');
    expect(inviteFailText(undefined)).toContain('처리하지 못했어요');
  });
});

describe('서버 메시지 연결 (villageConnection)', () => {
  /** 메시지 받기만 흉내 내는 방 */
  function fakeRoom() {
    const handlers = new Map<string, ((e: unknown) => void)[]>();
    const life: Record<string, () => void> = {};
    const room = {
      sessionId: 'me',
      reconnection: { maxRetries: 0, minUptime: 0 },
      onStateChange: () => undefined,
      onMessage: (type: string, fn: (e: unknown) => void) => handlers.set(type, [...(handlers.get(type) ?? []), fn]),
      onDrop: (fn: () => void) => (life.drop = fn),
      onReconnect: (fn: () => void) => (life.reconnect = fn),
      onLeave: () => undefined,
      onError: () => undefined,
      ping: () => undefined,
      removeAllListeners: () => handlers.clear(),
      leave: async () => undefined,
    };
    const fire = (type: string, e: unknown) => (handlers.get(type) ?? []).forEach((fn) => fn(e));
    return { room, handlers, life, fire };
  }

  it('초대·방문 메시지 처리기는 한 번씩만 등록되고, 끊겼다 다시 붙어도 그대로 받는다', () => {
    const conn = new VillageConnection('v');
    const f = fakeRoom();
    (conn as unknown as { attach(r: unknown): void }).attach(f.room);
    for (const t of [EVENT.HOME_INVITE, EVENT.HOME_INVITE_RESULT, EVENT.HOME_INVITE_UPDATE, EVENT.VISIT_HOME, EVENT.HOME_LAYOUT_UPDATE, EVENT.HOME_VISIT_ENDED, EVENT.HOME_VISITORS, EVENT.HOME_VISIT_RESULT, EVENT.HOME_INVITES_SYNC]) {
      expect(f.handlers.get(t), t).toHaveLength(1);
    }
    const off = attachHomeInviteSync();
    f.life.drop();
    f.life.reconnect();
    expect(f.handlers.get(EVENT.HOME_INVITE)).toHaveLength(1);
    f.fire(EVENT.HOME_INVITE, { inviteId: 'after', fromName: '다시', expiresAt: 1 });
    expect(s().received?.inviteId).toBe('after');
    // 팝업이 닫혀 있어도(다른 곳에서 수락) VISIT_HOME 은 그대로 처리된다
    s().reset();
    f.fire(EVENT.VISIT_HOME, { space: OTHER_SPACE, ownerName: '주인', template: 'cozy-basic', furniture: [] });
    expect(useGuestHomeStore.getState().space).toBe(OTHER_SPACE);
    // 주인 쪽: 손님 목록·내보내기 결과
    f.fire(EVENT.HOME_VISITORS, { visitors: [{ visitorId: 'v1', name: '손' }] });
    expect(useHomeStore.getState().visitors).toEqual([{ visitorId: 'v1', name: '손' }]);
    f.fire(EVENT.HOME_VISIT_RESULT, { ok: false, action: 'kick', code: 'visitor_not_found', reason: 'x' });
    expect(s().notice).toBe(inviteFailText('visitor_not_found'));
    // 화면을 떠나면 초대 상태도 비운다 (다른 마을로 옮겨도 예전 팝업이 남지 않게)
    s().receiveInvite({ inviteId: 'stay', fromName: 'x', expiresAt: 1 });
    conn.dispose();
    expect(s().received).toBeNull();
    expect(useGuestHomeStore.getState().space).toBe('');
    off();
  });
});
