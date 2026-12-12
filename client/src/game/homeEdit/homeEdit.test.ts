/**
 * 내 집 꾸미기 클라이언트 (개인 집 4-4단계) — 미리 보기 검사·편집 상태·서버 요청·키 입력.
 * 화면(DOM)은 브라우저에서 따로 확인한다. 여기서는 화면이 쓰는 상태와 계산을 검사한다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_HOME_TEMPLATE_ID,
  HOME_ORIGIN,
  MESSAGE,
  checkHomeLayout,
  getHomeTemplate,
  homeRotStepOf,
  homeSpaceId,
  type HomeFurniture,
  type MyHome,
} from '@little-forest/shared';
// activityStore 가 개발 모드에서 window 에 들여다보기 값을 단다 → 가짜 window (다른 클라 테스트와 같게)
vi.hoisted(() => {
  const g = globalThis as { window?: unknown };
  g.window ??= { location: { protocol: 'http:', hostname: 'localhost', origin: 'http://localhost' } };
});
// 알림 창(socialStore)이 읽는 설정만 — 진짜 진행 상황 저장소는 서버 주소(window)를 읽으므로 대신한다
vi.mock('../../progress/progressStore', () => ({ useProgressStore: { getState: () => ({ settings: { mutedUserIds: [] } }) } }));
import { useHomeStore } from '../../net/homeStore';
import { useNetworkStore } from '../../net/networkStore';
import { useSocialStore } from '../../social/socialStore';
import { handleKeyDown, handleKeyUp, keyboardInput, onKeyPress, setKeyCapture } from '../../input/keyboardInput';
import {
  FINE_NUDGE_STEP,
  NUDGE_STEP,
  PREVIEW_ID,
  checkPreview,
  editMessage,
  findStartSpot,
  nudgeDraft,
  nudgeVector,
  rotateDraft,
  withObjectParticle,
} from './homeEditModel';
import { HOME_EDIT_TIMEOUT_MS, handleEditKey, homeEditEnv, inOwnHome, useHomeEditStore } from './homeEditStore';
import { handleQuestJournalKey } from '../../quest/questJournal';
import { useUiStore } from '../../store/uiStore';

const HOME_ID = '33333333-3333-4333-8333-333333333333';
const template = getHomeTemplate(DEFAULT_HOME_TEMPLATE_ID)!;
const furniture: HomeFurniture[] = template.furniture.map((f, i) => ({
  id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
  kind: f.kind,
  x: f.x,
  z: f.z,
  rotY: f.rotY,
  variant: null,
}));
const home = (revision = 0, list = furniture): MyHome => ({ homeId: HOME_ID, template: template.id, templateVersion: 1, name: null, revision, furniture: list });
const idOf = (kind: string) => furniture.find((f) => f.kind === kind)!.id;
const edit = () => useHomeEditStore.getState();
const sent: { type: string; payload: any }[] = [];
const toasts = () => useSocialStore.getState().toasts.map((t) => t.text);

/** 서버가 보낸 것처럼: 내 집 정보 + 보관함, 내 공간 = 내 집 */
function atHome(storage: { kind: any; quantity: number }[] | 'missing' = [{ kind: 'chair', quantity: 2 }], revision = 0) {
  useHomeStore.getState().receive({ ok: true, created: false, home: home(revision), ...(storage !== 'missing' ? { storage } : {}) });
  useNetworkStore.setState({ selfSpace: homeSpaceId(HOME_ID) });
  edit().sync();
}

beforeEach(() => {
  sent.length = 0;
  useHomeStore.getState().reset();
  edit().reset();
  useSocialStore.getState().clear();
  useNetworkStore.setState({ selfSpace: '' });
  homeEditEnv.sender = { send: (type, payload) => (sent.push({ type, payload }), true) };
  homeEditEnv.cameraYaw = () => 0;
  // 내 캐릭터: 방 가운데쯤 (현관 쪽을 보고)
  homeEditEnv.selfPose = () => ({ x: HOME_ORIGIN.x + 0, z: HOME_ORIGIN.z + 1.5, rotY: Math.PI });
});
afterEach(() => {
  setKeyCapture(null);
  vi.useRealTimers();
});

