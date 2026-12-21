/**
 * 모험의 숲 전투 (업데이트 8-3B).
 *
 * 클라가 보내는 것은 "공격할래요"(ATTACK) / "회오리 베기를 쓸래요"(SKILL) 뿐이다. 나머지는 모두 서버가 정한다.
 *  - 확인: 모험의 숲 안 → 기절(HP 0) 아님 → 앉거나 누워 있지 않음 → 쿨다운 → (기술) MP
 *  - 대상: 서버가 아는 내 위치·방향과 몬스터 위치로 attackTargets (shared/data/combat.ts)
 *  - 데미지: damageRoll (서버 난수). 결과는 같은 공간 모두에게 COMBAT_HIT (빗나가도 → 휘두르는 모습)
 *  - 몬스터를 잡으면 그 몬스터를 한 번이라도 때린 사람 **모두에게 각자** 보상 (사람마다 사건 id 하나 → DB 가 한 번만 지급)
 *  - 몬스터가 때리면 incomingDamage 만큼 HP 가 줄고 같은 공간 모두에게 PLAYER_HURT. HP 0 = 기절
 *    → FAINT.reviveDelayMs 뒤 마을 분수 옆에서 HP·MP 50% 로 깨어난다 (아이템·동전은 잃지 않는다)
 *  - 마을(집·광산 포함)에 있으면 REGEN.intervalMs 마다 최대치의 3% 회복. 모험의 숲 안에서는 자동 회복 없음.
 *
 * 업데이트 17: 보스(숲지기 고목왕)를 잡으면 때린 사람 모두에게 bossReward (한 사람당 하루 한 번 — DB 가 막는다).
 *   BOSS_TOGETHER_MIN 명 이상이 때렸으면 함께 보너스. 보스의 땅 쿵은 bossSlam 이 둘레 모두에게 데미지를 준다.
 *
 * 업데이트 23-C: 수정 동굴도 싸우는 공간이다 (isBattleSpace). 이벤트는 그 사람·그 몬스터가 있는 공간으로만 보낸다.
 *   보스는 보스 표(BOSSES)로 — 고목왕은 예전과 똑같고, 수정 골렘왕은 수정 비(원 여러 개)와 큰 보상·처음 칭호.
 *
 * 능력치(공격력·최대 HP·방어력)는 장비 등급(PlayerState.weaponTier/armorTier, 업데이트 8-3C)으로 combatStatsFor 가 계산한다.
 *
 * HP·MP 는 DB 에 저장하지 않는다 (방 상태에만 있다). 다시 접속하면 가득 찬다 —
 * 기절해도 잃는 것이 없으니(벌칙 없음) 기절 직후 재접속으로 피해도 상관없다.
 * 시각(now)·난수(random)는 밖에서 넣는다 (테스트에서 시계 주입).
 */
import { randomUUID } from 'node:crypto';
import type { Client } from '@colyseus/core';
import {
  ADVENTURE_SPACE,
  BASIC_ATTACK,
  BOSSES,
  BOSS_TOGETHER_MIN,
  CAVE_TITLE_MESSAGE,
  bossAlreadyMessageFor,
  bossById,
  bossDayKey,
  bossRewardFor,
  bossRewardMessageFor,
  COMBAT_FAINTED_MESSAGE,
  COMBAT_OUTSIDE_MESSAGE,
  COMBAT_SEATED_MESSAGE,
  EVENT,
  FAINT,
  FAINT_MESSAGE,
  MONSTERS,
  MP_SHORT_MESSAGE,
  REGEN,
  WHIRL,
  attackTargets,
  whirlRadiusFor,
  combatStatsFor,
  damageRoll,
  incomingDamage,
  isBattleSpace,
  isBossKind,
  monsterGoneMessage,
  monsterReward,
  regenTick,
  reviveValue,
  type BossNoticeEvent,
  type BossSlamEvent,
  type CombatHitEvent,
  type CombatMove,
  type FaintEvent,
  type MonsterKind,
  type MonsterRewardEvent,
  type PlayerHurtEvent,
  type PlayerProgress,
  type QuestStateEvent,
  type RejectedEvent,
} from '@little-forest/shared';
import type { MonsterRepo } from '../../db/monsterRepo';
import type { PlayerState } from '../schema/VillageState';
import type { MonsterSystem, SkillCircle } from './monsterSystem';

