/**
 * 모험의 숲 몬스터 움직이기 (업데이트 8-3A). 서버가 움직이고 방 상태(monsters)로 모두에게 보낸다
 * → 같은 숲에 있는 사람 모두가 같은 자리의 같은 몬스터를 본다.
 *
 * 하는 일 (초당 10번, MONSTER_TICK_MS)
 *  - 모험의 숲에 아무도 없으면 멈춘다 (서버 부담 줄이기). 누군가 들어오면 그 자리에서 다시 움직인다.
 *  - 자기 자리 둘레를 어슬렁 (wander) → 가까운 플레이어가 AGGRO 안이면 쫓아감 (chase)
 *    → 공격 거리면 공격 몸짓 (attack, 쿨다운마다 seq 증가 — 데미지는 3-B)
 *    → 자기 자리에서 LEASH 를 넘으면 포기하고 돌아가며 체력을 회복한다.
 *  - 이동은 공용 이동 규칙(stepMovement)에 숲의 충돌체·범위를 넣어서 → 나무·울타리를 뚫지 않는다 (밀어내기).
 *  - 업데이트 8-3B: 공격 몸짓 순간 onAttack(몬스터, 대상) 으로 알린다 (데미지는 CombatSystem 이 계산).
 *    맞으면(hit) 잠깐 움찔(hurt)하고 때린 사람을 쫓는다. HP 0 이면 'dead' → 20~40초 뒤 자기 자리에서 다시 나타난다.
 *  - 업데이트 17: 보스 "숲지기 고목왕"(BOSS_SPAWN)도 같은 방식으로 움직인다. 다른 점:
 *    쫓는 거리·돌아가는 거리·공격 간격은 BOSS_RULES, 가끔 땅 쿵!(onSlamStart → windup 뒤 onSlamHit),
 *    잡히면 다음 날 0시(KST)에 다시 나타난다. 오늘 이미 잡혔으면(DB) markBossDefeated 로 처음부터 잠들어 있다.
 * 업데이트 23-C: 수정 동굴 몬스터·수정 골렘왕도 같은 시스템이 움직인다. 자리마다 사는 공간(숲/동굴)의 충돌체·범위를 쓰고,
 *    그 공간에 사람이 있을 때만 생각한다. 골렘왕은 땅 울림과 수정 비(onRainStart → windup 뒤 onRainHit)를 번갈아 한다.
 * 시각(now)·난수(random)는 밖에서 넣는다 (테스트에서 시계 주입).
 */
import type { MapSchema } from '@colyseus/schema';
import {
  ADVENTURE,
  ADVENTURE_SPACE,
  BOSSES,
  BOSS_SPAWN,
  CAVE,
  CAVE_BOSS_SPAWN,
  CAVE_MONSTER_SPAWNS,
  CAVE_SPACE,
  spawnSpace,
  type BossKind,
  type BossRules,
  nextBossAt,
  MONSTERS,
  MONSTER_ATTACK_COOLDOWN_MS,
  MONSTER_AGGRO_RANGE,
  MONSTER_HURT_MS,
  MONSTER_LEASH_RANGE,
  MONSTER_MAX,
  MONSTER_SPAWNS,
  MONSTER_TICK_MS,
  MONSTER_WANDER_RADIUS,
  circleOverlapsCollider,
  monsterAttackRange,
  rollMonsterRespawnMs,
  stepMovement,
  type CombatTarget,
  type MonsterKind,
  type MonsterDef,
  type MonsterSpawn,
  type MonsterStateName,
  type Vec2,
} from '@little-forest/shared';
import { MonsterState } from '../schema/VillageState';

const round2 = (v: number) => Math.round(v * 100) / 100;

