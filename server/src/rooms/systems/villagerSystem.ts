/**
 * 동물 주민 움직이기 (8단계). 서버가 움직이고 방 상태로 모두에게 보낸다 → 모든 사람이 같은 자리의 같은 주민을 본다.
 *
 * 하는 일
 *  - 집 근처(wanderRadius)를 천천히 산책: 갈 곳을 고르고 → 걷고 → 잠깐 쉬고 → 또 걷기
 *  - 쉬는 동안 가끔 귀여운 행동(깡총·기지개·꼬리 쫓기 등)
 *  - 누군가 말을 걸면 멈춰서 그 사람을 바라보고 반겨 준다 (TALK_HOLD_MS 동안)
 * 갈 곳은 충돌 검사(isCircleBlocked)를 통과한 곳만, 가는 길도 중간중간 검사한다 → 건물·나무·물을 뚫고 가지 않는다.
 */
import { MapSchema } from '@colyseus/schema';
import { TALK_HOLD_MS, VILLAGERS, isCircleBlocked, type VillagerAction, type VillagerDef } from '@little-forest/shared';
import { VillagerState } from '../schema/VillageState';

const VILLAGER_RADIUS = 0.4;
const ARRIVE_DISTANCE = 0.08;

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
}

export class VillagerSystem {
  private brains = new Map<string, Brain>();

  constructor(
    private villagers: MapSchema<VillagerState>,
    private random: () => number = Math.random,
  ) {}

  init(now: number): void {
    for (const def of VILLAGERS) {
      this.villagers.set(def.id, new VillagerState({ id: def.id, x: def.home.x, z: def.home.z, rotY: this.random() * Math.PI * 2, moving: false, action: '' }));
      this.brains.set(def.id, { def, mode: 'idle', until: now + 1000 + this.random() * 3000, target: null, talkUntil: 0, actionUntil: 0 });
    }
  }

  step(dt: number, now: number): void {
    for (const [id, b] of this.brains) {
      const v = this.villagers.get(id);
      if (!v) continue;
      if (b.actionUntil && now >= b.actionUntil) {
        v.action = '';
        b.actionUntil = 0;
      }
      if (now < b.talkUntil) {
        v.moving = false;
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
      if (isCircleBlocked(nx, nz, VILLAGER_RADIUS)) {
        this.rest(b, v, now);
        continue;
      }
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
    v.moving = false;
    v.rotY = Math.atan2(from.x - v.x, from.z - v.z);
    v.action = action;
    b.actionUntil = now + 2600;
  }

  position(id: string): { x: number; z: number } | null {
    const v = this.villagers.get(id);
    return v ? { x: v.x, z: v.z } : null;
  }

  private rest(b: Brain, v: VillagerState, now: number) {
    b.mode = 'idle';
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
      if (isCircleBlocked(x, z, VILLAGER_RADIUS)) continue;
      if (!this.clearPath(from, { x, z })) continue;
      return { x, z };
    }
    return null;
  }

  private clearPath(a: { x: number; z: number }, b: { x: number; z: number }): boolean {
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    const n = Math.ceil(len / 0.3);
    for (let i = 1; i <= n; i++) {
      const k = i / n;
      if (isCircleBlocked(a.x + (b.x - a.x) * k, a.z + (b.z - a.z) * k, VILLAGER_RADIUS)) return false;
    }
    return true;
  }
}
