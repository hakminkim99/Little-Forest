/**
 * 손님용 실내 (개인 집 4-7단계) — 남의 집 배치는 내 집 정보(homeStore)와 따로 등록되고,
 * 내 집 편집 권한·보관함과 섞이지 않는다.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { findFurnitureSpot, getHouseInterior, homeSpaceId, type MyHome, type VisitHomeEvent } from '@little-forest/shared';

vi.mock('../progress/progressStore', () => ({ useProgressStore: { getState: () => ({ settings: { mutedUserIds: [] } }) } }));
import { interiorPlaceName, useGuestHomeStore } from './guestHomeStore';
import { useHomeStore } from './homeStore';
import { useNetworkStore } from './networkStore';
import { inOwnHome } from '../game/homeEdit/homeEditStore';
import { furnitureTarget, parseFurnitureTarget } from '../game/interaction/furnitureTargets';

const MY_HOME: MyHome = {
  homeId: '33333333-3333-4333-8333-333333333333',
  template: 'cozy-basic',
  templateVersion: 1,
  name: null,
  revision: 3,
  furniture: [{ id: '44444444-4444-4444-8444-444444444444', kind: 'bed', x: -4.2, z: -3, rotY: 0, variant: null }],
};
const FRIEND_SPACE = homeSpaceId('55555555-5555-4555-8555-555555555555');
const SOFA = { id: '66666666-6666-4666-8666-666666666666', kind: 'sofa' as const, x: 0, z: -3.4, rotY: 0, variant: null };
const CHAIR = { id: '77777777-7777-4777-8777-777777777777', kind: 'chair' as const, x: 2.6, z: -1, rotY: 0, variant: null };
const visit = (furniture = [SOFA]): VisitHomeEvent => ({ space: FRIEND_SPACE, ownerName: '친구', template: 'cozy-basic', furniture });
const g = () => useGuestHomeStore.getState();

beforeEach(() => {
  g().reset();
  useHomeStore.getState().reset();
  useNetworkStore.setState({ selfSpace: '' });
});

describe('VISIT_HOME', () => {
  it('받은 배치로 실내를 만들어 등록한다 (공간 id 로 찾는다)', () => {
    expect(g().receiveVisit(visit())).toBe(true);
    expect(g()).toMatchObject({ space: FRIEND_SPACE, ownerName: '친구' });
    const interior = getHouseInterior(FRIEND_SPACE)!;
    expect(interior).not.toBeNull();
    expect(interior.furniture.map((f) => f.id)).toEqual([SOFA.id]);
    // 저장하지 않는 것: 주인 userId·보관함·revision·편집 권한
    expect(Object.keys(g()).sort()).not.toEqual(expect.arrayContaining(['storage']));
    expect(g()).not.toHaveProperty('storage');
    expect(g()).not.toHaveProperty('ownerUserId');
    expect(g()).not.toHaveProperty('revision');
  });

  it('이상한 배치·공간 id 는 받지 않는다', () => {
    expect(g().receiveVisit({ ...visit(), space: 'house-sky' })).toBe(false);
    expect(g().receiveVisit({ ...visit(), furniture: 'x' } as unknown as VisitHomeEvent)).toBe(false);
    expect(g().receiveVisit({ ...visit(), furniture: [SOFA, SOFA] })).toBe(false);
    expect(g().space).toBe('');
  });
});

describe('HOME_LAYOUT_UPDATE', () => {
  it('지금 놀러 간 집의 배치만 바꾸고, 바뀔 때마다 화면용 번호가 올라간다', () => {
    g().receiveVisit(visit());
    const before = g().interior!;
    expect(g().receiveLayout({ space: FRIEND_SPACE, template: 'cozy-basic', furniture: [SOFA, CHAIR] })).toBe(true);
    const after = g().interior!;
    expect(after).not.toBe(before);
    expect((after.revision ?? 0) > (before.revision ?? 0)).toBe(true);
    expect(getHouseInterior(FRIEND_SPACE)!.furniture.map((f) => f.id)).toEqual([SOFA.id, CHAIR.id]);
    // 다른 집의 배치는 무시
    expect(g().receiveLayout({ space: homeSpaceId(MY_HOME.homeId), template: 'cozy-basic', furniture: [] })).toBe(false);
    expect(getHouseInterior(FRIEND_SPACE)!.furniture).toHaveLength(2);
  });
});

describe('방문 끝', () => {
  it('HOME_VISIT_ENDED: 상태와 실내 등록을 정리한다 (다른 공간의 끝 알림은 무시)', () => {
    g().receiveVisit(visit());
    g().end(homeSpaceId(MY_HOME.homeId));
    expect(g().space).toBe(FRIEND_SPACE);
    g().end(FRIEND_SPACE);
    expect(g().space).toBe('');
    expect(g().interior).toBeNull();
    expect(getHouseInterior(FRIEND_SPACE)).toBeNull();
  });

  it('방어: 끝 알림이 없어도 내 공간이 그 집에서 벗어나면 정리. 그 집으로 "들어오는" 변화는 그대로 둔다', () => {
    g().receiveVisit(visit());
    g().onSpaceChange('', FRIEND_SPACE);
    expect(g().space).toBe(FRIEND_SPACE);
    g().onSpaceChange(FRIEND_SPACE, '');
    expect(g().space).toBe('');
    expect(getHouseInterior(FRIEND_SPACE)).toBeNull();
  });
});

describe('내 집 정보와 섞이지 않는다', () => {
  it('남의 집에 있을 때 내 집 배치가 그 공간에 쓰이지 않고, 편집 권한(inOwnHome)도 없다. 방문이 끝나도 내 집 정보는 그대로', () => {
    useHomeStore.getState().receive({ ok: true, created: false, home: MY_HOME, storage: [{ kind: 'chair', quantity: 2 }] });
    const mySpace = homeSpaceId(MY_HOME.homeId);
    g().receiveVisit(visit());
    useNetworkStore.setState({ selfSpace: FRIEND_SPACE });
    expect(getHouseInterior(FRIEND_SPACE)!.furniture.map((f) => f.id)).toEqual([SOFA.id]);
    expect(getHouseInterior(mySpace)!.furniture.map((f) => f.id)).toEqual([MY_HOME.furniture[0].id]);
    expect(inOwnHome()).toBe(false);
    g().end(FRIEND_SPACE);
    expect(useHomeStore.getState().home).toEqual(MY_HOME);
    expect(useHomeStore.getState().storage).toEqual([{ kind: 'chair', quantity: 2 }]);
    expect(getHouseInterior(mySpace)).not.toBeNull();
    // 내 집에 돌아오면 그때는 편집할 수 있다
    useNetworkStore.setState({ selfSpace: mySpace });
    expect(inOwnHome()).toBe(true);
  });

  it('손님도 그 집 가구에 앉기·눕기 대상을 얻는다 (서버가 다시 확인)', () => {
    g().receiveVisit(visit([SOFA]));
    const stand = findFurnitureSpot(FRIEND_SPACE, SOFA.id, 0)!.stand;
    const near = furnitureTarget(FRIEND_SPACE, stand.x, stand.z, []);
    expect(near).not.toBeNull();
    const parsed = parseFurnitureTarget(near!.target.id);
    expect(parsed).toMatchObject({ kind: 'use', furnitureId: SOFA.id });
  });
});

describe('주인의 손님 목록 (HOME_VISITORS)', () => {
  it('방문 식별자·이름만 저장하고, 이상한 값은 버린다', () => {
    useHomeStore.getState().receiveVisitors({
      visitors: [{ visitorId: 'abc', name: '손님' }, { visitorId: 3, name: 'x' } as unknown as { visitorId: string; name: string }],
    });
    expect(useHomeStore.getState().visitors).toEqual([{ visitorId: 'abc', name: '손님' }]);
    useHomeStore.getState().reset();
    expect(useHomeStore.getState().visitors).toEqual([]);
  });
});

describe('장소 이름', () => {
  it('놀러 간 집은 "○○ 님의 집", 내 집·공용 집은 원래 이름 그대로', () => {
    expect(interiorPlaceName(FRIEND_SPACE, '내 집')).toBe('내 집');
    g().receiveVisit(visit());
    expect(interiorPlaceName(FRIEND_SPACE, '내 집')).toBe('친구 님의 집');
    expect(interiorPlaceName(homeSpaceId(MY_HOME.homeId), '내 집')).toBe('내 집');
    expect(interiorPlaceName('house-sky', '하늘 집')).toBe('하늘 집');
    g().end(FRIEND_SPACE);
    expect(interiorPlaceName(FRIEND_SPACE, '내 집')).toBe('내 집');
  });
});