/** 도착으로 보는 거리 */
const ARRIVE_DISTANCE = 0.15;
/** 쫓아갈 때 플레이어와 (공격 거리 × 이 값)만큼 떨어져 멈춘다 (공격 거리 안쪽) */
const CHASE_STOP_RATIO = 0.8;
/** 쫓던 플레이어를 놓치는 거리 (AGGRO 보다 조금 넓게: 경계에서 왔다 갔다 하지 않게) */
const LOSE_RANGE = MONSTER_AGGRO_RANGE + 2;
/** 돌아갈 때 초당 회복 비율 (최대 체력 대비) */
const RETURN_HEAL_PER_SEC = 0.25;
/** 돌아가다 나무에 끼어 오래 못 가면 제자리로 (드문 일) */
const RETURN_GIVE_UP_MS = 10_000;
/** 처음 공격 거리에 들어오고 첫 몸짓까지 (갑자기 때리지 않게 살짝 뜸) */
const FIRST_ATTACK_DELAY_MS = 400;
/** 맞은 뒤 때린 사람을 이 거리까지는 쫓는다 (멀리서 맞아도 쫓아오게) */
const AGGRO_LOCK_RANGE = MONSTER_AGGRO_RANGE + 6;

/** 몬스터가 쫓을 수 있는 플레이어 (id = 연결 id, 없으면 공격 알림만 못 받는다) */
export interface MonsterPrey extends Vec2 {
  id?: string;
  /** 업데이트 23-C: 있는 공간 (없으면 모험의 숲) */
  space?: string;
}

/** 업데이트 23-C: 보스 기술 원 (월드 좌표) */
export interface SkillCircle {
  x: number;
  z: number;
  radius: number;
}

/** 공간마다 몬스터가 쓰는 충돌체·범위 */
const FIELDS: Record<string, { colliders: typeof ADVENTURE.colliders; bounds: typeof ADVENTURE.bounds }> = {
  [ADVENTURE_SPACE]: { colliders: ADVENTURE.colliders, bounds: ADVENTURE.bounds },
  [CAVE_SPACE]: { colliders: CAVE.colliders, bounds: CAVE.bounds },
};

interface Brain {
  spawn: MonsterSpawn;
  def: MonsterDef;
  /** 업데이트 23-C: 사는 공간과 그 공간의 충돌체·범위 */
  space: string;
  field: (typeof FIELDS)[string];
  /** 보스 규칙 (보스가 아니면 null) */
  rules: BossRules | null;
  /** 업데이트 23-C: 지금까지 쓴 기술 수 (수정 비가 있으면 땅 울림과 번갈아) */
  skillCount: number;
  /** 업데이트 23-C: 떨어질 수정 비 원 (준비 중일 때만) */
  rainCircles: SkillCircle[] | null;
  /** 어슬렁·쉬기가 끝나는 시각 */
  until: number;
  /** 어슬렁 목적지 */
  target: Vec2 | null;
  /** 포기하고 자기 자리로 돌아가는 중 */
  returning: boolean;
  returnSince: number;
  nextAttackAt: number;
  /** 'dead' 일 때 다시 나타날 시각 (3-B) */
  respawnAt: number;
  /** 3-B: 움찔이 끝나는 시각 */
  hurtUntil: number;
  /** 3-B: 마지막으로 때린 사람 (그 사람을 먼저 쫓는다) */
  aggroId: string | null;
  /** 지금 쫓는 사람 */
  preyId: string | null;
  /** 업데이트 17 (보스): 다음 땅 쿵을 시작할 시각 (0 = 아직 싸움 전) */
  nextSlamAt: number;
  /** 업데이트 17 (보스): 땅 쿵 준비 중이면 실제로 쿵 하는 시각 (0 = 준비 중 아님) */
  slamHitAt: number;
}

/** 쫓기 시작하는 거리 */
function aggroOf(b: Brain): number {
  return b.rules ? b.rules.aggroRange : MONSTER_AGGRO_RANGE;
}
/** 자리에서 이만큼 멀어지면 포기 */
function leashOf(b: Brain): number {
  return b.rules ? b.rules.leashRange : MONSTER_LEASH_RANGE;
}

export class MonsterSystem {
  private brains = new Map<string, Brain>();
  private acc = 0;
  /** 마지막 step 에서 AI 가 움직였는지 (아무도 없으면 false) — 테스트·로그용 */
  active = false;
  /** 3-B: 공격 몸짓 순간 (몬스터 id, 맞을 사람 id) — 데미지는 받는 쪽이 계산한다 */
  onAttack: ((monsterId: string, preyId: string) => void) | null = null;
  /** 업데이트 17: 보스가 땅 쿵을 준비한다 (빨간 원을 보여 줄 때) */
  onSlamStart: ((monsterId: string, x: number, z: number) => void) | null = null;
  /** 업데이트 17: 보스가 땅을 쿵! (둘레 사람에게 데미지 — CombatSystem 이 계산) */
  onSlamHit: ((monsterId: string, x: number, z: number) => void) | null = null;
  /** 업데이트 23-C: 수정 비를 준비한다 (원 여러 개를 먼저 보여 준다) */
  onRainStart: ((monsterId: string, circles: SkillCircle[], windupMs: number) => void) | null = null;
  /** 업데이트 23-C: 수정 비가 떨어진다 (원 안 사람에게 데미지 — CombatSystem 이 계산) */
  onRainHit: ((monsterId: string, circles: SkillCircle[]) => void) | null = null;