describe('보관함 상태 (homeStore)', () => {
  it('보관함 수량을 받은 그대로, 비어 있으면 []', () => {
    atHome([{ kind: 'chair', quantity: 2 }, { kind: 'sofa', quantity: 1 }]);
    expect(useHomeStore.getState().storage).toEqual([{ kind: 'chair', quantity: 2 }, { kind: 'sofa', quantity: 1 }]);
    atHome([]);
    expect(useHomeStore.getState()).toMatchObject({ storage: [], storageMissing: false });
  });

  it('아직 받지 않음(null)과 비어 있음([])을 구분하고, storage 없는 답은 빈 보관함으로 보지 않는다', () => {
    expect(useHomeStore.getState().storage).toBeNull();
    atHome('missing');
    expect(useHomeStore.getState()).toMatchObject({ storage: null, storageMissing: true });
    // 이미 받은 값이 있으면 storage 없는 답이 와도 그대로 두고 "못 읽음" 표시만
    atHome([{ kind: 'bed', quantity: 1 }]);
    atHome('missing');
    expect(useHomeStore.getState()).toMatchObject({ storage: [{ kind: 'bed', quantity: 1 }], storageMissing: true });
  });

  it('이상한 보관함 값(모르는 종류·0·음수·소수)은 버린다 — 클라가 수량을 만들지 않는다', () => {
    atHome([{ kind: 'throne', quantity: 3 }, { kind: 'chair', quantity: 0 }, { kind: 'sofa', quantity: -1 }, { kind: 'bed', quantity: 1.5 }, { kind: 'plant', quantity: 4 }] as any);
    expect(useHomeStore.getState().storage).toEqual([{ kind: 'plant', quantity: 4 }]);
  });

  it('보관함 다시 불러오기는 ready 일 때만, 너무 자주 보내지 않는다', () => {
    expect(useHomeStore.getState().beginRefresh(0)).toBe(false);
    atHome('missing');
    expect(useHomeStore.getState().beginRefresh(10_000)).toBe(true);
    expect(useHomeStore.getState().beginRefresh(10_500)).toBe(false);
    expect(useHomeStore.getState().beginRefresh(13_100)).toBe(true);
  });
});

describe('어디서 꾸밀 수 있나', () => {
  it('내 집 안에서만: 마을·공용 집(house-sky·house-peach)·다른 개인 집에서는 편집 모드에 들어가지 않는다', () => {
    useHomeStore.getState().receive({ ok: true, created: false, home: home(), storage: [{ kind: 'chair', quantity: 2 }] });
    for (const space of ['', 'house-sky', 'house-peach', homeSpaceId('99999999-9999-4999-8999-999999999999')]) {
      useNetworkStore.setState({ selfSpace: space });
      expect(inOwnHome()).toBe(false);
      expect(edit().startPlace('chair')).toBe(false);
      expect(edit().startMove(idOf('bed'))).toBe(false);
      expect(edit().requestRemove(idOf('plant'))).toBe(false);
    }
    expect(sent).toEqual([]);
    useNetworkStore.setState({ selfSpace: homeSpaceId(HOME_ID) });
    expect(inOwnHome()).toBe(true);
    expect(edit().startPlace('chair')).toBe(true);
  });

  it('집에서 나가면(공간이 바뀜) 미리 보기·선택·기다리는 요청을 모두 정리한다', () => {
    atHome();
    edit().startMove(idOf('chair'));
    expect(edit().target).not.toBeNull();
    useNetworkStore.setState({ selfSpace: '' });
    edit().sync();
    expect(edit()).toMatchObject({ target: null, draft: null, check: null, pending: null });
  });

  it('로그아웃 등으로 집 정보가 지워져도 정리된다', () => {
    atHome();
    edit().startPlace('chair');
    useHomeStore.getState().reset();
    edit().sync();
    expect(edit().target).toBeNull();
  });
});

