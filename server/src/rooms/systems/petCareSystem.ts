/**
 * 업데이트 19-A: 반려동물 돌봄 — 간식 주기 · 이름 짓기 · 쓰다듬기 친밀도 (서버 권한).
 *
 * 클라가 보내는 것은 "이 간식을 줄래요"(PET_FEED {requestId, itemId}) · "이 이름으로"(PET_RENAME {kind, name}) 뿐이다.
 * 점수·좋아함·하루 한도·쿨다운은 서버가 정하고, 가방 차감·한도의 최종 판단은 DB(lf_pet_feed 등)가 한다.
 *
 *  - 돌봄은 내가 데리고 다니는 내 반려동물만 (반려동물 위치는 서버가 모르므로 PlayerState.pet 만 본다).
 *  - 간식: 데리고 다니는 반려동물 → 간식표 → 기절·앉기·낚시 아님 → 쿨다운 → 오늘 한도(메모리에서 알면 DB 를 부르지 않는다)
 *    → 같은 사람은 한 번에 하나 → DB. 성공하면 MY_PETS(친밀도 포함)·반응(PET_REACTION)·결과(PET_CARE_RESULT).
 *  - 쓰다듬기: 반응은 친밀도 단계에 따라 늘어난다 (VillageRoom 이 touchReactions 로 고른다). 친밀도 +1 은 하루 10점까지,
 *    오늘 한도가 찼다는 걸 알면 DB 를 부르지 않는다 (쓰다듬기마다 DB 를 쓰지 않는다).
 *  - 이름: 캐릭터 이름과 같은 규칙(validatePetName)으로 서버가 다시 검사한다. 이름은 다른 사람 화면에도 보인다.
 * 시각은 밖에서 넣는다 (테스트에서 시계 주입).
 */
import type { Client } from '@colyseus/core';
import {
  EVENT,
  PET_CARE_TEXT,
  PET_FEED_COOLDOWN_MS,
  PET_PLAY_COOLDOWN_MS,
  PET_PLAY_DAILY_MAX,
  PET_PLAY_GAIN,
  PET_RENAME_COOLDOWN_MS,
  PET_TOUCH_DAILY_MAX,
  PET_TOUCH_GAIN,
  PET_TREAT_DAILY_MAX,
  PET_TREAT_GAIN,
  affinityLevel,
  getCollectible,
  isPetKind,
  isPetTreatItem,
  petLevelUpMessage,
  petNotTreatMessage,
  petTouchReactions,
  petTreatMessage,
  treatTaste,
  validatePetName,
  BAD_NAME_TEXT,
  withJosa,
  type MyPets,
  type OwnedPet,
  type PetCareResultEvent,
  type PetFeedMessage,
  type PetPlayMessage,
  type PetKind,
  type PetReaction,
  type PetRenameMessage,
  type PlayerProgress,
} from '@little-forest/shared';
import { containsProfanity } from '../../safety/profanity';
import type { PetRepo } from '../../db/petRepo';
import type { PlayerState } from '../schema/VillageState';

export interface PetCareHost {
  repo: PetRepo;
  now(): number;
  /** 기절 중인지 (CombatSystem) */
  isFainted(sessionId: string): boolean;
  /** 마지막으로 읽거나 보낸 내 반려동물 / 알림 없이 기억 / 나에게 보내고 캐릭터에 표시 (PetSystem) */
  pets: {
    current(userId: string): MyPets | null;
    remember(userId: string, pets: MyPets): void;
    publish(userId: string, pets: MyPets): void;
  };
  sendProgress(userId: string, progress: PlayerProgress): void;
  /** 이 사람의 반려동물 반응을 같은 공간 사람들에게 */
  react(ownerSessionId: string, owner: PlayerState, reaction: PetReaction, seed?: number): void;
  /** 0..1 (테스트에서 고정값을 넣는다) */
  random(): number;
}

const ERRORS: Record<string, string> = {
  not_treat: PET_CARE_TEXT.notTreat,
  full: PET_CARE_TEXT.full,
  not_owned: '아직 함께하지 않는 반려동물이에요.',
  request_conflict: '이미 다른 요청에 쓴 id 예요. 다시 시도해 주세요.',
  bad_request: '요청이 올바르지 않아요.',
  bad_name: '이름에 쓸 수 없는 글자가 있어요.',
};

export class PetCareSystem {
  private lastFeed = new Map<string, number>();
  private lastRename = new Map<string, number>();
  private lastPlay = new Map<string, number>();
  /** DB 응답을 기다리는 사용자 (간식·이름) / 쓰다듬기 친밀도 */
  private pending = new Set<string>();
  private touching = new Set<string>();

  constructor(private host: PetCareHost) {}

  removeSession(sessionId: string): void {
    this.lastFeed.delete(sessionId);
    this.lastRename.delete(sessionId);
    this.lastPlay.delete(sessionId);
  }

  private find(userId: string, kind: PetKind): OwnedPet | undefined {
    return this.host.pets.current(userId)?.pets.find((p) => p.kind === kind);
  }