/** 보상 저장이 실패하면 같은 사건 id 로 한 번 더 (DB 가 중복을 막는다) */
const REWARD_RETRY_MS = 1500;

export interface CombatHost {
  villageId: string;
  /** 업데이트 20-B: 숫돌 같은 효과로 이 사람의 공격이 얼마나 센지 (기본 1). 없으면 1 — 데미지 배율에만 곱한다 */
  attackMultiplier?: (sessionId: string) => number;
  /** 없으면 보상을 주지 않는다 (DB 가 없는 테스트 등) */
  repo: MonsterRepo | null;
  monsters: MonsterSystem;
  now(): number;
  random(): number;
  /** 연결된 플레이어 (sessionId → 상태) */
  players(): Iterable<[string, PlayerState]>;
  /** 이 공간에 있는 사람 모두에게 */
  sendToSpace(space: string, type: string, payload: unknown): void;
  sendToSession(sessionId: string, type: string, payload: unknown): void;
  sendToUser(userId: string, type: string, payload: unknown): void;
  sendProgress(userId: string, progress: PlayerProgress): void;
  /** 업데이트 8-2: 퀘스트 사건(채집·판매·낚시·소원·사냥)이 저장된 뒤 — 오늘의 부탁 상태를 다시 보낼지 정한다 */
  afterTrackedEvent?(userId: string): void;
  /** 기절에서 깨어남: 마을 분수 옆으로 옮기기 (방이 위치·보이는 목록을 정리한다) */
  revive(sessionId: string, player: PlayerState): void;
  /** 기절한 순간: 하던 일·이동 정리 */
  fainted(sessionId: string, player: PlayerState): void;
  /** 업데이트 23-C: 보스를 처음 잡아 칭호를 받았을 때 (이름표·도감 상태를 다시 보낸다) */
  titleGranted?(userId: string): void;
  /** 보상 지급을 나중에 다시 시도 (방 시계) */
  setTimeout(fn: () => void, ms: number): void;
}

export class CombatSystem {
  /** sessionId → 기술별 마지막 사용 시각 */
  private lastUse = new Map<string, Partial<Record<CombatMove, number>>>();
  /** sessionId → 깨어날 시각 */
  private faintUntil = new Map<string, number>();
  /** 몬스터 id → 이번 생애에 때린 사람 userId */
  private hitters = new Map<string, Set<string>>();
  /** userId → 보상 저장 순서 (한 사람의 보상은 차례로) */
  private rewardQueue = new Map<string, Promise<void>>();
  private nextRegenAt = 0;

  constructor(private host: CombatHost) {}

  /** 새로 들어온 캐릭터: 가득 찬 HP·MP (장비 등급은 이미 넣어 둔 값) */
  initPlayer(player: PlayerState): void {
    const s = combatStatsFor(player.weaponTier, player.armorTier, player.weaponPlus);
    player.maxHp = s.maxHp;
    player.hp = s.maxHp;
    player.maxMp = s.maxMp;
    player.mp = s.maxMp;
  }

  /**
   * 업데이트 8-3C: 장비가 바뀜 → 최대 HP 다시 계산. 늘어난 만큼 지금 HP 도 더한다 (기절 중이면 0 그대로).
   * 줄어드는 일은 없지만(업그레이드만 있음) 혹시 줄면 최대치에 맞춘다.
   */
  applyEquipment(player: PlayerState, weaponTier: number, armorTier: number, weaponPlus = 0): void {
    player.weaponTier = weaponTier;
    player.armorTier = armorTier;
    // 업데이트 23-D: 강화 수치 (다이아 칼일 때만 의미가 있다)
    player.weaponPlus = weaponTier === 5 ? Math.max(0, Math.min(10, Math.floor(weaponPlus))) : 0;
    const s = combatStatsFor(weaponTier, armorTier, player.weaponPlus);
    const gained = s.maxHp - player.maxHp;
    player.maxHp = s.maxHp;
    player.maxMp = s.maxMp;
    if (player.hp > 0) player.hp = Math.max(1, Math.min(s.maxHp, player.hp + Math.max(0, gained)));
    player.mp = Math.min(player.mp, s.maxMp);
  }

  isFainted(sessionId: string): boolean {
    return this.faintUntil.has(sessionId);
  }

  removeSession(sessionId: string): void {
    this.lastUse.delete(sessionId);
    this.faintUntil.delete(sessionId);
  }