describe('놓기 (보관함 → 배치 모드)', () => {
  it('보관함에 없는(0개·모름) 종류는 배치 모드에 들어가지 않는다', () => {
    atHome([{ kind: 'chair', quantity: 1 }]);
    expect(edit().startPlace('sofa')).toBe(false);
    atHome('missing');
    useHomeStore.setState({ storage: null });
    expect(edit().startPlace('chair')).toBe(false);
    expect(edit().target).toBeNull();
  });

  it('처음 자리는 공통 검사를 통과하고 내 캐릭터와 겹치지 않는 안전한 자리 (초록)', () => {
    atHome();
    expect(edit().startPlace('chair')).toBe(true);
    const { draft, check, notice } = edit();
    expect(check).toEqual({ ok: true });
    expect(notice).toBeNull();
    const candidate = [...furniture, { id: PREVIEW_ID, kind: 'chair' as const, x: draft!.x, z: draft!.z, rotY: 0, variant: null }];
    expect(checkHomeLayout(candidate).ok).toBe(true);
  });

  it('놓을 자리가 하나도 없으면 null → "배치 가능"으로 보여 주지 않고 직접 옮기라고 안내', () => {
    expect(findStartSpot(furniture, 'bed', { x: 0, z: 0 }, null)).not.toBeNull();
    // 가구가 이미 40개(제한) — 어디에 놓아도 공통 검사가 layout_limit 으로 막는다
    const full = [...furniture];
    for (let i = 0; full.length < 40; i++) full.push({ id: `extra-${i}`, kind: 'plant', x: -4.6 + (i % 10) * 0.05, z: 3.6, rotY: 0, variant: null });
    expect(findStartSpot(full, 'chair', { x: 0, z: 0 }, null)).toBeNull();
    useHomeStore.getState().receive({ ok: true, created: false, home: home(0, furniture), storage: [{ kind: 'chair', quantity: 1 }] });
    useNetworkStore.setState({ selfSpace: homeSpaceId(HOME_ID) });
    useHomeStore.setState({ home: home(0, full) });
    expect(edit().startPlace('chair')).toBe(true);
    expect(edit().check).toMatchObject({ ok: false, code: 'layout_limit' });
    expect(edit().notice).toBe('놓을 수 있는 빈자리를 찾지 못했어요. 방향 버튼으로 직접 옮겨 주세요.');
    expect(edit().confirm()).toBe(false);
    expect(sent).toEqual([]);
  });

  it('겹치는 자리로 옮기면 빨강(overlap)과 한국어 이유, 다시 비우면 초록', () => {
    atHome();
    edit().startPlace('chair');
    const table = furniture.find((f) => f.kind === 'diningTable')!;
    useHomeEditStore.setState({ draft: { x: table.x, z: table.z, rotStep: 0 } });
    edit().nudge('up');
    edit().nudge('down');
    expect(edit().check).toMatchObject({ ok: false, code: 'overlap', reason: '다른 가구와 겹쳐요.' });
    useHomeEditStore.setState({ draft: { x: 0, z: -1.5, rotStep: 0 } });
    edit().rotate(1);
    edit().rotate(-1);
    expect(edit().check).toEqual({ ok: true });
  });

  it('현관·창문·들어오는 자리·방 밖도 미리 보기에서 빨강 (서버와 같은 공통 검사)', () => {
    for (const [kind, x, z, code] of [
      ['plant', 0, 3.6, 'door_blocked'],
      ['wardrobe', 2.6, -3.7, 'window_blocked'],
      ['chair', 2.2, 2.1, 'spawn_blocked'],
      ['bed', 4.8, 0, 'invalid_position'],
    ] as const) {
      expect(checkPreview(furniture, { type: 'place', kind }, { x, z, rotStep: 0 })).toMatchObject({ ok: false, code });
    }
  });

  it('취소하면 미리 보기만 사라지고 배치·보관함은 그대로, 서버에는 아무것도 보내지 않는다', () => {
    atHome([{ kind: 'chair', quantity: 2 }]);
    edit().startPlace('chair');
    edit().nudge('left');
    edit().cancel();
    expect(edit()).toMatchObject({ target: null, draft: null });
    expect(useHomeStore.getState().home!.furniture).toEqual(furniture);
    expect(useHomeStore.getState().storage).toEqual([{ kind: 'chair', quantity: 2 }]);
    expect(sent).toEqual([]);
  });
});