  constructor(
    private monsters: MapSchema<MonsterState>,
    private random: () => number = Math.random,
  ) {}

  init(now: number): void {
    const spawns: MonsterSpawn[] = [...MONSTER_SPAWNS.slice(0, MONSTER_MAX), BOSS_SPAWN, ...CAVE_MONSTER_SPAWNS, CAVE_BOSS_SPAWN];
    for (const spawn of spawns) {
      const def = MONSTERS[spawn.kind];
      const space = spawnSpace(spawn);
      const rules = def.boss ? BOSSES[def.id as BossKind].rules : null;
      this.monsters.set(
        spawn.id,
        new MonsterState({ id: spawn.id, kind: spawn.kind, x: spawn.x, z: spawn.z, rotY: this.random() * Math.PI * 2, hp: def.hp, maxHp: def.hp, state: 'idle', seq: 0 }),
      );
      this.brains.set(spawn.id, { spawn, def, space, field: FIELDS[space] ?? FIELDS[ADVENTURE_SPACE]!, rules, skillCount: 0, rainCircles: null, until: now + 500 + this.random() * 2500, target: null, returning: false, returnSince: 0, nextAttackAt: 0, respawnAt: 0, hurtUntil: 0, aggroId: null, preyId: null, nextSlamAt: 0, slamHitAt: 0 });
    }
  }

  /**
   * 서버 틱마다 부른다 (dt 초). players = 싸울 수 있는 공간(모험의 숲·수정 동굴) 안에 있는(연결된) 플레이어 위치.
   * 아무도 없으면 아무것도 바꾸지 않는다. 있으면 MONSTER_TICK_MS 마다 한 번, 사람이 있는 공간의 몬스터만 생각한다.
   */
  step(dt: number, now: number, players: readonly MonsterPrey[]): void {
    if (players.length === 0) {
      this.active = false;
      this.acc = 0;
      return;
    }
    this.active = true;
    this.acc += dt;
    if (this.acc < MONSTER_TICK_MS / 1000 - 1e-6) return;
    const t = Math.min(this.acc, 0.25);
    this.acc = 0;
    const bySpace = new Map<string, MonsterPrey[]>();
    for (const p of players) {
      const space = p.space ?? ADVENTURE_SPACE;
      const list = bySpace.get(space);
      if (list) list.push(p);
      else bySpace.set(space, [p]);
    }
    for (const [id, b] of this.brains) {
      const here = bySpace.get(b.space);
      if (!here) continue;
      const m = this.monsters.get(id);
      if (m) this.think(b, m, t, now, here);
    }
  }

  /** 업데이트 23-C: 몬스터가 사는 공간 */
  spaceOf(id: string): string | null {
    return this.brains.get(id)?.space ?? null;
  }

  /** 공격 판정용 목록 (사라진 몬스터는 hp 0) */
  targets(): CombatTarget[] {
    const out: CombatTarget[] = [];
    for (const [id, b] of this.brains) {
      const m = this.monsters.get(id);
      if (m) out.push({ id, x: m.x, z: m.z, radius: b.def.radius, hp: m.state === 'dead' ? 0 : m.hp });
    }
    return out;
  }

  /**
   * 업데이트 17: 오늘 이미 잡힌 보스 (서버가 다시 켜졌을 때 DB 를 보고) → 다음 날 0시까지 잠들어 있다.
   * 이미 누가 싸우는 중이어도 그대로 잠든다 (오늘 보상은 DB 가 한 번만 주니 공평하다).
   */
  markBossDefeated(now: number, kind: BossKind = 'elderoak'): void {
    const id = BOSSES[kind].id;
    const b = this.brains.get(id);
    const m = this.monsters.get(id);
    if (!b || !m) return;
    m.state = 'dead';
    m.hp = 0;
    b.respawnAt = nextBossAt(now);
    this.calm(b);
  }