  /** 기본 공격 / 기술. 거절되면 이유를 보낸다 (기본 공격 쿨다운은 조용히 무시 — 연타는 흔하다) */
  use(client: Client, player: PlayerState, move: CombatMove): void {
    const { host } = this;
    const sessionId = client.sessionId;
    if (!isBattleSpace(player.space)) return reject(client, COMBAT_OUTSIDE_MESSAGE);
    if (player.hp <= 0 || this.faintUntil.has(sessionId)) return reject(client, COMBAT_FAINTED_MESSAGE);
    if (player.furnitureAction) return reject(client, COMBAT_SEATED_MESSAGE);
    const now = host.now();
    const used = this.lastUse.get(sessionId) ?? {};
    const cooldown = move === 'whirl' ? WHIRL.cooldownMs : BASIC_ATTACK.cooldownMs;
    const last = used[move];
    if (last !== undefined && now - last < cooldown) {
      if (move === 'whirl') reject(client, '회오리 베기를 다시 쓰려면 조금 기다려 주세요.', last + cooldown - now);
      return;
    }
    if (move === 'whirl') {
      if (player.mp < WHIRL.mpCost) return reject(client, MP_SHORT_MESSAGE);
      player.mp -= WHIRL.mpCost;
    }
    used[move] = now;
    this.lastUse.set(sessionId, used);

    const stats = combatStatsFor(player.weaponTier, player.armorTier, player.weaponPlus);
    // 업데이트 23-C: 같은 공간의 몬스터만 (숲 몬스터와 동굴 몬스터는 좌표가 멀지만 그래도 확실히)
    const space = player.space;
    const ids = attackTargets({ x: player.x, z: player.z, rotY: player.rotY }, host.monsters.targets(), move, whirlRadiusFor(player.weaponTier, player.weaponPlus)).filter(
      (id) => host.monsters.spaceOf(id) === space,
    );
    const multiplier = (move === 'whirl' ? WHIRL.multiplier : 1) * (host.attackMultiplier?.(sessionId) ?? 1);
    const targets: CombatHitEvent['targets'] = [];
    for (const id of ids) {
      const damage = damageRoll(stats.attack, () => host.random(), multiplier);
      const r = host.monsters.hit(id, damage, sessionId, now);
      if (!r) continue;
      let set = this.hitters.get(id);
      if (!set) this.hitters.set(id, (set = new Set()));
      set.add(player.userId);
      targets.push({ monsterId: id, damage, killed: r.killed });
      if (r.killed) {
        this.hitters.delete(id);
        if (MONSTERS[r.kind].boss) {
          const together = set.size >= BOSS_TOGETHER_MIN;
          const day = bossDayKey(now);
          for (const userId of set) this.bossReward(userId, id, r.kind, day, together);
        } else {
          for (const userId of set) this.reward(userId, id, r.kind);
        }
      }
    }
    host.sendToSpace(space, EVENT.COMBAT_HIT, { attacker: sessionId, move, targets } satisfies CombatHitEvent);
  }

  /** 몬스터가 때림 (MonsterSystem.onAttack). 숲 밖이거나 이미 기절했으면 무시 */
  monsterAttack(monsterId: string, sessionId: string): void {
    const { host } = this;
    const kind = host.monsters.kindOf(monsterId);
    if (!kind) return;
    let player: PlayerState | undefined;
    for (const [id, p] of host.players()) if (id === sessionId) player = p;
    const space = host.monsters.spaceOf(monsterId) ?? ADVENTURE_SPACE;
    if (!player || !player.connected || player.space !== space || player.hp <= 0) return;
    const damage = incomingDamage(MONSTERS[kind].attack, combatStatsFor(player.weaponTier, player.armorTier).defense);
    player.hp = Math.max(0, player.hp - damage);
    host.sendToSpace(space, EVENT.PLAYER_HURT, { sessionId, monsterId, damage, hp: player.hp } satisfies PlayerHurtEvent);
    if (player.hp === 0) this.faint(sessionId, player);
  }

  /** 업데이트 17: 보스가 땅 쿵 준비 → 그 공간 모두에게 빨간 원 */
  bossSlamStart(monsterId: string, x: number, z: number): void {
    const boss = bossById(monsterId) ?? BOSSES.elderoak;
    this.host.sendToSpace(boss.space, EVENT.BOSS_SLAM, {
      monsterId,
      x,
      z,
      radius: boss.rules.slam.radius,
      windupMs: boss.rules.slam.windupMs,
    } satisfies BossSlamEvent);
  }