describe('옮기기·돌리기', () => {
  it('놓인 가구를 고르면 그 자리에서 시작하고, 그 가구는 숨길 id 가 된다 (미리 보기와 겹쳐 그리지 않음)', () => {
    atHome();
    const chair = furniture.find((f) => f.kind === 'chair')!;
    expect(edit().startMove(chair.id)).toBe(true);
    expect(edit().target).toEqual({ type: 'move', furnitureId: chair.id, kind: 'chair' });
    expect(edit().draft).toEqual({ x: chair.x, z: chair.z, rotStep: homeRotStepOf(chair.rotY) });
    // 제자리 = 자기 자신과는 겹치지 않는다 (옛 자리를 뺀 배치로 검사)
    expect(edit().check).toEqual({ ok: true });
  });

  it('없는 가구 id 로는 옮기기 모드에 들어가지 않는다', () => {
    atHome();
    expect(edit().startMove('00000000-0000-4000-8000-999999999999')).toBe(false);
  });

  it('회전은 0→1→2→3→0 (Q 반시계 +1, E 시계 −1)', () => {
    let d = { x: 0, z: 0, rotStep: 0 as const } as any;
    const seen = [];
    for (let i = 0; i < 4; i++) seen.push((d = rotateDraft(d, 1)).rotStep);
    expect(seen).toEqual([1, 2, 3, 0]);
    expect(rotateDraft({ x: 0, z: 0, rotStep: 0 }, -1).rotStep).toBe(3);
  });

  it('방향 이동: 기본 0.25 m, 세밀 0.05 m, 0.05 격자에 맞춘다', () => {
    expect(NUDGE_STEP).toBe(0.25);
    expect(FINE_NUDGE_STEP).toBe(0.05);
    const d = { x: 0.1, z: -1.03, rotStep: 0 as const };
    expect(nudgeDraft(d, 'right', false, 0)).toMatchObject({ x: 0.35, z: -1.05 });
    expect(nudgeDraft(d, 'right', true, 0)).toMatchObject({ x: 0.15, z: -1.05 });
    expect(nudgeDraft(d, 'up', false, 0)).toMatchObject({ x: 0.1, z: -1.3 });
    expect(nudgeDraft(d, 'down', true, 0)).toMatchObject({ x: 0.1, z: -1 });
  });

  it('방향키는 카메라 방향 기준 (90° 단위): 카메라가 옆에서 보면 "위"가 방의 x 쪽', () => {
    expect(nudgeVector('up', 0)).toEqual({ dx: 0, dz: -1 });
    expect(nudgeVector('right', 0)).toEqual({ dx: 1, dz: 0 });
    expect(nudgeVector('up', Math.PI / 2)).toEqual({ dx: -1, dz: 0 });
    expect(nudgeVector('up', 0.2)).toEqual({ dx: 0, dz: -1 });
    expect(nudgeVector('left', Math.PI)).toEqual({ dx: 1, dz: 0 });
  });

  it('방 밖으로 끝없이 나가지 않는다 (벽 너머로는 방 가장자리까지)', () => {
    let d = { x: 0, z: 0, rotStep: 0 as const } as any;
    for (let i = 0; i < 100; i++) d = nudgeDraft(d, 'right', false, 0);
    expect(d.x).toBe(5);
  });

  it('취소하면 옮기던 가구는 원래 자리 그대로 (서버 요청 없음)', () => {
    atHome();
    edit().startMove(idOf('sofa'));
    edit().nudge('up');
    edit().rotate(1);
    edit().cancel();
    expect(useHomeStore.getState().home!.furniture.find((f) => f.id === idOf('sofa'))).toEqual(furniture.find((f) => f.kind === 'sofa'));
    expect(sent).toEqual([]);
  });
});

