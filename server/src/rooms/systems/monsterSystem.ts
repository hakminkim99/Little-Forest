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
 * 시각(now)·난수(random)는 밖에서 넣는다 (테스트에서 시계 주입).
 */
import type { MapSchema } from '@colyseus/schema';
import {
  ADVENTURE,
  MONSTERS,
  MONSTER_ATTACK_COOLDOWN_MS,
  MONSTER_ATTACK_RANGE,
  MONSTER_AGGRO_RANGE,
  MONSTER_LEASH_RANGE,
  MONSTER_MAX,
  MONSTER_SPAWNS,
  MONSTER_TICK_MS,
  MONSTER_WANDER_RADIUS,
  circleOverlapsCollider,
  stepMovement,
  type MonsterDef,
  type MonsterSpawn,
  type MonsterStateName,
  type Vec2,
} from '@little-forest/shared';
import { MonsterState } from '../schema/VillageState';

/** 도착으로 보는 거리 */
const ARRIVE_DISTANCE = 0.15;
/** 쫓아갈 때 플레이어와 이만큼 떨어져 멈춘다 (공격 거리 안쪽) */
const CHASE_STOP = MONSTER_ATTACK_RANGE * 0.8;
/** 쫓던 플레이어를 놓치는 거리 (AGGRO 보다 조금 넓게: 경계에서 왔다 갔다 하지 않게) */
const LOSE_RANGE = MONSTER_AGGRO_RANGE + 2;
/** 돌아갈 때 초당 회복 비율 (최대 체력 대비) */
const RETURN_HEAL_PER_SEC = 0.25;
/** 돌아가다 나무에 끼어 오래 못 가면 제자리로 (드문 일) */
const RETURN_GIVE_UP_MS = 10_000;
/** 처음 공격 거리에 들어오고 첫 몸짓까지 (갑자기 때리지 않게 살짝 뜸) */
const FIRST_ATTACK_DELAY_MS = 400;

interface Brain {
  spawn: MonsterSpawn;
  def: MonsterDef;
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
}

export class MonsterSystem {
  private brains = new Map<string, Brain>();
  private acc = 0;
  /** 마지막 step 에서 AI 가 움직였는지 (아무도 없으면 false) — 테스트·로그용 */
  active = false;

  constructor(
    private monsters: MapSchema<MonsterState>,
    private random: () => number = Math.random,
  ) {}

  init(now: number): void {
    for (const spawn of MONSTER_SPAWNS.slice(0, MONSTER_MAX)) {
      const def = MONSTERS[spawn.kind];
      this.monsters.set(
        spawn.id,
        new MonsterState({ id: spawn.id, kind: spawn.kind, x: spawn.x, z: spawn.z, rotY: this.random() * Math.PI * 2, hp: def.hp, maxHp: def.hp, state: 'idle', seq: 0 }),
      );
      this.brains.set(spawn.id, { spawn, def, until: now + 500 + this.random() * 2500, target: null, returning: false, returnSince: 0, nextAttackAt: 0, respawnAt: 0 });
    }
  }

  /**
   * 서버 틱마다 부른다 (dt 초). players = 모험의 숲 안에 있는(연결된) 플레이어 위치.
   * 아무도 없으면 아무것도 바꾸지 않는다. 있으면 MONSTER_TICK_MS 마다 한 번 생각한다.
   */
  step(dt: number, now: number, players: readonly Vec2[]): void {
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
    for (const [id, b] of this.brains) {
      const m = this.monsters.get(id);
      if (m) this.think(b, m, t, now, players);
    }
  }