  /** 업데이트 17: 보스가 땅을 쿵! — (x, z) 둘레 radius 안 사람 모두 데미지 (방어력만큼 줄어든다) */
  bossSlam(monsterId: string, x: number, z: number): void {
    const boss = bossById(monsterId) ?? BOSSES.elderoak;
    this.damageCircles(monsterId, boss.space, [{ x, z, radius: boss.rules.slam.radius }], boss.rules.slam.damage);
  }

  /** 업데이트 23-C: 수정 비 준비 → 그 공간 모두에게 작은 원 여러 개 */
  bossRainStart(monsterId: string, circles: SkillCircle[], windupMs: number): void {
    const boss = bossById(monsterId);
    if (!boss || circles.length === 0) return;
    const first = circles[0]!;
    this.host.sendToSpace(boss.space, EVENT.BOSS_SLAM, {
      monsterId,
      x: first.x,
      z: first.z,
      radius: first.radius,
      windupMs,
      circles: circles.map((c) => ({ ...c })),
    } satisfies BossSlamEvent);
  }

  /** 업데이트 23-C: 수정 비가 떨어짐 — 원 하나라도 안에 있으면 한 번만 데미지 */
  bossRain(monsterId: string, circles: SkillCircle[]): void {
    const boss = bossById(monsterId);
    if (!boss?.rules.rain) return;
    this.damageCircles(monsterId, boss.space, circles, boss.rules.rain.damage);
  }

  /** 원 안(어느 원이든)에 있는 그 공간 사람 모두에게 한 번씩 데미지 */
  private damageCircles(monsterId: string, space: string, circles: readonly SkillCircle[], base: number): void {
    const { host } = this;
    for (const [sessionId, player] of host.players()) {
      if (!player.connected || player.space !== space || player.hp <= 0 || this.faintUntil.has(sessionId)) continue;
      if (!circles.some((c) => Math.hypot(player.x - c.x, player.z - c.z) <= c.radius)) continue;
      const damage = incomingDamage(base, combatStatsFor(player.weaponTier, player.armorTier).defense);
      player.hp = Math.max(0, player.hp - damage);
      host.sendToSpace(space, EVENT.PLAYER_HURT, { sessionId, monsterId, damage, hp: player.hp } satisfies PlayerHurtEvent);
      if (player.hp === 0) this.faint(sessionId, player);
    }
  }

  private faint(sessionId: string, player: PlayerState): void {
    const { host } = this;
    this.faintUntil.set(sessionId, host.now() + FAINT.reviveDelayMs);
    player.moving = false;
    host.fainted(sessionId, player);
    host.sendToSession(sessionId, EVENT.FAINT, { phase: 'faint', reviveInMs: FAINT.reviveDelayMs, message: '어질어질… 💫' } satisfies FaintEvent);
  }

  /** 서버 틱마다: 깨어날 사람 깨우기, 마을에 있는 사람 회복 */
  step(): void {
    const { host } = this;
    const now = host.now();
    if (this.faintUntil.size > 0) {
      for (const [sessionId, player] of host.players()) {
        const until = this.faintUntil.get(sessionId);
        if (until === undefined || now < until) continue;
        this.faintUntil.delete(sessionId);
        // 기절한 채 숲을 떠났을 수 없지만(이동·출입 막힘) 혹시 다른 곳이면 그 자리에서 깨어난다
        if (isBattleSpace(player.space)) host.revive(sessionId, player);
        player.hp = reviveValue(player.maxHp);
        player.mp = Math.max(player.mp, reviveValue(player.maxMp));
        host.sendToSession(sessionId, EVENT.FAINT, { phase: 'revive', reviveInMs: 0, message: FAINT_MESSAGE } satisfies FaintEvent);
      }
      // 나간 사람 정리
      const alive = new Set([...host.players()].map(([id]) => id));
      for (const id of [...this.faintUntil.keys()]) if (!alive.has(id)) this.faintUntil.delete(id);
    }
    if (now < this.nextRegenAt) return;
    this.nextRegenAt = now + REGEN.intervalMs;
    for (const [, player] of host.players()) {
      if (!player.connected || isBattleSpace(player.space) || player.hp <= 0) continue;
      if (player.hp < player.maxHp) player.hp = regenTick(player.hp, player.maxHp);
      if (player.mp < player.maxMp) player.mp = regenTick(player.mp, player.maxMp);
    }
  }