describe('서버 요청과 결과', () => {
  it('놓기 확정 → placeHomeFurniture {kind,x,z,rotStep,revision} (현재 revision), 기다리는 동안 다시 확정 못 함', () => {
    atHome([{ kind: 'chair', quantity: 2 }], 4);
    edit().startPlace('chair');
    const d = edit().draft!;
    expect(edit().confirm()).toBe(true);
    expect(sent).toEqual([{ type: MESSAGE.PLACE_HOME_FURNITURE, payload: { kind: 'chair', x: d.x, z: d.z, rotStep: d.rotStep, revision: 4 } }]);
    expect(edit().pending).toEqual({ action: 'place', furnitureId: null });
    expect(edit().confirm()).toBe(false);
    edit().nudge('left'); // 기다리는 동안 자리도 바꾸지 않는다
    expect(edit().draft).toEqual(d);
    expect(sent).toHaveLength(1);
  });

  it('빨간 상태에서는 보내지 않는다', () => {
    atHome();
    edit().startPlace('chair');
    useHomeEditStore.setState({ draft: { x: 0, z: 3.6, rotStep: 0 } });
    edit().rotate(1);
    expect(edit().check?.ok).toBe(false);
    expect(edit().confirm()).toBe(false);
    expect(sent).toEqual([]);
  });

  it('내 캐릭터가 서 있는 자리는 보내기 전에 막는다 (player_blocked 안내)', () => {
    atHome();
    edit().startPlace('chair');
    const d = edit().draft!;
    homeEditEnv.selfPose = () => ({ x: HOME_ORIGIN.x + d.x, z: HOME_ORIGIN.z + d.z, rotY: 0 });
    expect(edit().confirm()).toBe(false);
    expect(edit().notice).toBe('캐릭터가 있는 자리에는 놓을 수 없어요.');
    expect(sent).toEqual([]);
  });

  it('옮기기 확정 → moveHomeFurniture {furnitureId,x,z,rotStep,revision}', () => {
    atHome('missing', 2);
    const id = idOf('chair');
    edit().startMove(id);
    edit().rotate(1);
    if (!edit().check?.ok) useHomeEditStore.setState({ draft: { x: 0, z: -1.5, rotStep: 1 }, check: { ok: true } });
    expect(edit().confirm()).toBe(true);
    expect(sent[0].type).toBe(MESSAGE.MOVE_HOME_FURNITURE);
    expect(sent[0].payload).toMatchObject({ furnitureId: id, revision: 2 });
    expect(Object.keys(sent[0].payload).sort()).toEqual(['furnitureId', 'revision', 'rotStep', 'x', 'z']);
  });

  it('성공: MY_HOME(새 배치·보관함)을 반영하고 편집 모드를 끝내며 성공 안내', () => {
    atHome([{ kind: 'chair', quantity: 2 }]);
    edit().startPlace('chair');
    const d = edit().draft!;
    edit().confirm();
    const newId = '00000000-0000-4000-8000-0000000000aa';
    // 서버 순서: MY_HOME 먼저, 결과 나중
    useHomeStore.getState().receive({
      ok: true,
      created: false,
      home: home(1, [...furniture, { id: newId, kind: 'chair', x: d.x, z: d.z, rotY: 0, variant: null }]),
      storage: [{ kind: 'chair', quantity: 1 }],
    });
    edit().receiveResult({ ok: true, action: 'place', furnitureId: newId, revision: 1 });
    expect(edit()).toMatchObject({ target: null, draft: null, pending: null });
    expect(useHomeStore.getState().home!.revision).toBe(1);
    expect(useHomeStore.getState().home!.furniture.some((f) => f.id === newId)).toBe(true);
    expect(useHomeStore.getState().storage).toEqual([{ kind: 'chair', quantity: 1 }]);
    expect(toasts().at(-1)).toBe('✅ 의자를 놓았어요.');
  });

  it('실패(overlap 등): 배치는 그대로, 모드는 남아 고쳐서 다시 할 수 있고 버튼이 다시 켜진다', () => {
    atHome();
    edit().startPlace('chair');
    edit().confirm();
    edit().receiveResult({ ok: false, action: 'place', code: 'player_blocked', reason: '…', revision: 0 });
    expect(edit().target).not.toBeNull();
    expect(edit().pending).toBeNull();
    expect(edit().notice).toBe('캐릭터가 있는 자리에는 놓을 수 없어요.');
    expect(useHomeStore.getState().home!.furniture).toEqual(furniture);
    expect(edit().confirm()).toBe(true);
  });

  it('conflict: 안내 후 편집을 끝낸다 (최신 배치는 서버가 MY_HOME 으로 이미 보냄)', () => {
    atHome();
    edit().startMove(idOf('chair'));
    edit().confirm();
    useHomeStore.getState().receive({ ok: true, created: false, home: home(3), storage: [] });
    edit().receiveResult({ ok: false, action: 'move', code: 'conflict', reason: '…', revision: 3 });
    expect(edit()).toMatchObject({ target: null, pending: null });
    expect(toasts().at(-1)).toBe('⚠️ 배치 정보가 바뀌었어요. 최신 배치를 불러왔어요.');
    expect(useHomeStore.getState().home!.revision).toBe(3);
  });

  it('답이 오지 않으면 일정 시간 뒤 버튼을 다시 쓸 수 있다', () => {
    vi.useFakeTimers();
    atHome();
    edit().startPlace('chair');
    edit().confirm();
    vi.advanceTimersByTime(HOME_EDIT_TIMEOUT_MS + 1);
    expect(edit().pending).toBeNull();
    expect(edit().notice).toMatch(/서버 답이 늦어요/);
  });

  it('연결이 없으면 보내지 않고 기다림 상태도 만들지 않는다', () => {
    atHome();
    homeEditEnv.sender = { send: () => false };
    edit().startPlace('chair');
    expect(edit().confirm()).toBe(false);
    expect(edit().pending).toBeNull();
  });

  it('모르는 실패 코드는 일반 안내', () => {
    expect(editMessage('something_new')).toBe('편집하지 못했어요. 잠시 후 다시 해 주세요.');
    expect(editMessage(undefined)).toBe('편집하지 못했어요. 잠시 후 다시 해 주세요.');
  });

  it('조사: 받침에 따라 을/를', () => {
    expect(withObjectParticle('책장')).toBe('책장을');
    expect(withObjectParticle('의자')).toBe('의자를');
  });
});