  /** 업데이트 17: 보스가 지금 깨어 있는지 */
  bossAlive(kind: BossKind = 'elderoak'): boolean {
    const m = this.monsters.get(BOSSES[kind].id);
    return !!m && m.state !== 'dead';
  }

  kindOf(id: string): MonsterKind | null {
    return this.brains.get(id)?.def.id ?? null;
  }

  /**
   * 3-B: 맞음. 이미 사라졌으면 null. HP 0 이 되면 'dead' 로 바꾸고 다시 나타날 시각을 정한다.
   * 살아 있으면 잠깐 움찔하고 때린 사람(attackerId)을 쫓는다.
   */
  hit(id: string, damage: number, attackerId: string, now: number): { killed: boolean; kind: MonsterKind } | null {
    const b = this.brains.get(id);
    const m = this.monsters.get(id);
    if (!b || !m || m.state === 'dead' || m.hp <= 0) return null;
    m.hp = Math.max(0, m.hp - Math.max(0, Math.round(damage)));
    if (m.hp === 0) {
      m.state = 'dead';
      // 보스는 다음 날 0시(KST)에, 나머지는 잠깐 뒤에
      b.respawnAt = b.def.boss ? nextBossAt(now) : now + rollMonsterRespawnMs(this.random, b.def.id);
      this.calm(b);
      return { killed: true, kind: b.def.id };
    }
    // 업데이트 17: 보스는 여럿이 때려도 꼼짝 못 하는 일이 없게 움찔하지 않는다 (번쩍임만)
    if (!b.def.boss) {
      m.state = 'hurt';
      b.hurtUntil = now + MONSTER_HURT_MS;
    }
    b.aggroId = attackerId;
    // 돌아가던 중이어도 맞으면 다시 돌아본다 (자리에서 너무 멀면 다음 생각에서 다시 포기)
    b.returning = false;
    b.target = null;
    return { killed: false, kind: b.def.id };
  }