  /** 내 반려동물을 쓰다듬을 때 나올 수 있는 반응 (친밀도 단계에 따라 늘어난다. 모르면 기본 4개) */
  touchReactions(player: PlayerState): PetReaction[] {
    const kind = player.pet;
    const pet = isPetKind(kind) ? this.find(player.userId, kind) : undefined;
    return petTouchReactions(affinityLevel(pet?.affinity ?? 0));
  }

  async feed(client: Client, player: PlayerState, msg: PetFeedMessage): Promise<void> {
    const { host } = this;
    const sessionId = client.sessionId;
    const fail = (message: string) => client.send(EVENT.PET_CARE_RESULT, { ok: false, action: 'feed', message } satisfies PetCareResultEvent);

    const kind = player.pet;
    if (!isPetKind(kind)) return fail(PET_CARE_TEXT.noPet);
    const pet = this.find(player.userId, kind);
    if (!pet) return fail(PET_CARE_TEXT.noPet);
    const itemId = msg.itemId;
    if (!isPetTreatItem(itemId)) return fail(PET_CARE_TEXT.notTreat);
    const taste = treatTaste(kind, itemId);
    if (!taste) return fail(petNotTreatMessage(kind, pet.nickname));
    if (player.hp <= 0 || host.isFainted(sessionId)) return fail(PET_CARE_TEXT.fainted);
    if (player.furnitureAction || player.action === 'fishing' || player.action === 'fishBite') return fail(PET_CARE_TEXT.busy);
    const now = host.now();
    const last = this.lastFeed.get(sessionId);
    if (last !== undefined && now - last < PET_FEED_COOLDOWN_MS) return fail(PET_CARE_TEXT.cooldown);
    if (pet.treatsToday >= PET_TREAT_DAILY_MAX) return fail(PET_CARE_TEXT.full);
    const userId = player.userId;
    if (this.pending.has(userId)) return fail(PET_CARE_TEXT.pending);

    this.pending.add(userId);
    this.lastFeed.set(sessionId, now);
    let r: Awaited<ReturnType<PetRepo['feed']>>;
    try {
      r = await host.repo.feed(userId, msg.requestId, kind, itemId, PET_TREAT_GAIN[taste], PET_TREAT_DAILY_MAX);
    } catch (e) {
      console.error('[petCare] 간식 저장 실패', e);
      this.lastFeed.delete(sessionId);
      return fail(PET_CARE_TEXT.saveFailed);
    } finally {
      this.pending.delete(userId);
    }
    const item = getCollectible(itemId);
    if (!r.ok) {
      this.lastFeed.delete(sessionId);
      if (r.code === 'no_item') return fail(`가방에 ${withJosa(item?.name ?? itemId, '이/가')} 없어요.`);
      return fail(ERRORS[r.code] ?? '간식을 주지 못했어요.');
    }
    host.sendProgress(userId, r.progress);
    host.pets.publish(userId, r.pets);

    const done = r.pets.pets.find((p) => p.kind === kind);
    if (r.duplicate) {
      return void client.send(EVENT.PET_CARE_RESULT, { ok: true, action: 'feed', message: '벌써 줬어요. 😋', duplicate: true } satisfies PetCareResultEvent);
    }
    const before = affinityLevel(pet.affinity);
    const after = affinityLevel(done?.affinity ?? pet.affinity + r.gain);
    const levelUp = after > before ? after : undefined;
    // 단계가 오르는 순간에는 하트 샤워가 간식 반응을 대신한다 (한 번에 하나만 보여 주므로)
    if (player.connected) host.react(sessionId, player, levelUp ? 'shower' : taste === 'love' ? 'love' : 'eat');
    client.send(EVENT.PET_CARE_RESULT, {
      ok: true,
      action: 'feed',
      message: petTreatMessage(kind, done?.nickname ?? pet.nickname, item?.name ?? itemId, item?.emoji ?? '', taste, r.gain),
      ...(levelUp ? { levelUp } : {}),
    } satisfies PetCareResultEvent);
  }