  /** 한 사람에게 보상 하나 (사건 id 하나). 같은 사람의 보상은 차례로 저장한다 */
  private reward(userId: string, monsterId: string, kind: MonsterKind): void {
    const { host } = this;
    if (!host.repo) return;
    const reward = monsterReward(kind, () => host.random());
    const eventId = randomUUID();
    const run = async (retry: boolean): Promise<void> => {
      try {
        const r = await host.repo!.grantReward(userId, host.villageId, kind, reward, eventId);
        if (!r.ok) {
          console.error(`[combat] 보상 거절 (${kind}): ${r.code}`);
          return;
        }
        if (r.duplicate) return;
        host.sendProgress(userId, r.progress);
        host.sendToUser(userId, EVENT.MONSTER_REWARD, {
          monsterId,
          kind,
          coins: reward.coins,
          items: reward.items,
          newEntries: r.newEntries,
          message: monsterGoneMessage(kind, reward.coins),
        } satisfies MonsterRewardEvent);
        if (r.quest) host.sendToUser(userId, EVENT.QUEST_STATE, { state: r.quest } satisfies QuestStateEvent);
        host.afterTrackedEvent?.(userId);
      } catch (e) {
        console.error('[combat] 보상 저장 실패', e);
        if (retry) host.setTimeout(() => this.enqueue(userId, () => run(false)), REWARD_RETRY_MS);
      }
    };
    this.enqueue(userId, () => run(true));
  }

  /** 업데이트 17: 보스 보상 한 사람 (하루 한 번 — 이미 받았으면 안내만) */
  private bossReward(userId: string, monsterId: string, kind: MonsterKind, day: string, together: boolean): void {
    const { host } = this;
    if (!host.repo) return;
    if (!isBossKind(kind)) return;
    const reward = bossRewardFor(kind, together, () => host.random());
    const eventId = randomUUID();
    const run = async (retry: boolean): Promise<void> => {
      try {
        const r = await host.repo!.grantBossReward(userId, host.villageId, day, kind, reward, together, eventId, reward.title ?? null);
        if (!r.ok) {
          console.error(`[combat] 보스 보상 거절 (${kind}): ${r.code}`);
          return;
        }
        if (r.already) {
          host.sendToUser(userId, EVENT.BOSS_NOTICE, { message: bossAlreadyMessageFor(kind) } satisfies BossNoticeEvent);
          return;
        }
        host.sendProgress(userId, r.progress);
        host.sendToUser(userId, EVENT.MONSTER_REWARD, {
          monsterId,
          kind,
          coins: reward.coins,
          acorns: reward.currency,
          items: reward.items,
          newEntries: r.newEntries,
          message: bossRewardMessageFor(kind, reward),
        } satisfies MonsterRewardEvent);
        if (r.title) {
          host.sendToUser(userId, EVENT.BOSS_NOTICE, { message: CAVE_TITLE_MESSAGE } satisfies BossNoticeEvent);
          host.titleGranted?.(userId);
        }
        if (r.quest) host.sendToUser(userId, EVENT.QUEST_STATE, { state: r.quest } satisfies QuestStateEvent);
        host.afterTrackedEvent?.(userId);
      } catch (e) {
        console.error('[combat] 보스 보상 저장 실패', e);
        // 같은 사건이라도 하루 한 번 규칙이 중복을 막는다
        if (retry) host.setTimeout(() => this.enqueue(userId, () => run(false)), REWARD_RETRY_MS);
      }
    };
    this.enqueue(userId, () => run(true));
  }

  private enqueue(userId: string, job: () => Promise<void>): void {
    const prev = this.rewardQueue.get(userId) ?? Promise.resolve();
    const next = prev.then(job, job);
    this.rewardQueue.set(userId, next);
    void next.finally(() => {
      if (this.rewardQueue.get(userId) === next) this.rewardQueue.delete(userId);
    });
  }

  /** 테스트용: 저장 중인 보상이 모두 끝날 때까지 */
  async settled(): Promise<void> {
    await Promise.all([...this.rewardQueue.values()]);
  }
}

function reject(client: Client, reason: string, retryInMs?: number) {
  client.send(EVENT.REJECTED, { action: 'attack', reason, ...(retryInMs ? { retryInMs } : {}) } satisfies RejectedEvent);
}
