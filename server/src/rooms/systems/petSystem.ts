/**
 * 업데이트 6-1A: 내 반려동물 — 목록 보내기·데리고 다닐 반려동물 고르기 (서버 권한).
 *
 * - 누구의 반려동물인지는 입장 때 인증된 사용자(player.userId)로 정한다. 메시지에서는 종류(또는 null)만 읽는다.
 * - 가진 반려동물만 고를 수 있는지는 DB(lf_set_active_pet)가 확인한다.
 * - 같은 사용자의 고르기는 한 번에 하나씩 (DB 응답을 기다리는 동안 온 요청은 거절).
 * - 바뀐 목록은 그 사람의 모든 창에 MY_PETS 로 (다른 사람에게는 보내지 않는다).
 * - 반려동물 사기는 상점 거래라 shopSystem.buyPet 에 있다.
 */
import type { Client } from '@colyseus/core';
import { EVENT, isPetKind, type MyPets, type MyPetsEvent, type PetKind, type PetResultEvent } from '@little-forest/shared';
import type { PetRepo } from '../../db/petRepo';
import type { PlayerState } from '../schema/VillageState';

export interface PetHost {
  villageId: string;
  repo: PetRepo;
  /** 같은 사용자의 모든 창에 보내기 */
  sendToUser: (userId: string, type: string, payload: unknown) => void;
  /**
   * 업데이트 6-1B: 그 사람(모든 창)의 캐릭터에 데리고 다니는 반려동물을 표시 (모두에게 동기화).
   * 업데이트 19-A: 그 반려동물의 이름도 함께 ('' = 이름 없음)
   */
  showPet: (userId: string, kind: PetKind | null, name: string) => void;
}

const ERRORS: Record<string, string> = {
  not_owned: '아직 함께하지 않는 반려동물이에요.',
  no_progress: '캐릭터 정보를 불러오지 못했어요.',
  bad_request: '요청이 올바르지 않아요.',
};

export class PetSystem {
  private pending = new Set<string>();
  /** 업데이트 19-A: 사용자별로 마지막에 보낸 내 반려동물 (돌봄 시스템이 한도·친밀도를 읽는다) */
  private latest = new Map<string, MyPets>();

  constructor(private host: PetHost) {}

  /** 마지막으로 읽거나 보낸 내 반려동물 (아직 모르면 null) */
  current(userId: string): MyPets | null {
    return this.latest.get(userId) ?? null;
  }

  /** 알림 없이 기억만 바꾼다 (오늘 한도가 찼음을 알게 됐을 때 등 — 화면에 보낼 것이 없다) */
  remember(userId: string, pets: MyPets): void {
    this.latest.set(userId, pets);
  }

  private show(userId: string, pets: MyPets): void {
    const active = pets.activePet ? pets.pets.find((p) => p.kind === pets.activePet) : undefined;
    this.host.showPet(userId, pets.activePet, active?.nickname ?? '');
  }

  /** 입장·재접속 때: DB 에서 읽은 내 반려동물을 이 연결에. 읽은 값을 돌려준다 (못 읽으면 null) */
  async sendState(client: Client, userId: string): Promise<MyPets | null> {
    try {
      const pets = await this.host.repo.myPets(userId);
      this.latest.set(userId, pets);
      client.send(EVENT.MY_PETS, pets satisfies MyPetsEvent);
      this.show(userId, pets);
      return pets;
    } catch (e) {
      console.error(`[village ${this.host.villageId}] 반려동물 읽기 실패:`, e);
      return null;
    }
  }

  /** 사거나 바뀐 뒤: 그 사람의 모든 창에 */
  publish(userId: string, pets: MyPets): void {
    this.latest.set(userId, pets);
    this.host.sendToUser(userId, EVENT.MY_PETS, pets satisfies MyPetsEvent);
    this.show(userId, pets);
  }

  async setActive(client: Client, player: PlayerState, kind: unknown): Promise<void> {
    const fail = (message: string) => client.send(EVENT.PET_RESULT, { ok: false, message } satisfies PetResultEvent);
    if (kind !== null && !isPetKind(kind)) return fail(ERRORS.bad_request);
    const userId = player.userId;
    if (this.pending.has(userId)) return fail('앞의 요청을 처리하는 중이에요.');
    this.pending.add(userId);
    try {
      const r = await this.host.repo.setActive(userId, kind);
      if (!r.ok) return fail(ERRORS[r.code] ?? '반려동물을 바꾸지 못했어요.');
      this.publish(userId, r.pets);
    } catch (e) {
      console.error(`[village ${this.host.villageId}] 반려동물 고르기 저장 실패:`, e);
      fail('저장하지 못했어요. 잠시 후 다시 해 주세요.');
    } finally {
      this.pending.delete(userId);
    }
  }
}