  private think(b: Brain, m: MonsterState, t: number, now: number, players: readonly MonsterPrey[]): void {
    const home = b.spawn;
    if (m.state === 'dead') {
      if (now >= b.respawnAt) this.reset(b, m, now);
      return;
    }
    // 업데이트 17: 보스의 땅 쿵 준비 중 — 멈춰 있다가 시간이 되면 쿵! (맞아도 멈추지 않는다)
    if (b.slamHitAt > 0 && b.rules) {
      if (now < b.slamHitAt) return;
      b.slamHitAt = 0;
      b.nextSlamAt = now + b.rules.slam.everyMs;
      b.skillCount += 1;
      m.seq += 1;
      const rain = b.rainCircles;
      b.rainCircles = null;
      if (rain) this.onRainHit?.(m.id, rain);
      else this.onSlamHit?.(m.id, m.x, m.z);
      return;
    }
    // 3-B: 맞고 움찔하는 동안은 가만히
    if (m.state === 'hurt' && now < b.hurtUntil) return;

    // 포기하고 돌아가는 중: 플레이어는 보지 않고 자리로, 가는 동안 체력 회복
    if (b.returning) {
      m.hp = Math.min(m.maxHp, m.hp + Math.ceil(m.maxHp * RETURN_HEAL_PER_SEC * t));
      const arrived = this.moveToward(m, b, home, t, b.def.speed, ARRIVE_DISTANCE);
      if (arrived || now - b.returnSince > RETURN_GIVE_UP_MS) {
        if (!arrived) {
          m.x = home.x;
          m.z = home.z;
        }
        b.returning = false;
        m.hp = m.maxHp;
        this.rest(b, m, now);
      }
      return;
    }

    // 자리에서 너무 멀어지면 포기
    if (Math.hypot(m.x - home.x, m.z - home.z) > leashOf(b)) {
      this.calm(b);
      b.returning = true;
      b.returnSince = now;
      m.state = 'wander';
      return;
    }

    const prey = this.pickPrey(b, m, home, players);
    b.preyId = prey?.id ?? null;
    if (prey) {
      const d = Math.hypot(prey.x - m.x, prey.z - m.z);
      m.rotY = Math.atan2(prey.x - m.x, prey.z - m.z);
      b.target = null;
      const reach = monsterAttackRange(b.def);
      // 업데이트 17: 보스는 싸우는 동안 가끔 땅 쿵 (빨간 원 → windup 뒤 쿵)
      if (b.rules) {
        if (b.nextSlamAt === 0) b.nextSlamAt = now + b.rules.slam.firstDelayMs;
        else if (now >= b.nextSlamAt) {
          m.state = 'attack';
          // 업데이트 23-C: 수정 비가 있는 보스는 땅 울림과 번갈아 (홀수 번째 = 수정 비)
          const rain = b.rules.rain;
          if (rain && b.skillCount % 2 === 1) {
            b.rainCircles = this.rainCircles(b, rain, players);
            b.slamHitAt = now + rain.windupMs;
            this.onRainStart?.(m.id, b.rainCircles, rain.windupMs);
          } else {
            b.slamHitAt = now + b.rules.slam.windupMs;
            this.onSlamStart?.(m.id, m.x, m.z);
          }
          return;
        }
      }
      if (d <= reach) {
        if (m.state !== 'attack') {
          // 맞고 바로 반격하지 않게 첫 몸짓까지는 살짝 뜸을 둔다
          m.state = 'attack';
          b.nextAttackAt = Math.max(b.nextAttackAt, now + FIRST_ATTACK_DELAY_MS);
        }
        if (now >= b.nextAttackAt) {
          // 몸짓은 모두에게 (seq), 데미지는 받는 쪽(CombatSystem)이 계산한다
          m.seq += 1;
          b.nextAttackAt = now + (b.rules ? b.rules.attackCooldownMs : MONSTER_ATTACK_COOLDOWN_MS);
          if (prey.id) this.onAttack?.(m.id, prey.id);
        }
        return;
      }
      this.setState(m, 'chase');
      this.moveToward(m, b, prey, t, b.def.speed, reach * CHASE_STOP_RATIO);
      return;
    }

    // 쫓던 사람이 없어졌으면 잠깐 두리번거리다 다시 어슬렁 (어슬렁 목적지는 늘 자리 둘레라 자연히 돌아간다)
    if (m.state === 'chase' || m.state === 'attack' || m.state === 'hurt') {
      b.nextSlamAt = 0;
      this.rest(b, m, now);
      return;
    }
    if (m.state === 'idle') {
      if (now < b.until) return;
      const target = this.pickWanderTarget(b);
      if (!target) {
        b.until = now + 1500;
        return;
      }
      b.target = target;
      m.state = 'wander';
      return;
    }
    // 어슬렁
    if (!b.target) {
      this.rest(b, m, now);
      return;
    }
    const before = { x: m.x, z: m.z };
    const arrived = this.moveToward(m, b, b.target, t, b.def.speed * 0.5, ARRIVE_DISTANCE);
    // 다 왔거나, 나무에 막혀 거의 못 움직였으면 쉬기
    if (arrived || Math.hypot(m.x - before.x, m.z - before.z) < b.def.speed * 0.5 * t * 0.2) this.rest(b, m, now);
  }

  /**
   * 쫓을 플레이어: 나를 때린 사람이 가까이(AGGRO_LOCK_RANGE) 있으면 그 사람, 아니면
   * 지금 쫓는 중이면 LOSE_RANGE, 아니면 AGGRO 안의 가장 가까운 사람. 자리에서 LEASH 밖에 있는 사람은 쫓지 않는다
   */
  private pickPrey(b: Brain, m: MonsterState, home: Vec2, players: readonly MonsterPrey[]): MonsterPrey | null {
    if (b.aggroId) {
      const p = players.find((q) => q.id === b.aggroId);
      if (p && Math.hypot(p.x - home.x, p.z - home.z) <= leashOf(b) && Math.hypot(p.x - m.x, p.z - m.z) <= AGGRO_LOCK_RANGE) return p;
      b.aggroId = null;
    }
    const aggro = aggroOf(b);
    const range = m.state === 'chase' || m.state === 'attack' ? aggro + (LOSE_RANGE - MONSTER_AGGRO_RANGE) : aggro;
    let best: MonsterPrey | null = null;
    let bestD = range;
    for (const p of players) {
      if (Math.hypot(p.x - home.x, p.z - home.z) > leashOf(b)) continue;
      const d = Math.hypot(p.x - m.x, p.z - m.z);
      if (d <= bestD) {
        best = p;
        bestD = d;
      }
    }
    return best;
  }