  async rename(client: Client, player: PlayerState, msg: PetRenameMessage): Promise<void> {
    const { host } = this;
    const sessionId = client.sessionId;
    const fail = (message: string) => client.send(EVENT.PET_CARE_RESULT, { ok: false, action: 'rename', message } satisfies PetCareResultEvent);

    const kind = msg.kind;
    if (!isPetKind(kind)) return fail(ERRORS.bad_request);
    if (!this.find(player.userId, kind)) return fail(ERRORS.not_owned);
    const check = validatePetName(msg.name);
    if (!check.ok) return fail(check.reason);
    // 23-B: 이름은 다른 사람 화면에도 오래 남으니 쓸 수 없는 말이 있으면 거절 (아무것도 저장하지 않음)
    if (check.name && containsProfanity(check.name)) return fail(BAD_NAME_TEXT);
    const now = host.now();
    const last = this.lastRename.get(sessionId);
    if (last !== undefined && now - last < PET_RENAME_COOLDOWN_MS) return fail(PET_CARE_TEXT.renameCooldown);
    const userId = player.userId;
    if (this.pending.has(userId)) return fail(PET_CARE_TEXT.pending);

    this.pending.add(userId);
    this.lastRename.set(sessionId, now);
    let r: Awaited<ReturnType<PetRepo['rename']>>;
    try {
      r = await host.repo.rename(userId, kind, check.name);
    } catch (e) {
      console.error('[petCare] 이름 저장 실패', e);
      this.lastRename.delete(sessionId);
      return fail(PET_CARE_TEXT.saveFailed);
    } finally {
      this.pending.delete(userId);
    }
    if (!r.ok) {
      this.lastRename.delete(sessionId);
      return fail(ERRORS[r.code] ?? '이름을 바꾸지 못했어요.');
    }
    host.pets.publish(userId, r.pets);
    client.send(EVENT.PET_CARE_RESULT, {
      ok: true,
      action: 'rename',
      message: check.name ? `이름을 "${check.name}"(으)로 지었어요. 🐾` : '이름을 지웠어요.',
    } satisfies PetCareResultEvent);
  }

  /** 내 반려동물을 쓰다듬은 뒤: 친밀도 +1 (하루 PET_TOUCH_DAILY_MAX 점까지) */
  afterTouch(client: Client, player: PlayerState): Promise<void> {
    return this.earn(client, player, 'touch');
  }

  /**
   * 업데이트 19-B: 공놀이. 연출(반응 fetch + seed)은 한도와 상관없이 먼저 보내고 (한도가 차도 놀 수는 있다),
   * 친밀도 +2 는 하루 PET_PLAY_DAILY_MAX 점까지만 — 한도가 찼음을 알면 DB 를 부르지 않는다.
   */
  async play(client: Client, player: PlayerState, _msg: PetPlayMessage): Promise<void> {
    const { host } = this;
    const sessionId = client.sessionId;
    const fail = (message: string) => client.send(EVENT.PET_CARE_RESULT, { ok: false, action: 'play', message } satisfies PetCareResultEvent);
    const kind = player.pet;
    if (!isPetKind(kind) || !this.find(player.userId, kind)) return fail(PET_CARE_TEXT.noPet);
    if (player.hp <= 0 || host.isFainted(sessionId)) return fail(PET_CARE_TEXT.fainted);
    if (player.furnitureAction || player.action === 'fishing' || player.action === 'fishBite') return fail(PET_CARE_TEXT.busy);
    const now = host.now();
    const last = this.lastPlay.get(sessionId);
    if (last !== undefined && now - last < PET_PLAY_COOLDOWN_MS) return fail(PET_CARE_TEXT.playCooldown);
    this.lastPlay.set(sessionId, now);
    if (player.connected) host.react(sessionId, player, 'fetch', Math.floor(host.random() * 0x7fffffff));
    await this.earn(client, player, 'play');
  }

  /**
   * 쓰다듬기(touch)·공놀이(play) 친밀도. 응답을 기다리지 않는 부가 일이라 실패해도 놀이 자체는 이미 끝났다.
   * 오늘 한도가 찼음을 알면 DB 를 부르지 않는다.
   */
  private async earn(client: Client, player: PlayerState, how: 'touch' | 'play'): Promise<void> {
    const { host } = this;
    const kind = player.pet;
    if (!isPetKind(kind)) return;
    const userId = player.userId;
    const pet = this.find(userId, kind);
    const gain = how === 'touch' ? PET_TOUCH_GAIN : PET_PLAY_GAIN;
    const cap = how === 'touch' ? PET_TOUCH_DAILY_MAX : PET_PLAY_DAILY_MAX;
    const usedNow = pet ? (how === 'touch' ? pet.touchToday : pet.playsToday) : 0;
    const lockKey = `${userId}:${how}`;
    if (!pet || usedNow >= cap || this.touching.has(lockKey)) return;
    this.touching.add(lockKey);
    try {
      const r = await host.repo.touch(userId, kind, how, gain, cap);
      if (!r.ok) return;
      const all = host.pets.current(userId);
      if (!all) return;
      const next: MyPets = {
        ...all,
        pets: all.pets.map((p) => (p.kind === kind ? { ...p, affinity: r.affinity, ...(how === 'touch' ? { touchToday: r.used } : { playsToday: r.used }) } : p)),
      };
      if (r.gain <= 0) return host.pets.remember(userId, next); // 한도가 찼다 — 화면에 보낼 것이 없다
      host.pets.publish(userId, next);
      const before = affinityLevel(pet.affinity);
      const after = affinityLevel(r.affinity);
      if (after > before) {
        if (how === 'touch' && player.connected) host.react(client.sessionId, player, 'shower');
        client.send(EVENT.PET_CARE_RESULT, {
          ok: true,
          action: how,
          message: petLevelUpMessage(kind, pet.nickname, after),
          levelUp: after,
        } satisfies PetCareResultEvent);
      }
    } catch (e) {
      console.error('[petCare] 친밀도 저장 실패', e);
    } finally {
      this.touching.delete(lockKey);
    }
  }
}