  private think(b: Brain, m: MonsterState, t: number, now: number, players: readonly Vec2[]): void {
    const home = b.spawn;
    if (m.state === 'dead') {
      if (now >= b.respawnAt) this.reset(b, m, now);
      return;
    }

    // 포기하고 돌아가는 중: 플레이어는 보지 않고 자리로, 가는 동안 체력 회복
    if (b.returning) {
      m.hp = Math.min(m.maxHp, m.hp + Math.ceil(m.maxHp * RETURN_HEAL_PER_SEC * t));
      const arrived = this.moveToward(m, b.def, home, t, b.def.speed, ARRIVE_DISTANCE);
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
    if (Math.hypot(m.x - home.x, m.z - home.z) > MONSTER_LEASH_RANGE) {
      b.returning = true;
      b.returnSince = now;
      b.target = null;
      m.state = 'wander';
      return;
    }

    const prey = this.pickPrey(m, home, players);
    if (prey) {
      const d = Math.hypot(prey.x - m.x, prey.z - m.z);
      m.rotY = Math.atan2(prey.x - m.x, prey.z - m.z);
      b.target = null;
      if (d <= MONSTER_ATTACK_RANGE) {
        if (m.state !== 'attack') {
          m.state = 'attack';
          b.nextAttackAt = Math.max(b.nextAttackAt, now + FIRST_ATTACK_DELAY_MS);
        }
        if (now >= b.nextAttackAt) {
          // 3-A: 몸짓만 (데미지는 3-B)
          m.seq += 1;
          b.nextAttackAt = now + MONSTER_ATTACK_COOLDOWN_MS;
        }
        return;
      }
      this.setState(m, 'chase');
      this.moveToward(m, b.def, prey, t, b.def.speed, CHASE_STOP);
      return;
    }

    // 쫓던 사람이 없어졌으면 잠깐 두리번거리다 다시 어슬렁 (어슬렁 목적지는 늘 자리 둘레라 자연히 돌아간다)
    if (m.state === 'chase' || m.state === 'attack') {
      this.rest(b, m, now);
      return;
    }
    if (m.state === 'idle' || m.state === 'hurt') {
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
    const arrived = this.moveToward(m, b.def, b.target, t, b.def.speed * 0.5, ARRIVE_DISTANCE);
    // 다 왔거나, 나무에 막혀 거의 못 움직였으면 쉬기
    if (arrived || Math.hypot(m.x - before.x, m.z - before.z) < b.def.speed * 0.5 * t * 0.2) this.rest(b, m, now);
  }

  /** 쫓을 플레이어: 지금 쫓는 중이면 LOSE_RANGE, 아니면 AGGRO 안의 가장 가까운 사람. 자리에서 LEASH 밖에 있는 사람은 쫓지 않는다 */
  private pickPrey(m: MonsterState, home: Vec2, players: readonly Vec2[]): Vec2 | null {
    const range = m.state === 'chase' || m.state === 'attack' ? LOSE_RANGE : MONSTER_AGGRO_RANGE;
    let best: Vec2 | null = null;
    let bestD = range;
    for (const p of players) {
      if (Math.hypot(p.x - home.x, p.z - home.z) > MONSTER_LEASH_RANGE) continue;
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
      if (!ADVENTURE.colliders.some((c) => circleOverlapsCollider(x, z, b.def.radius, c))) return { x, z };
    }
    return null;
  }

  /** target 쪽으로 speed 로 움직인다 (충돌·범위는 공용 이동 규칙). stop 거리 안이면 도착(true) */
  private moveToward(m: MonsterState, def: MonsterDef, target: Vec2, t: number, speed: number, stop: number): boolean {
    const dx = target.x - m.x;
    const dz = target.z - m.z;
    const dist = Math.hypot(dx, dz);
    if (dist <= Math.max(stop, ARRIVE_DISTANCE)) return true;
    // 넘어가지 않게: 남은 거리만큼만
    const k = Math.min(1, (dist - stop) / (speed * t));
    const next = stepMovement({ x: m.x, z: m.z }, { x: (dx / dist) * k, z: (dz / dist) * k }, t, {
      speed,
      radius: def.radius,
      colliders: ADVENTURE.colliders,
      bounds: ADVENTURE.bounds,
    });
    m.x = next.x;
    m.z = next.z;
    m.rotY = Math.atan2(dx, dz);
    return Math.hypot(target.x - m.x, target.z - m.z) <= Math.max(stop, ARRIVE_DISTANCE);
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
    b.returning = false;
    b.nextAttackAt = 0;
    this.rest(b, m, now);
  }

  private setState(m: MonsterState, state: MonsterStateName): void {
    if (m.state !== state) m.state = state;
  }
}
