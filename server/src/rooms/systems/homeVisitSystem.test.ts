/** 개인 집 손님 기록 (4-7단계) — 손님 userId → 방문 기록 하나가 기준 */
import { describe, expect, it } from 'vitest';
import { HomeVisitSystem } from './homeVisitSystem';

let n = 0;
const visit = (owner: string, guest: string) => ({
  ownerUserId: owner,
  guestUserId: guest,
  guestSessionId: `s-${guest}`,
  guestName: `이름-${guest}`,
  ownerName: `주인-${owner}`,
  space: `home:${owner}`,
  enteredAt: ++n,
});

describe('HomeVisitSystem', () => {
  it('집별 손님 목록·수·주인 찾기', () => {
    const v = new HomeVisitSystem();
    v.add(visit('a', 'b'));
    v.add(visit('a', 'c'));
    v.add(visit('d', 'e'));
    expect(v.count('a')).toBe(2);
    expect(v.visitorsOf('a').map((x) => x.guestUserId)).toEqual(['b', 'c']);
    expect(v.ownerOf('e')).toBe('d');
    expect(v.ownerOf('a')).toBeUndefined();
    expect(v.size).toBe(3);
  });

  it('주인이 자기 집 손님이 될 수 없고, 한 사람은 한 집의 손님만', () => {
    const v = new HomeVisitSystem();
    expect(v.add(visit('a', 'a'))).toBeNull();
    expect(v.add(visit('a', 'b'))).not.toBeNull();
    expect(v.add(visit('d', 'b'))).toBeNull();
    expect(v.ownerOf('b')).toBe('a');
  });

  it('visitId 는 무작위 값이고, 다른 집의 visitId 로는 찾아지지 않는다', () => {
    const v = new HomeVisitSystem();
    const b = v.add(visit('a', 'b'))!;
    const e = v.add(visit('d', 'e'))!;
    expect(b.visitId).toMatch(/^[A-Za-z0-9_-]{24}$/);
    expect(b.visitId).not.toBe(e.visitId);
    expect(v.find('a', b.visitId)).toBe(b);
    expect(v.find('a', e.visitId)).toBeUndefined();
    expect(v.find('d', b.visitId)).toBeUndefined();
  });

  it('같은 무작위 값이 나와도 겹치지 않게 다시 뽑는다', () => {
    const ids = ['same', 'same', 'other'];
    const v = new HomeVisitSystem(() => ids.shift()!);
    expect(v.add(visit('a', 'b'))!.visitId).toBe('same');
    expect(v.add(visit('a', 'c'))!.visitId).toBe('other');
  });

  it('연결 바꾸기·지우기 (두 번 지워도 안전)·전체 정리', () => {
    const v = new HomeVisitSystem();
    v.add(visit('a', 'b'));
    expect(v.rebind('b', 'new-session')!.guestSessionId).toBe('new-session');
    expect(v.rebind('zzz', 'x')).toBeUndefined();
    expect(v.remove('b')!.guestUserId).toBe('b');
    expect(v.remove('b')).toBeUndefined();
    v.add(visit('a', 'c'));
    v.clear();
    expect(v.size).toBe(0);
  });
});
