/**
 * 업데이트 19-B: 반려동물 보물 찾기 (서버 권한).
 *
 * 반려동물 위치는 서버가 모른다 → "주인이 마을 야외에서 걸은 거리"로 판정한다. 80 걸을 때마다 확률로 발견하고,
 * 주인 앞쪽 약 1.8 에 보물 자리 하나를 만든다 (한 사람에 하나). 주인에게만 PET_TREASURE, 같은 공간에는 PET_REACTION dig.
 * 줍기(PET_TREASURE_CLAIM {requestId, spotId}): 내 자리인지·만료·같은 공간·거리를 서버가 확인하고, 보상은 서버가
 * 보상표(rollTreasure)에서 뽑는다 — 클라가 보낸 보상·좌표는 읽지 않는다. 한도·지급·친밀도는 DB(lf_pet_treasure).
 * 못 주운 것은 벌칙 없이 조용히 사라지고, 하루 줍기 한도는 주운 순간에만 깎인다.
 * 시각·난수는 밖에서 넣는다 (테스트에서 고정값).
 */
import { randomUUID } from 'node:crypto';
import type { Client } from '@colyseus/core';
import {
  EVENT,
  PET_CARE_TEXT,
  PET_TREASURE_GAIN,
  TREASURE_CLAIM_RANGE,
  TREASURE_DISCOVERY_SLACK,
  TREASURE_LIFETIME_MS,
  TREASURE_SPOT_FORWARD,
  TREASURE_TEXT,
  TREASURE_WALK_DISTANCE,
  affinityLevel,
  dailyKey,
  isPetKind,
  petTreasureMessage,
  rollTreasure,
  treasureChance,
  treasureDailyCap,
  type MyPets,
  type PetCareResultEvent,
  type PetKind,
  type PetReaction,
  type PetTreasureClaimMessage,
  type PetTreasureEvent,
  type PlayerProgress,
} from '@little-forest/shared';
import type { PetRepo } from '../../db/petRepo';
import type { PlayerState } from '../schema/VillageState';

export interface PetTreasureHost {
  repo: PetRepo;
  now(): number;
  random(): number;
  isFainted(sessionId: string): boolean;
  pets: {
    current(userId: string): MyPets | null;
    publish(userId: string, pets: MyPets): void;
  };
  sendProgress(userId: string, progress: PlayerProgress): void;
  /** 이 연결에만 보내기 */
  sendTo(sessionId: string, type: string, payload: unknown): void;
  /** 마을 벽·장식물 밖으로 밀어낸 자리 */
  resolveSpot(x: number, z: number): { x: number; z: number };
  react(ownerSessionId: string, owner: PlayerState, reaction: PetReaction): void;
}

interface Spot {
  id: string;
  kind: PetKind;
  x: number;
  z: number;
  expiresAt: number;
}

interface WalkState {
  walked: number;
  spot: Spot | null;
}

/** 서버 틱 한 번에 이만큼 넘게 움직였으면 순간이동 등이라 걸은 거리로 세지 않는다 */
const MAX_STEP = 3;
/** 줍는 거리 서버 여유 (화면과 서버 위치가 조금 어긋날 수 있다) */
const CLAIM_SLACK = 0.8;

const ERRORS: Record<string, string> = {
  not_owned: '아직 함께하지 않는 반려동물이에요.',
  request_conflict: '이미 다른 요청에 쓴 id 예요. 다시 시도해 주세요.',
  bad_request: '요청이 올바르지 않아요.',
  bad_reward: '보물을 확인하지 못했어요.',
};

export class PetTreasureSystem {
  private walk = new Map<string, WalkState>();
  /** 오늘 발견한 횟수 (사용자:종류) — 발견만 하고 못 주운 것까지 센다. 날짜가 바뀌면 비운다 */
  private found = new Map<string, number>();
  private day = '';
  private rolled = false;
  private pending = new Set<string>();

  constructor(private host: PetTreasureHost) {}

  removeSession(sessionId: string): void {
    this.walk.delete(sessionId);
  }

  /** 지금 이 연결의 보물 자리 (테스트·진단용) */
  spotOf(sessionId: string): Readonly<Spot> | null {
    return this.walk.get(sessionId)?.spot ?? null;
  }

  private state(sessionId: string): WalkState {
    let st = this.walk.get(sessionId);
    if (!st) this.walk.set(sessionId, (st = { walked: 0, spot: null }));
    return st;
  }

  private rollDay(now: number): void {
    const key = dailyKey(now);
    if (key === this.day) return;
    if (this.day) this.rolled = true; // 날짜가 바뀐 뒤에는 읽어 둔 "오늘" 값이 어제 것일 수 있어 0 부터 센다
    this.day = key;
    this.found.clear();
  }

  /** 서버 틱마다: 이번 틱에 주인이 움직인 만큼 (dx, dz) */
  onTick(sessionId: string, player: PlayerState, dx: number, dz: number): void {
    const { host } = this;
    const now = host.now();
    const st = this.walk.get(sessionId);
    if (st?.spot && now >= st.spot.expiresAt) st.spot = null; // 조용히 사라진다
    const kind = player.pet;
    if (!isPetKind(kind) || player.space !== '' || player.hp <= 0 || !player.connected) return;
    const d = Math.hypot(dx, dz);
    if (d <= 0 || d > MAX_STEP) return;
    const s = st ?? this.state(sessionId);
    s.walked += d;
    if (s.walked < TREASURE_WALK_DISTANCE) return;
    s.walked %= TREASURE_WALK_DISTANCE;
    this.discover(sessionId, player, kind, s, now);
  }

