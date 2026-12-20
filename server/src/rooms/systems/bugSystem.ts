/**
 * 업데이트 22-C: 마을 곤충의 등장·사라짐 — 마을(VillageRoom) 하나에 하나.
 *
 * 규칙
 *  - 곤충은 마을 공간에만 나온다 (집·광산·모험의 숲·숨바꼭질 숲에는 없다). 동시에 최대 BUG_MAX_ACTIVE 마리.
 *  - 어떤 자리에 어떤 곤충이 나오는지는 서버 시각(gameTimeAt·weatherAt)과 서버 난수로만 정한다.
 *  - 곤충 하나는 자리·종류·씨앗값·생긴 시각만 방 상태(VillageState.bugs)에 둔다. 돌아다니는 위치는
 *    shared 의 bugPositionAt 으로 서버·클라가 같은 값을 계산한다 (위치를 매번 보내지 않는다).
 *  - 상태는 서버 메모리에만 둔다. DB 는 잡았을 때 한 번만 (lf_bug_catch). 방이 새로 열리면 처음부터 다시 나온다.
 *  - 타이머를 곤충마다 만들지 않는다: 서버 틱마다 step(now).
 *
 * 잡기 (한 번)
 *  1. take(bugId)     — 동기. 아직 있으면 방 상태에서 빼고 true. 같은 곤충에 동시에 와도 하나만 true.
 *  2. (DB 저장)
 *  3. 성공: confirm(bugId) → 그 자리가 다시 채워질 시각을 정한다 / 실패: restore(bugId) → 그대로 되돌린다
 */
import type { MapSchema } from '@colyseus/schema';
import {
  BUG_LIFETIME_MS,
  BUG_MAX_ACTIVE,
  BUG_RESPAWN_MS,
  BUG_SPOTS,
  gameTimeAt,
  getBugSpot,
  rollBugAt,
  weatherAt,
  type BugInstance,
  type Random,
} from '@little-forest/shared';
import { BugState } from '../schema/VillageState';

export interface BugClock {
  now(): number;
  random: Random;
  /** 수명 (없으면 BUG_LIFETIME_MS 사이 무작위) */
  lifetimeMs?: (random: Random) => number;
  /** 자리가 다시 채워지기까지 (없으면 BUG_RESPAWN_MS 사이 무작위) */
  respawnMs?: (random: Random) => number;
  /** 곤충이 생기거나 사라진 뒤 (방이 사람마다 보이는 곤충을 다시 정한다) */
  onChange?(): void;
}

const between = (random: Random, r: { min: number; max: number }) => r.min + random() * (r.max - r.min);

export class BugSystem {
  private seq = 0;
  /** bugId → 사라질 서버 시각 */
  private expireAt = new Map<string, number>();
  /** spotId → 이 시각 전에는 새 곤충을 놓지 않는다 */
  private spotReadyAt = new Map<string, number>();
  /** 잡는 중이라 방 상태에서 뺀 곤충 (저장 실패면 되돌린다) */
  private taken = new Map<string, { state: BugInstance; expireAt: number }>();

  constructor(
    /** 방 상태의 bugs (마을 공간 사람의 view 에만 들어간다) */
    private bugs: MapSchema<BugState>,
    private clock: BugClock,
  ) {}

  /** 지금 나와 있는 곤충 (잡는 중인 것은 빼고) */
  get(bugId: string): BugInstance | undefined {
    const b = this.bugs.get(bugId);
    return b ? { spotId: b.spotId, bugId: b.bugId, seed: b.seed, spawnedAt: b.spawnedAt } : undefined;
  }

  get size(): number {
    return this.bugs.size;
  }

  /** 서버 틱마다: 수명이 다한 곤충을 없애고, 빈자리에 하나씩 새로 놓는다 */
  step(now: number = this.clock.now()): void {
    let changed = false;
    for (const [id, at] of this.expireAt) {
      if (at > now) continue;
      const b = this.bugs.get(id);
      this.expireAt.delete(id);
      if (b) {
        this.spotReadyAt.set(b.spotId, now + this.respawn());
        this.bugs.delete(id);
        changed = true;
      }
    }
    if (this.bugs.size + this.taken.size < BUG_MAX_ACTIVE && this.spawnOne(now)) changed = true;
    if (changed) this.clock.onChange?.();
  }

  /** 빈자리 하나에 지금 조건에 맞는 곤충을 놓는다. 놓을 곳·곤충이 없으면 false */
  private spawnOne(now: number): boolean {
    const used = new Set<string>();
    for (const b of this.bugs.values()) used.add(b.spotId);
    for (const t of this.taken.values()) used.add(t.state.spotId);
    const time = gameTimeAt(now);
    const weather = weatherAt(now);
    const free = BUG_SPOTS.filter((s) => !used.has(s.id) && (this.spotReadyAt.get(s.id) ?? 0) <= now);
    // 무작위 순서로 보면서 지금 나올 곤충이 있는 첫 자리에 놓는다
    for (let left = free.length; left > 0; left--) {
      const i = Math.floor(this.clock.random() * left);
      const spot = free[i];
      free[i] = free[left - 1];
      const bugId = rollBugAt(this.clock.random, spot.kind, time, weather);
      if (!bugId) continue;
      const id = `bug${++this.seq}`;
      const state = new BugState();
      state.spotId = spot.id;
      state.bugId = bugId;
      state.seed = Math.floor(this.clock.random() * 1_000_000);
      state.spawnedAt = now;
      this.bugs.set(id, state);
      this.expireAt.set(id, now + (this.clock.lifetimeMs ? this.clock.lifetimeMs(this.clock.random) : between(this.clock.random, BUG_LIFETIME_MS)));
      return true;
    }
    return false;
  }

  private respawn(): number {
    return this.clock.respawnMs ? this.clock.respawnMs(this.clock.random) : between(this.clock.random, BUG_RESPAWN_MS);
  }

  /** 잡기: 아직 있으면 방 상태에서 빼고 true (동기 — 같은 곤충은 한 사람만) */
  take(bugId: string): boolean {
    const b = this.get(bugId);
    if (!b || !getBugSpot(b.spotId)) return false;
    this.taken.set(bugId, { state: b, expireAt: this.expireAt.get(bugId) ?? this.clock.now() });
    this.expireAt.delete(bugId);
    this.bugs.delete(bugId);
    this.clock.onChange?.();
    return true;
  }

  /** 잡기 저장 성공: 그 자리가 다시 채워질 시각을 정한다 */
  confirm(bugId: string): void {
    const t = this.taken.get(bugId);
    if (!t) return;
    this.taken.delete(bugId);
    this.spotReadyAt.set(t.state.spotId, this.clock.now() + this.respawn());
  }

  /** 잡기 저장 실패: 곤충을 그대로 되돌린다 (같은 길을 계속 돌아다닌다) */
  restore(bugId: string): void {
    const t = this.taken.get(bugId);
    if (!t) return;
    this.taken.delete(bugId);
    const state = new BugState();
    state.spotId = t.state.spotId;
    state.bugId = t.state.bugId;
    state.seed = t.state.seed;
    state.spawnedAt = t.state.spawnedAt;
    this.bugs.set(bugId, state);
    this.expireAt.set(bugId, Math.max(t.expireAt, this.clock.now() + 5_000));
    this.clock.onChange?.();
  }

  dispose(): void {
    this.expireAt.clear();
    this.spotReadyAt.clear();
    this.taken.clear();
  }
}
