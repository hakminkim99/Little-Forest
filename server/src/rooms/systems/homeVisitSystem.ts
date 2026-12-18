/**
 * 개인 집 손님 기록 (개인 집 시스템 4-7단계) — 서버 메모리에만. DB·방 상태(schema)에는 넣지 않는다.
 *
 * 한 곳이 기준: "손님 userId → 방문 기록" 맵 하나. 집별 목록·손님 수·주인 찾기는 모두 이 맵에서 계산한다.
 * - 들어가기 전 마을 위치·방향은 여기 두지 않는다: 공용 집·내 집과 똑같이 HouseSystem 이 userId 로 보관한다
 *   (같은 값을 두 곳에 두지 않기 위해). 나갈 때·저장할 때 HouseSystem.villagePose 가 그 값을 쓴다.
 * - visitId: 방문마다 새로 만든 무작위 값 (node:crypto). 주인에게 손님 목록을 줄 때 사용자 id 대신 쓴다.
 * - 한 사용자는 한 집의 손님만 될 수 있고(맵 키가 손님 userId), 주인과 손님은 같은 사람일 수 없다.
 */
import { randomBytes } from 'node:crypto';

export interface HomeVisit {
  visitId: string;
  /** 집 주인 (인증된 userId) */
  ownerUserId: string;
  /** 손님 (인증된 userId) */
  guestUserId: string;
  /** 손님의 지금 연결 (다른 창으로 넘어가면 바뀐다) */
  guestSessionId: string;
  guestName: string;
  /** 손님 화면에 보여 줄 집 주인 이름 */
  ownerName: string;
  /** 그 집의 공간 id (home:<id>) */
  space: string;
  enteredAt: number;
}

export class HomeVisitSystem {
  private byGuest = new Map<string, HomeVisit>();

  /** 손님이 들어오거나 나갈 때마다 (방문 놀이가 둘뿐인지 바로 다시 확인하는 데 쓴다). 없어도 된다 */
  onChange: (() => void) | null = null;

  constructor(private newId: () => string = () => randomBytes(18).toString('base64url')) {}

  /** 손님으로 등록. 주인 = 손님이거나 이미 어느 집의 손님이면 null */
  add(v: Omit<HomeVisit, 'visitId'>): HomeVisit | null {
    if (v.ownerUserId === v.guestUserId || this.byGuest.has(v.guestUserId)) return null;
    let visitId = this.newId();
    while ([...this.byGuest.values()].some((x) => x.visitId === visitId)) visitId = this.newId();
    const visit: HomeVisit = { ...v, visitId };
    this.byGuest.set(v.guestUserId, visit);
    this.onChange?.();
    return visit;
  }

  /** 이 사용자의 방문 기록 (손님이 아니면 undefined) */
  get(guestUserId: string): HomeVisit | undefined {
    return this.byGuest.get(guestUserId);
  }

  /** 이 손님이 놀러 간 집의 주인 */
  ownerOf(guestUserId: string): string | undefined {
    return this.byGuest.get(guestUserId)?.ownerUserId;
  }

  /** 이 집의 손님들 (들어온 순서) */
  visitorsOf(ownerUserId: string): HomeVisit[] {
    return [...this.byGuest.values()].filter((v) => v.ownerUserId === ownerUserId);
  }

  count(ownerUserId: string): number {
    return this.visitorsOf(ownerUserId).length;
  }

  /** 이 집의 이 방문 (다른 집의 visitId 로는 찾아지지 않는다) */
  find(ownerUserId: string, visitId: string): HomeVisit | undefined {
    return this.visitorsOf(ownerUserId).find((v) => v.visitId === visitId);
  }

  /** 같은 손님이 다른 창으로 넘어갔을 때: 새 연결로 바꾼다 */
  rebind(guestUserId: string, sessionId: string): HomeVisit | undefined {
    const v = this.byGuest.get(guestUserId);
    if (v) v.guestSessionId = sessionId;
    return v;
  }

  /** 방문 기록 지우기. 지운 기록 (없었으면 undefined — 두 번 지워도 안전) */
  remove(guestUserId: string): HomeVisit | undefined {
    const v = this.byGuest.get(guestUserId);
    this.byGuest.delete(guestUserId);
    if (v) this.onChange?.();
    return v;
  }

  get size(): number {
    return this.byGuest.size;
  }

  clear(): void {
    this.byGuest.clear();
  }
}