  /** 자리 둘레(WANDER_RADIUS)에서 막히지 않은 곳 하나 (몇 번 시도해 없으면 null) */
  private pickWanderTarget(b: Brain): Vec2 | null {
    for (let i = 0; i < 6; i++) {
      const a = this.random() * Math.PI * 2;
      const r = Math.sqrt(this.random()) * MONSTER_WANDER_RADIUS;
      const x = b.spawn.x + Math.cos(a) * r;
      const z = b.spawn.z + Math.sin(a) * r;
      if (!b.field.colliders.some((c) => circleOverlapsCollider(x, z, b.def.radius, c))) return { x, z };
    }
    return null;
  }

  /** target 쪽으로 speed 로 움직인다 (충돌·범위는 공용 이동 규칙). stop 거리 안이면 도착(true) */
  private moveToward(m: MonsterState, b: Brain, target: Vec2, t: number, speed: number, stop: number): boolean {
    const def = b.def;
    const dx = target.x - m.x;
    const dz = target.z - m.z;
    const dist = Math.hypot(dx, dz);
    if (dist <= Math.max(stop, ARRIVE_DISTANCE)) return true;
    // 넘어가지 않게: 남은 거리만큼만
    const k = Math.min(1, (dist - stop) / (speed * t));
    const next = stepMovement({ x: m.x, z: m.z }, { x: (dx / dist) * k, z: (dz / dist) * k }, t, {
      speed,
      radius: def.radius,
      colliders: b.field.colliders,
      bounds: b.field.bounds,
    });
    m.x = next.x;
    m.z = next.z;
    m.rotY = Math.atan2(dx, dz);
    return Math.hypot(target.x - m.x, target.z - m.z) <= Math.max(stop, ARRIVE_DISTANCE);
  }

  /**
   * 업데이트 23-C: 수정 비가 떨어질 원 — 보스 둘레(LEASH 안)에서 싸우는 사람 발밑 둘레 먼저, 남는 원은 보스 둘레 아무 데나.
   * 사람 수가 많으면 count 개까지만.
   */
  private rainCircles(b: Brain, rain: NonNullable<BossRules['rain']>, players: readonly MonsterPrey[]): SkillCircle[] {
    const home = b.spawn;
    const near = players.filter((p) => Math.hypot(p.x - home.x, p.z - home.z) <= leashOf(b));
    const out: SkillCircle[] = [];
    const jitter = () => (this.random() - 0.5) * 2 * rain.spread;
    for (const p of near.slice(0, rain.count)) out.push({ x: round2(p.x + jitter() * 0.5), z: round2(p.z + jitter() * 0.5), radius: rain.radius });
    while (out.length < rain.count) {
      const a = this.random() * Math.PI * 2;
      const r = 1.5 + this.random() * 3;
      out.push({ x: round2(home.x + Math.cos(a) * r), z: round2(home.z + Math.sin(a) * r), radius: rain.radius });
    }
    return out;
  }

  private rest(b: Brain, m: MonsterState, now: number): void {
    b.target = null;
    m.state = 'idle';
    b.until = now + 1500 + this.random() * 3500;
  }

  private reset(b: Brain, m: MonsterState, now: number): void {
    m.x = b.spawn.x;
    m.z = b.spawn.z;
    m.hp = m.maxHp;
    b.nextAttackAt = 0;
    this.calm(b);
    this.rest(b, m, now);
  }

  /** 싸움 기억을 지운다 (쫓던 사람·때린 사람·땅 쿵 준비) */
  private calm(b: Brain): void {
    b.returning = false;
    b.target = null;
    b.aggroId = null;
    b.preyId = null;
    b.nextSlamAt = 0;
    b.slamHitAt = 0;
    b.skillCount = 0;
    b.rainCircles = null;
  }

  private setState(m: MonsterState, state: MonsterStateName): void {
    if (m.state !== state) m.state = state;
  }
}