  private discover(sessionId: string, player: PlayerState, kind: PetKind, s: WalkState, now: number): void {
    const { host } = this;
    if (s.spot) return; // 한 사람에 하나만
    const pet = host.pets.current(player.userId)?.pets.find((p) => p.kind === kind);
    if (!pet) return;
    this.rollDay(now);
    const level = affinityLevel(pet.affinity);
    const cap = treasureDailyCap(level);
    const key = `${player.userId}:${kind}`;
    const seeded = this.found.get(key) ?? (this.rolled ? 0 : pet.digsToday);
    if (seeded >= cap + TREASURE_DISCOVERY_SLACK) return;
    if (host.random() >= treasureChance(level)) return;
    this.found.set(key, seeded + 1);
    const ahead = host.resolveSpot(player.x + Math.sin(player.rotY) * TREASURE_SPOT_FORWARD, player.z + Math.cos(player.rotY) * TREASURE_SPOT_FORWARD);
    // 벽에 밀려 너무 멀어졌으면 발밑에
    const near = Math.hypot(ahead.x - player.x, ahead.z - player.z) <= TREASURE_CLAIM_RANGE - 0.3 ? ahead : { x: player.x, z: player.z };
    const spot: Spot = { id: randomUUID(), kind, x: near.x, z: near.z, expiresAt: now + TREASURE_LIFETIME_MS };
    s.spot = spot;
    host.react(sessionId, player, 'dig');
    host.sendTo(sessionId, EVENT.PET_TREASURE, { spotId: spot.id, x: spot.x, z: spot.z, expiresAt: spot.expiresAt } satisfies PetTreasureEvent);
  }

  async claim(client: Client, player: PlayerState, msg: PetTreasureClaimMessage): Promise<void> {
    const { host } = this;
    const sessionId = client.sessionId;
    const fail = (message: string) => client.send(EVENT.PET_CARE_RESULT, { ok: false, action: 'treasure', message } satisfies PetCareResultEvent);
    const st = this.walk.get(sessionId);
    const spot = st?.spot;
    const now = host.now();
    if (!st || !spot || spot.id !== msg.spotId) return fail(TREASURE_TEXT.gone);
    if (now >= spot.expiresAt) {
      st.spot = null;
      return fail(TREASURE_TEXT.gone);
    }
    const kind = player.pet;
    if (!isPetKind(kind) || kind !== spot.kind) return fail(PET_CARE_TEXT.noPet);
    const pet = host.pets.current(player.userId)?.pets.find((p) => p.kind === kind);
    if (!pet) return fail(PET_CARE_TEXT.noPet);
    if (player.space !== '') return fail(TREASURE_TEXT.far);
    if (Math.hypot(player.x - spot.x, player.z - spot.z) > TREASURE_CLAIM_RANGE + CLAIM_SLACK) return fail(TREASURE_TEXT.far);
    if (player.hp <= 0 || host.isFainted(sessionId)) return fail(PET_CARE_TEXT.fainted);
    if (player.furnitureAction || player.action === 'fishing' || player.action === 'fishBite') return fail(TREASURE_TEXT.busy);
    const userId = player.userId;
    if (this.pending.has(userId)) return fail(PET_CARE_TEXT.pending);

    // 보상은 서버가 표에서 뽑는다. 같은 요청이 다시 오면 DB 가 앞 결과(보상)를 돌려준다
    const reward = rollTreasure(() => host.random());
    const before = affinityLevel(pet.affinity);
    this.pending.add(userId);
    let r: Awaited<ReturnType<PetRepo['treasure']>>;
    try {
      r = await host.repo.treasure(userId, msg.requestId, kind, reward, treasureDailyCap(before), PET_TREASURE_GAIN);
    } catch (e) {
      console.error('[petTreasure] 보물 저장 실패', e);
      return fail(PET_CARE_TEXT.saveFailed);
    } finally {
      this.pending.delete(userId);
    }
    if (!r.ok) {
      if (r.code === 'full') {
        if (st.spot?.id === spot.id) st.spot = null;
        return fail(TREASURE_TEXT.full);
      }
      return fail(ERRORS[r.code] ?? '보물을 줍지 못했어요.');
    }
    if (st.spot?.id === spot.id) st.spot = null;
    host.sendProgress(userId, r.progress);
    host.pets.publish(userId, r.pets);
    const done = r.pets.pets.find((p) => p.kind === kind);
    if (r.duplicate) {
      return void client.send(EVENT.PET_CARE_RESULT, { ok: true, action: 'treasure', message: '벌써 주웠어요. ✨', duplicate: true } satisfies PetCareResultEvent);
    }
    const after = affinityLevel(done?.affinity ?? pet.affinity + r.gain);
    client.send(EVENT.PET_CARE_RESULT, {
      ok: true,
      action: 'treasure',
      message: petTreasureMessage(kind, done?.nickname ?? pet.nickname, r.reward),
      ...(after > before ? { levelUp: after } : {}),
    } satisfies PetCareResultEvent);
    if (after > before) {
      if (player.connected) host.react(sessionId, player, 'shower');
    }
  }
}