describe('보관함에 넣기', () => {
  it('고른 가구 id 와 현재 revision 으로 removeHomeFurniture, 기다리는 동안 다른 요청 못 함', () => {
    atHome('missing', 7);
    const id = idOf('plant');
    expect(edit().requestRemove(id)).toBe(true);
    expect(sent).toEqual([{ type: MESSAGE.REMOVE_HOME_FURNITURE, payload: { furnitureId: id, revision: 7 } }]);
    expect(edit().pending).toEqual({ action: 'remove', furnitureId: id });
    expect(edit().requestRemove(idOf('chair'))).toBe(false);
    expect(edit().startPlace('chair')).toBe(false);
  });

  it('성공하면 서버가 보낸 최신 배치·보관함만 반영 (클라가 수량을 더하지 않는다)', () => {
    atHome([], 0);
    const id = idOf('plant');
    edit().requestRemove(id);
    // 결과가 와도 MY_HOME 전에는 화면의 배치·보관함을 바꾸지 않는다
    edit().receiveResult({ ok: true, action: 'remove', furnitureId: id, revision: 1 });
    expect(useHomeStore.getState().home!.furniture.some((f) => f.id === id)).toBe(true);
    expect(useHomeStore.getState().storage).toEqual([]);
    useHomeStore.getState().receive({ ok: true, created: false, home: home(1, furniture.filter((f) => f.id !== id)), storage: [{ kind: 'plant', quantity: 1 }] });
    expect(useHomeStore.getState().storage).toEqual([{ kind: 'plant', quantity: 1 }]);
    expect(useHomeStore.getState().home!.furniture.some((f) => f.id === id)).toBe(false);
    expect(toasts().at(-1)).toBe('✅ 가구를 보관함에 넣었어요.');
  });

  it('실패(in_use·conflict)하면 가구를 화면에서 지우지 않고, 사용 중 안내를 보여 준다', () => {
    atHome();
    const id = idOf('bed');
    edit().requestRemove(id);
    edit().receiveResult({ ok: false, action: 'remove', code: 'in_use', reason: '…', revision: 0 });
    expect(useHomeStore.getState().home!.furniture.some((f) => f.id === id)).toBe(true);
    expect(toasts().at(-1)).toBe('⚠️ 사용 중인 가구는 옮기거나 보관할 수 없어요. 캐릭터가 가구에서 일어난 뒤 다시 해 주세요.');
    expect(edit().pending).toBeNull();
  });

  it('옮기던 가구가 (다른 곳에서) 없어지면 편집 모드를 끝낸다', () => {
    atHome();
    const id = idOf('chair');
    edit().startMove(id);
    useHomeStore.getState().receive({ ok: true, created: false, home: home(1, furniture.filter((f) => f.id !== id)), storage: [] });
    edit().sync();
    expect(edit().target).toBeNull();
  });
});

