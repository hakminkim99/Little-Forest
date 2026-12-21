/**
 * 동물 주민 움직이기 (8단계). 서버가 움직이고 방 상태로 모두에게 보낸다 → 모든 사람이 같은 자리의 같은 주민을 본다.
 *
 * 하는 일
 *  - 집 근처(wanderRadius)를 천천히 산책: 갈 곳을 고르고 → 걷고 → 잠깐 쉬고 → 또 걷기
 *  - 쉬는 동안 가끔 귀여운 행동(깡총·기지개·꼬리 쫓기 등)
 *  - 누군가 말을 걸면 멈춰서 그 사람을 바라보고 반겨 준다 (TALK_HOLD_MS 동안)
 * 갈 곳은 충돌 검사(isCircleBlocked)를 통과한 곳만, 가는 길도 중간중간 검사한다 → 건물·나무·물을 뚫고 가지 않는다.
 *
 * 업데이트 9: 주민도 부딪히는 몸이 생겼다 (플레이어 이동은 shared/world/dynamicColliders.ts 로 주민을 피한다).
 *  - 주민은 사람을 밀지 않는다: 다음 걸음이 사람 쪽으로 VILLAGER_PLAYER_GAP 안에 들어가면 그 틱은 멈춘다
 *  - 3초(BLOCKED_GIVE_UP_MS) 넘게 막히면 다른 곳으로 가기로 한다
 *  - 마을에 놓인 장식물도 나무처럼 피해서 걷는다 (setObstacles)
 *
 * 업데이트 25-C: 공간이 있는 주민(포근이 = 상점 안)은 그 공간의 벽·가구로 막힘을 보고, 같은 공간 사람만 피한다.
 */
import { MapSchema } from '@colyseus/schema';
import {
  TALK_HOLD_MS,
  VILLAGERS,
  VILLAGER_COLLIDER_RADIUS,
  VILLAGER_PLAYER_GAP,
  WORLD_COLLIDERS,
  isCircleBlocked,
  isCircleBlockedIn,
  type Collider,
  type VillagerAction,
  type VillagerDef,
} from '@little-forest/shared';
import { VillagerState } from '../schema/VillageState';

const VILLAGER_RADIUS = VILLAGER_COLLIDER_RADIUS;
const ARRIVE_DISTANCE = 0.08;
/** 사람에게 막혀 이만큼 기다리면 다른 목적지를 고른다 */
export const BLOCKED_GIVE_UP_MS = 3000;

type Point = { x: number; z: number };
/** 사람 위치 + 공간 (없으면 마을) */
type Person = Point & { space?: string };

type Mode = 'idle' | 'walk';

interface Brain {
  def: VillagerDef;
  mode: Mode;
  /** idle 이 끝나는 시각 */
  until: number;
  target: { x: number; z: number } | null;
  /** 말을 건 사람을 바라보는 시간 */
  talkUntil: number;
  actionUntil: number;
  /** 사람에게 막히기 시작한 시각 (null = 막히지 않음) */
  blockedSince: number | null;
}

export class VillagerSystem {
  private brains = new Map<string, Brain>();
  /** 산책할 때 피하는 충돌체 (마을 + 놓인 장식물) */
  private obstacles: readonly Collider[] = WORLD_COLLIDERS;
  /** 마지막 step 때 마을에 서 있던 사람들 (새 목적지를 고를 때 사람을 지나가는 길은 피한다) */
  private people: readonly Person[] = [];

  constructor(
    private villagers: MapSchema<VillagerState>,
    private random: () => number = Math.random,
  ) {}

  init(now: number): void {
    for (const def of VILLAGERS) {
      this.villagers.set(def.id, new VillagerState({ id: def.id, x: def.home.x, z: def.home.z, rotY: this.random() * Math.PI * 2, moving: false, action: '' }));
      this.brains.set(def.id, { def, mode: 'idle', until: now + 1000 + this.random() * 3000, target: null, talkUntil: 0, actionUntil: 0, blockedSince: null });
    }
  }

  /** 마을에 놓인 장식물이 바뀌었을 때 (산책 길에서 피한다) */
  setObstacles(extra: readonly Collider[]): void {
    this.obstacles = extra.length ? [...WORLD_COLLIDERS, ...extra] : WORLD_COLLIDERS;
  }