describe('키 입력', () => {
  const key = (code: string, opts: { shift?: boolean; repeat?: boolean; target?: unknown } = {}) => {
    const e = { code, shiftKey: !!opts.shift, repeat: !!opts.repeat, target: opts.target ?? null, prevented: false, preventDefault() { this.prevented = true; } };
    handleKeyDown(e as any);
    return e;
  };
  const up = (code: string) => handleKeyUp({ code });

  it('편집 모드가 아니면 방향키는 평소처럼 캐릭터 이동', () => {
    setKeyCapture(handleEditKey);
    key('ArrowUp');
    expect(keyboardInput.getMove()).toEqual({ x: 0, forward: 1 });
    up('ArrowUp');
  });

  it('편집 모드에서는 방향키·Q·E·Enter·Esc 가 캐릭터 이동·다른 단축키로 가지 않는다', () => {
    atHome();
    edit().startPlace('chair');
    setKeyCapture(handleEditKey);
    const other = vi.fn();
    const off = onKeyPress(other);
    const before = edit().draft!;
    const e = key('ArrowRight');
    expect(e.prevented).toBe(true);
    expect(keyboardInput.getMove()).toEqual({ x: 0, forward: 0 });
    expect(edit().draft!.x).toBeCloseTo(before.x + 0.25);
    key('ArrowRight', { shift: true });
    expect(edit().draft!.x).toBeCloseTo(before.x + 0.3);
    key('KeyQ');
    expect(edit().draft!.rotStep).toBe((before.rotStep + 1) % 4);
    key('KeyE');
    expect(edit().draft!.rotStep).toBe(before.rotStep);
    // 꾹 누른 Q 는 한 번만 돈다
    key('KeyQ', { repeat: true });
    expect(edit().draft!.rotStep).toBe(before.rotStep);
    expect(other).not.toHaveBeenCalled();
    // WASD 는 평소처럼 (캐릭터가 비켜설 수 있게)
    key('KeyW');
    expect(keyboardInput.getMove()).toEqual({ x: 0, forward: 1 });
    up('KeyW');
    off();
  });

  it('Enter 로 확정, Esc 로 취소', () => {
    atHome();
    edit().startPlace('chair');
    setKeyCapture(handleEditKey);
    key('Enter');
    expect(sent).toHaveLength(1);
    edit().receiveResult({ ok: false, action: 'place', code: 'busy', reason: '…', revision: 0 });
    key('Escape');
    expect(edit().target).toBeNull();
  });

  it('글자 입력창에 포커스가 있으면 가로채지 않는다', () => {
    atHome();
    edit().startPlace('chair');
    setKeyCapture(handleEditKey);
    const g = globalThis as any;
    const had = 'HTMLElement' in g;
    class FakeElement {
      tagName = 'INPUT';
      isContentEditable = false;
    }
    g.HTMLElement = FakeElement;
    try {
      const before = edit().draft;
      const e = key('ArrowLeft', { target: new FakeElement() });
      expect(e.prevented).toBe(false);
      expect(edit().draft).toEqual(before);
    } finally {
      if (!had) delete g.HTMLElement;
    }
  });

  // 업데이트 6-2: Q 는 퀘스트 일지 키이기도 하다. 편집 중에는 가로채기가 먼저 받아 회전만 해야 한다
  it('편집 중 Q 는 가구만 돌리고 퀘스트 창을 열지 않는다 (편집이 끝나면 Q 로 열린다)', () => {
    useUiStore.getState().closeQuestJournal();
    atHome();
    edit().startPlace('chair');
    setKeyCapture(handleEditKey);
    const off = onKeyPress((code) => void handleQuestJournalKey(code));
    try {
      const before = edit().draft!.rotStep;
      key('KeyQ');
      expect(edit().draft!.rotStep).toBe((before + 1) % 4);
      expect(useUiStore.getState().questJournalOpen).toBe(false);
      key('Escape');
      expect(edit().target).toBeNull();
      key('KeyQ');
      expect(useUiStore.getState().questJournalOpen).toBe(true);
    } finally {
      off();
      useUiStore.getState().closeQuestJournal();
    }
  });

  it('채팅 입력창에서 q 를 쳐도 퀘스트 창이 열리지 않는다', () => {
    useUiStore.getState().closeQuestJournal();
    const off = onKeyPress((code) => void handleQuestJournalKey(code));
    const g = globalThis as any;
    const had = 'HTMLElement' in g;
    class FakeElement {
      tagName = 'INPUT';
      isContentEditable = false;
    }
    g.HTMLElement = FakeElement;
    try {
      key('KeyQ', { target: new FakeElement() });
      expect(useUiStore.getState().questJournalOpen).toBe(false);
    } finally {
      if (!had) delete g.HTMLElement;
      off();
    }
  });

  it('가로채기를 끄면(편집 끝·화면 해제) 다시 평소 조작, 켜질 때 눌려 있던 방향키는 놓은 것으로', () => {
    key('ArrowLeft');
    expect(keyboardInput.getMove().x).toBe(-1);
    setKeyCapture(handleEditKey);
    expect(keyboardInput.getMove().x).toBe(0);
    setKeyCapture(null);
    key('ArrowLeft');
    expect(keyboardInput.getMove().x).toBe(-1);
    up('ArrowLeft');
  });
});