  /** people: 서 있는 사람들 (space 없으면 마을). 주민은 같은 공간 사람을 밀지 않고 앞에서 멈춘다 */
  step(dt: number, now: number, everyone: readonly Person[] = []): void {
    this.people = everyone;
    for (const [id, b] of this.brains) {
      const v = this.villagers.get(id);
      if (!v) continue;
      const space = b.def.space ?? '';
      const people = everyone.filter((p) => (p.space ?? '') === space);
      if (b.actionUntil && now >= b.actionUntil) {
        v.action = '';
        b.actionUntil = 0;
      }
      if (now < b.talkUntil) {
        v.moving = false;
        b.blockedSince = null;
        continue;
      }
      if (b.mode === 'idle') {
        if (now < b.until) continue;
        const target = this.pickTarget(b.def, v);
        if (target) {
          b.mode = 'walk';
          b.target = target;
          v.action = '';
          b.actionUntil = 0;
        } else {
          b.until = now + 1500;
        }
        continue;
      }
      // 걷기
      const t = b.target!;
      const dx = t.x - v.x;
      const dz = t.z - v.z;
      const dist = Math.hypot(dx, dz);
      const stepLen = b.def.speed * dt;
      if (dist <= Math.max(ARRIVE_DISTANCE, stepLen)) {
        v.x = t.x;
        v.z = t.z;
        this.rest(b, v, now);
        continue;
      }
      const nx = v.x + (dx / dist) * stepLen;
      const nz = v.z + (dz / dist) * stepLen;
      if (this.blocked(b.def, nx, nz)) {
        this.rest(b, v, now);
        continue;
      }
      // 사람 쪽으로 다가가는 걸음이면 그 틱은 멈춘다 (멀어지는 걸음은 괜찮다 → 겹친 채로 갇히지 않음)
      if (people.some((p) => Math.hypot(p.x - nx, p.z - nz) < VILLAGER_PLAYER_GAP && Math.hypot(p.x - nx, p.z - nz) < Math.hypot(p.x - v.x, p.z - v.z))) {
        v.moving = false;
        if (b.blockedSince === null) b.blockedSince = now;
        if (now - b.blockedSince >= BLOCKED_GIVE_UP_MS) {
          // 오래 막혔다: 잠깐 쉬었다가 다른 곳으로
          b.blockedSince = null;
          b.mode = 'idle';
          b.target = null;
          b.until = now + 300;
        }
        continue;
      }
      b.blockedSince = null;
      v.x = nx;
      v.z = nz;
      v.rotY = Math.atan2(dx, dz);
      v.moving = true;
    }
  }

  /** 누군가 말을 걸었다: 멈춰서 바라보고 반긴다 */
  talk(id: string, from: { x: number; z: number }, now: number, action: VillagerAction = 'wave'): void {
    const b = this.brains.get(id);
    const v = this.villagers.get(id);
    if (!b || !v) return;
    b.talkUntil = now + TALK_HOLD_MS;
    b.mode = 'idle';
    b.until = b.talkUntil + 1500;
    b.target = null;
    b.blockedSince = null;
    v.moving = false;
    v.rotY = Math.atan2(from.x - v.x, from.z - v.z);
    v.action = action;
    b.actionUntil = now + 2600;
  }

  position(id: string): { x: number; z: number } | null {
    const v = this.villagers.get(id);
    return v ? { x: v.x, z: v.z } : null;
  }

  private blocked(def: VillagerDef, x: number, z: number): boolean {
    if (def.space) return isCircleBlockedIn(def.space, x, z, VILLAGER_RADIUS);
    return isCircleBlocked(x, z, VILLAGER_RADIUS, this.obstacles);
  }

  private rest(b: Brain, v: VillagerState, now: number) {
    b.mode = 'idle';
    b.blockedSince = null;
    b.target = null;
    v.moving = false;
    b.until = now + 2500 + this.random() * 5000;
    // 쉬는 동안 가끔 귀여운 행동
    if (this.random() < 0.55) {
      const list = b.def.idleActions;
      v.action = list[Math.floor(this.random() * list.length)] ?? '';
      b.actionUntil = now + (v.action === 'nap' ? 4500 : 2600);
    }
  }

  /** 집 근처의 갈 수 있는 곳 (가는 길도 막히지 않은 곳) */
  private pickTarget(def: VillagerDef, from: { x: number; z: number }): { x: number; z: number } | null {
    for (let attempt = 0; attempt < 10; attempt++) {
      const a = this.random() * Math.PI * 2;
      const r = Math.sqrt(this.random()) * def.wanderRadius;
      const x = def.home.x + Math.cos(a) * r;
      const z = def.home.z + Math.sin(a) * r;
      if (Math.hypot(x - from.x, z - from.z) < 0.8) continue;
      if (this.blocked(def, x, z)) continue;
      if (!this.clearPath(def, from, { x, z })) continue;
      return { x, z };
    }
    return null;
  }

  private clearPath(def: VillagerDef, a: { x: number; z: number }, b: { x: number; z: number }): boolean {
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    const n = Math.ceil(len / 0.3);
    // 지금 이미 붙어 있는 사람은 빼고 (그 사람에게서 멀어지는 길까지 막지 않도록)
    const space = def.space ?? '';
    const people = this.people.filter((p) => (p.space ?? '') === space && Math.hypot(p.x - a.x, p.z - a.z) >= VILLAGER_PLAYER_GAP);
    for (let i = 1; i <= n; i++) {
      const k = i / n;
      const x = a.x + (b.x - a.x) * k;
      const z = a.z + (b.z - a.z) * k;
      if (this.blocked(def, x, z)) return false;
      if (people.some((p) => Math.hypot(p.x - x, p.z - z) < VILLAGER_PLAYER_GAP)) return false;
    }
    return true;
  }
}
