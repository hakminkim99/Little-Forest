import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import type * as THREE from 'three';
import { CHOP_ACTION_MS, CHOP_SWINGS, MINE_ACTION_MS, MOVE_SPEED, jumpProgress, type Emote } from '@little-forest/shared';
import type { AnimalKind, AvatarMotionRef } from './types';

/** 애니메이션으로 움직일 몸의 부분들 (모델이 ref 로 채워 준다) */
export interface AvatarRig {
  root: THREE.Group | null;
  body: THREE.Group | null;
  head: THREE.Group | null;
  eyes: THREE.Group | null;
  armL: THREE.Group | null;
  armR: THREE.Group | null;
  legL: THREE.Group | null;
  legR: THREE.Group | null;
  earL: THREE.Group | null;
  earR: THREE.Group | null;
  tail: THREE.Group | null;
  /** 손에 드는 도구 (활동할 때만 보임) */
  rod: THREE.Group | null;
  can: THREE.Group | null;
  /** 도끼 (나무 베기, 업데이트 4) */
  axe: THREE.Group | null;
  /** 곡괭이 (업데이트 3-B 광석 캐기) */
  pick: THREE.Group | null;
  /** 코끼리 코 뿌리 (업데이트 6-3A, 다른 종은 null) */
  trunk: THREE.Group | null;
}

export function createEmptyRig(): AvatarRig {
  return { root: null, body: null, head: null, eyes: null, armL: null, armR: null, legL: null, legR: null, earL: null, earR: null, tail: null, rod: null, can: null, axe: null, pick: null, trunk: null };
}

/** 가끔 귀를 쫑긋하는 종 */
const TWITCH_EARS = new Set<AnimalKind>(['cat', 'fox', 'squirrel', 'raccoon', 'tiger', 'kangaroo', 'monkey']);

/** 종별 꼬리 흔들기 [크기, 빠르기]. 없으면 [0.15, 5] (토끼·곰의 작은 꼬리) */
const TAIL_WAG: Partial<Record<AnimalKind, [number, number]>> = {
  cat: [0.35, 2.4],
  fox: [0.28, 3.2],
  squirrel: [0.18, 2.8],
  raccoon: [0.22, 2.2],
  tiger: [0.3, 2.0],
  elephant: [0.4, 3.6],
  kangaroo: [0.08, 1.6],
  monkey: [0.25, 1.8],
};

/**
 * 절차적(코드로 계산하는) 애니메이션.
 * - 걷기: 통통 튀는 몸, 팔다리 교차 흔들기, 살짝 뒤뚱거림
 * - 대기: 숨쉬기, 고개 갸웃, 귀·꼬리 살랑, 가끔 눈 깜빡임
 * 걷기와 대기는 부드럽게 섞인다 (walk 0..1).
 * - 감정 표현 몸 동작: 손 흔들기, 웃기, 춤추기, 앉기. 각각 0..1 가중치로 부드럽게 들어가고 빠진다.
 */
export function useAvatarAnimation(rig: AvatarRig, motionRef: AvatarMotionRef, species: AnimalKind) {
  const state = useRef({
    phase: 0,
    walk: 0,
    blinkIn: 1.5 + Math.random() * 2,
    blinkLeft: 0,
    seed: Math.random() * 10,
    /** 감정 표현별 섞임 정도 */
    pose: Object.fromEntries(POSES.map((k) => [k, 0])) as Record<Pose, number>,
    /** 감정 표현이 시작된 뒤 흐른 시간 */
    poseTime: 0,
    lastEmote: '' as Emote | '',
    lastAction: '',
    /** 도끼질 자세에 든 도구: 나무 베기 = 도끼, 광석 캐기 = 곡괭이 (동작이 끝나 자세가 풀리는 동안에도 유지) */
    tool: 'axe' as 'axe' | 'pick',
    actionTime: 0,
    /** 몸이 바라보는 방향(월드)과 회전 속도 — 돌 때 몸을 살짝 기울인다 */
    lastYaw: null as number | null,
    turnRate: 0,
    /** 점프 자세 섞임 정도 (0..1) */
    jump: 0,
    /** 가구에 앉은 / 누운 자세 섞임 정도 (업데이트 4단계, 0..1) */
    seated: 0,
    lying: 0,
    /** 업데이트 8-3B: 기절해 주저앉은 자세 섞임 (0..1) */
    dizzy: 0,
  });

  useFrame(({ clock }, rawDt) => {
    const dt = Math.min(rawDt, 0.1);
    const s = state.current;
    const t = clock.elapsedTime + s.seed;
    const speed = Math.min(motionRef.current.speed / MOVE_SPEED, 1.3);
    // 가구에 앉거나 누워 있으면 걷기를 하지 않는다 (자세가 걷기·대기 동작보다 먼저)
    const furniture = motionRef.current.furniture ?? '';

    s.walk += ((speed > 0.08 && !furniture ? 1 : 0) - s.walk) * (1 - Math.exp(-10 * dt));
    s.phase += dt * 11 * Math.max(speed, 0.35) * s.walk;
    const w = s.walk;
    const idle = 1 - w;
    const swing = Math.sin(s.phase);

    if (rig.root) {
      // 돌 때 안쪽으로 살짝 기울이기 (걷는 중일 때만, 최대 약 8도)
      const parent = rig.root.parent;
      if (parent && dt > 0) {
        const m = parent.matrixWorld.elements;
        const yaw = Math.atan2(m[8], m[10]);
        if (s.lastYaw !== null) {
          const d = Math.atan2(Math.sin(yaw - s.lastYaw), Math.cos(yaw - s.lastYaw));
          s.turnRate += (d / dt - s.turnRate) * (1 - Math.exp(-8 * dt));
        }
        s.lastYaw = yaw;
      }
      const lean = Math.max(-0.14, Math.min(0.14, -s.turnRate * 0.035)) * w;
      // 캥거루(업데이트 6-3A)는 걷는 대신 통통 크게 뛴다
      rig.root.position.y = Math.abs(Math.sin(s.phase)) * (species === 'kangaroo' ? 0.3 : 0.09) * w;
      rig.root.rotation.x = 0.08 * w;
      rig.root.rotation.z = swing * 0.05 * w + lean;
    }
    if (rig.body) {
      const breathe = 1 + Math.sin(t * 2.2) * 0.02 * idle;
      rig.body.scale.set(1 / Math.sqrt(breathe), breathe, 1 / Math.sqrt(breathe));
    }
    if (rig.head) {
      rig.head.rotation.z = Math.sin(t * 0.8) * 0.06 * idle;
      rig.head.rotation.x = Math.sin(s.phase * 2) * 0.04 * w + Math.sin(t * 0.5) * 0.03 * idle;
      rig.head.position.y = 1.1 + Math.sin(t * 2.2 + 0.6) * 0.012 * idle;
    }
    if (species === 'kangaroo') {
      // 두 발을 모아 함께 구른다
      const kick = -Math.abs(swing) * 0.55 * w;
      if (rig.legL) rig.legL.rotation.x = kick;
      if (rig.legR) rig.legR.rotation.x = kick;
    } else {
      if (rig.legL) rig.legL.rotation.x = swing * 0.75 * w;
      if (rig.legR) rig.legR.rotation.x = -swing * 0.75 * w;
    }
    if (rig.armL) {
      rig.armL.rotation.x = -swing * 0.7 * w;
      rig.armL.rotation.z = -0.15 - Math.sin(t * 2.2) * 0.04 * idle;
    }
    if (rig.armR) {
      rig.armR.rotation.x = swing * 0.7 * w;
      rig.armR.rotation.z = 0.15 + Math.sin(t * 2.2) * 0.04 * idle;
    }

    // 귀
    if (rig.earL && rig.earR) {
      if (species === 'rabbit') {
        const flop = -0.35 * w - Math.abs(swing) * 0.15 * w; // 걸으면 귀가 뒤로 젖혀짐
        rig.earL.rotation.x = flop + Math.sin(t * 1.6) * 0.06 * idle;
        rig.earR.rotation.x = flop + Math.sin(t * 1.6 + 1.2) * 0.06 * idle;
      } else if (species === 'elephant') {
        // 부채 귀를 천천히 펄럭 (걸으면 조금 더 크게)
        const flap = Math.sin(t * 1.3) * (0.12 + 0.1 * w);
        rig.earL.rotation.y = 0.35 - flap;
        rig.earR.rotation.y = -0.35 + flap;
      } else if (TWITCH_EARS.has(species)) {
        const twitch = Math.sin(t * 0.7) > 0.97 ? Math.sin(t * 40) * 0.12 : 0; // 가끔 귀를 쫑긋
        rig.earL.rotation.x = twitch;
        rig.earR.rotation.x = -twitch * 0.5;
      }
    }
    // 꼬리
    if (rig.tail) {
      const [wag, beat] = TAIL_WAG[species] ?? [0.15, 5];
      rig.tail.rotation.y = Math.sin(t * beat) * wag + swing * 0.2 * w;
    }
    // 코끼리 코: 대기 중에는 느리게 살랑, 걸으면 걸음에 맞춰 흔들림
    if (rig.trunk) {
      rig.trunk.rotation.z = Math.sin(t * 0.9) * 0.12 * idle + swing * 0.18 * w;
      rig.trunk.rotation.x = Math.sin(t * 0.6) * 0.06 * idle;
    }

    // 감정 표현 몸 동작
    const emote = motionRef.current.emote ?? '';
    if (emote !== s.lastEmote) {
      s.lastEmote = emote;
      s.poseTime = 0;
    }
    s.poseTime += dt;
    const action = motionRef.current.action ?? '';
    if (action !== s.lastAction) {
      s.lastAction = action;
      s.actionTime = 0;
      if (action === 'chop') s.tool = 'axe';
      else if (action === 'mine') s.tool = 'pick';
    }
    s.actionTime += dt;
    const actionPose = ACTION_POSE[action];
    const blend = 1 - Math.exp(-9 * dt);
    for (const key of POSES) {
      // 걷는 동안, 가구에 앉거나 누운 동안에는 몸 동작을 하지 않는다
      const on = (key === emote || key === actionPose) && !furniture;
      const target = on ? 1 - w : 0;
      s.pose[key] += (target - s.pose[key]) * blend;
    }
    applyPoses(rig, s.pose, t, s.poseTime);
    applyActionPoses(rig, s.pose, t, s.actionTime, action === 'fishBite', s.tool === 'pick' ? MINE_SWING_S : CHOP_SWING_S);
    // 가구 자세: 걷기·대기·감정·활동 자세 위에 마지막으로 덮는다 (우선순위가 가장 높음)
    const seatBlend = 1 - Math.exp(-8 * dt);
    s.seated += ((furniture === 'sit' ? 1 : 0) - s.seated) * seatBlend;
    s.lying += ((furniture === 'lie' ? 1 : 0) - s.lying) * seatBlend;
    applyFurniturePoses(rig, s.seated, s.lying, t);
    // 업데이트 8-3B: 휘두르기·회오리 베기 (걷는 중에도 위에 덮는다), 기절 자세 (가장 마지막)
    const m = motionRef.current;
    if (m.swingAt !== undefined) applySwingPose(rig, m.swingMove ?? 'attack', (performance.now() - m.swingAt) / 1000);
    s.dizzy += ((m.dizzy ? 1 : 0) - s.dizzy) * (1 - Math.exp(-6 * dt));
    if (s.dizzy > 0.001) applyDizzyPose(rig, s.dizzy, t);
    // 점프 자세: 공중에 있는 동안만 기본 동작·감정 동작 위에 가볍게 섞는다 (몸 높이 자체는 Avatar 가 따로 올린다)
    const jumpT = jumpProgress(motionRef.current.jumpElapsed ?? Infinity);
    const jumpOn = jumpT >= 0 ? 1 : 0;
    s.jump += (jumpOn - s.jump) * (1 - Math.exp(-(jumpOn ? 20 : 12) * dt));
    if (s.jump > 0.001) applyJumpPose(rig, s.jump, jumpT < 0 ? 1 : jumpT);
    // 도구는 그 활동을 할 때만 손에 든다
    if (rig.rod) rig.rod.visible = s.pose.fish > 0.3;
    if (rig.can) rig.can.visible = s.pose.water > 0.3;
    if (rig.axe) rig.axe.visible = s.pose.chop > 0.3 && s.tool === 'axe';
    if (rig.pick) rig.pick.visible = s.pose.chop > 0.3 && s.tool === 'pick';
    const squint = Math.max(s.pose.laugh, s.pose.dance * 0.6, s.pose.cheer);
    const closed = Math.max(s.pose.nap, s.pose.stretch * 0.9);

    // 눈 깜빡임 (웃을 때는 눈을 가늘게, 낮잠·기지개는 눈을 감음)
    if (rig.eyes && closed > 0.5) {
      rig.eyes.scale.y = 0.1;
    } else if (rig.eyes && squint > 0.5) {
      rig.eyes.scale.y = 0.3;
    } else if (rig.eyes) {
      if (s.blinkLeft > 0) {
        s.blinkLeft -= dt;
        rig.eyes.scale.y = 0.12;
      } else {
        rig.eyes.scale.y = 1;
        s.blinkIn -= dt;
        if (s.blinkIn <= 0) {
          s.blinkLeft = 0.12;
          s.blinkIn = 2.2 + Math.random() * 3;
        }
      }
    }
  });
}

/**
 * 가구 자세 (업데이트 4단계). 모델 전체의 높이·눕힘은 Avatar 가 하고, 여기서는 팔다리·몸만 잡는다.
 * - 앉기: 엉덩이는 방석 위, 다리는 앞으로 쭉, 두 손은 무릎 위. 몸이 들썩이지 않게 root 는 제자리.
 * - 눕기: 다리는 곧게 살짝 벌리고, 팔은 몸 옆에 편하게. 머리는 베개를 베도록 조금 들어 올린다(모델 +z = 누우면 위).
 * 숨쉬기(몸통 크기)·눈 깜빡임은 그대로 둔다 → 가만히 있어도 살아 있는 느낌, 크게 흔들리지는 않는다.
 */
function applyFurniturePoses(rig: AvatarRig, sit: number, lie: number, t: number) {
  const { root, body, head, armL, armR, legL, legR } = rig;
  const any = Math.max(sit, lie);
  // 눕기 전용 값은 매 프레임 직접 정한다 (다른 동작이 건드리지 않는 값이라 0 으로 돌아오게)
  if (head) head.position.z = 0.2 * lie;
  if (legL) legL.rotation.z = -0.07 * lie;
  if (legR) legR.rotation.z = 0.07 * lie;
  if (any < 0.001) return;
  if (root) {
    root.position.y = mix(root.position.y, 0, any);
    root.rotation.x = mix(root.rotation.x, 0, any);
    root.rotation.z = mix(root.rotation.z, 0, any);
    root.rotation.y = mix(root.rotation.y, 0, any);
  }
  if (sit > 0.001) {
    if (legL) legL.rotation.x = mix(legL.rotation.x, -1.5, sit);
    if (legR) legR.rotation.x = mix(legR.rotation.x, -1.5, sit);
    if (armL) {
      armL.rotation.x = mix(armL.rotation.x, -0.5, sit);
      armL.rotation.z = mix(armL.rotation.z, -0.1, sit);
    }
    if (armR) {
      armR.rotation.x = mix(armR.rotation.x, -0.5, sit);
      armR.rotation.z = mix(armR.rotation.z, 0.1, sit);
    }
    if (body) body.rotation.x = mix(body.rotation.x, -0.04, sit);
    if (head) head.rotation.z = mix(head.rotation.z, Math.sin(t * 0.6) * 0.04, sit);
  }
  if (lie > 0.001) {
    if (legL) legL.rotation.x = mix(legL.rotation.x, 0, lie);
    if (legR) legR.rotation.x = mix(legR.rotation.x, 0, lie);
    if (armL) {
      armL.rotation.x = mix(armL.rotation.x, 0, lie);
      armL.rotation.z = mix(armL.rotation.z, -0.3, lie);
    }
    if (armR) {
      armR.rotation.x = mix(armR.rotation.x, 0, lie);
      armR.rotation.z = mix(armR.rotation.z, 0.3, lie);
    }
    if (body) body.rotation.x = mix(body.rotation.x, 0, lie);
    if (head) {
      head.rotation.x = mix(head.rotation.x, 0, lie);
      head.rotation.z = mix(head.rotation.z, Math.sin(t * 0.4) * 0.05, lie);
    }
  }
}

/** 업데이트 8-3B: 휘두르는 동작 길이 (초) */
export const SWING_S = 0.36;
export const WHIRL_S = 0.5;

/**
 * 업데이트 8-3B: 공격 동작.
 * - 기본 공격: 오른팔을 들었다가 앞으로 휙 내려친다 (몸도 살짝 비틂)
 * - 회오리 베기: 두 팔을 벌리고 한 바퀴 빙글 돈다
 * elapsed = 휘두른 뒤 흐른 시간 (초). 동작이 끝나면 아무것도 하지 않는다.
 */
function applySwingPose(rig: AvatarRig, move: 'attack' | 'whirl', elapsed: number) {
  const { root, body, armL, armR } = rig;
  if (move === 'whirl') {
    if (elapsed < 0 || elapsed > WHIRL_S) return;
    const p = elapsed / WHIRL_S;
    const ease = 1 - (1 - p) * (1 - p);
    const w = Math.sin(p * Math.PI); // 벌렸다가 모으기
    if (root) root.rotation.y = ease * Math.PI * 2;
    if (armL) armL.rotation.z = mix(armL.rotation.z, -1.35, w);
    if (armR) armR.rotation.z = mix(armR.rotation.z, 1.35, w);
    return;
  }
  if (elapsed < 0 || elapsed > SWING_S) {
    // 동작이 끝나면 비틀었던 몸을 바로 (다른 동작은 body.rotation.y 를 쓰지 않는다)
    if (body) body.rotation.y = 0;
    return;
  }
  const p = elapsed / SWING_S;
  // 0~0.35: 들어 올림, 0.35~0.6: 휙 내려침, 0.6~1: 제자리로
  const raise = p < 0.35 ? p / 0.35 : p < 0.6 ? 1 - (p - 0.35) / 0.25 : 0;
  const strike = p < 0.35 ? 0 : p < 0.6 ? (p - 0.35) / 0.25 : 1 - (p - 0.6) / 0.4;
  const w = Math.sin(Math.min(1, p * 1.2) * Math.PI);
  if (armR) armR.rotation.x = mix(armR.rotation.x, -2.5 * raise + 0.9 * strike, Math.max(w, 0.6));
  if (body) body.rotation.y = 0.25 * raise - 0.3 * strike;
}

/**
 * 업데이트 8-3B: 기절 자세 — 털썩 주저앉아(다리 앞으로) 고개가 어질어질 돈다. 높이는 Avatar 가 내린다.
 */
function applyDizzyPose(rig: AvatarRig, d: number, t: number) {
  const { root, head, armL, armR, legL, legR } = rig;
  if (root) {
    root.position.y = mix(root.position.y, 0, d);
    root.rotation.x = mix(root.rotation.x, 0, d);
    root.rotation.z = mix(root.rotation.z, Math.sin(t * 2.2) * 0.08, d);
  }
  if (legL) legL.rotation.x = mix(legL.rotation.x, -1.5, d);
  if (legR) legR.rotation.x = mix(legR.rotation.x, -1.5, d);
  if (armL) {
    armL.rotation.x = mix(armL.rotation.x, 0, d);
    armL.rotation.z = mix(armL.rotation.z, -0.5, d);
  }
  if (armR) {
    armR.rotation.x = mix(armR.rotation.x, 0, d);
    armR.rotation.z = mix(armR.rotation.z, 0.5, d);
  }
  if (head) {
    head.rotation.z = mix(head.rotation.z, Math.sin(t * 3.4) * 0.25, d);
    head.rotation.x = mix(head.rotation.x, 0.15 + Math.cos(t * 3.4) * 0.1, d);
  }
}

/**
 * 점프 자세: 다리를 살짝 접고 팔을 옆으로 벌린다. 올라갈 때는 고개를 살짝 들고, 내려올 때는 숙인다.
 * 공중에서는 걷기의 통통 튀는 몸짓을 줄인다.
 */
function applyJumpPose(rig: AvatarRig, j: number, t: number) {
  const { root, head, armL, armR, legL, legR } = rig;
  const rising = t < 0.5;
  if (root) root.position.y *= 1 - j;
  if (legL) legL.rotation.x = mix(legL.rotation.x, -0.55, j);
  if (legR) legR.rotation.x = mix(legR.rotation.x, 0.3, j);
  if (armL) {
    armL.rotation.z = mix(armL.rotation.z, -0.95, j);
    armL.rotation.x = mix(armL.rotation.x, -0.25, j);
  }
  if (armR) {
    armR.rotation.z = mix(armR.rotation.z, 0.95, j);
    armR.rotation.x = mix(armR.rotation.x, -0.25, j);
  }
  if (head) head.rotation.x = mix(head.rotation.x, rising ? -0.1 : 0.08, j);
}

type BodyEmote = 'wave' | 'laugh' | 'dance' | 'sit';
/** 활동·주민 행동 자세 (8단계) */
type ActionPose = 'fish' | 'gather' | 'chop' | 'throwCoin' | 'plant' | 'water' | 'cheer' | 'hop' | 'stretch' | 'spin' | 'sniff' | 'nap' | 'eat';
type Pose = BodyEmote | ActionPose;
const POSES: Pose[] = ['wave', 'laugh', 'dance', 'sit', 'fish', 'gather', 'chop', 'throwCoin', 'plant', 'water', 'cheer', 'hop', 'stretch', 'spin', 'sniff', 'nap', 'eat'];

/** 서버가 보낸 action 이름 → 자세 */
const ACTION_POSE: Record<string, Pose | undefined> = {
  fishing: 'fish',
  fishBite: 'fish',
  gather: 'gather',
  chop: 'chop',
  // 업데이트 3-B: 광석 캐기는 도끼질과 같은 자세로 곡괭이를 세 번 내려친다
  mine: 'chop',
  throwCoin: 'throwCoin',
  plant: 'plant',
  water: 'water',
  harvest: 'cheer',
  // 업데이트 8-4: 복숭아·레몬 먹기
  eat: 'eat',
  // 업데이트 10: 솥 앞에서 요리 — 허리를 숙여 휘휘 젓는 자세 (물 주기 자세를 같이 쓴다)
  cook: 'water',
  hop: 'hop',
  stretch: 'stretch',
  spin: 'spin',
  sniff: 'sniff',
  nap: 'nap',
  wave: 'wave',
  happy: 'laugh',
};

const mix = (from: number, to: number, k: number) => from + (to - from) * k;
/** 도끼질 한 번의 길이 (초). 나무 베기 동작(CHOP_ACTION_MS) 동안 CHOP_SWINGS 번 — 나무가 흔들리는 시각과 맞춘다 */
export const CHOP_SWING_S = CHOP_ACTION_MS / CHOP_SWINGS / 1000;
/** 곡괭이질 한 번의 길이 (초). 광석 캐기 동작(2.4초) 동안 세 번 — 바위에 금이 가는 시각과 맞춘다 */
export const MINE_SWING_S = MINE_ACTION_MS / 3 / 1000;
/** 동전 던지기 (업데이트 1): 팔을 뒤로 젖혔다가 이 시각(초)에 앞으로 휙 — 동전이 손을 떠나는 순간 */
export const COIN_RELEASE_S = 0.42;

/**
 * 감정 표현 자세를 기본 동작(걷기·대기) 위에 섞는다.
 * 팔은 어깨, 다리는 엉덩이가 축. 오른팔(+x)은 rotation.z 를 키우면 바깥·위로 올라간다.
 */
function applyPoses(rig: AvatarRig, pose: Record<Pose, number>, t: number, since: number) {
  const { root, body, head, armL, armR, legL, legR } = rig;

  // 손 흔들기: 오른팔을 높이 들고 좌우로
  const wv = pose.wave;
  if (wv > 0.001 && armR) {
    armR.rotation.z = mix(armR.rotation.z, 2.5 + Math.sin(since * 11) * 0.35, wv);
    armR.rotation.x = mix(armR.rotation.x, 0, wv);
    if (head) head.rotation.z = mix(head.rotation.z, -0.12, wv);
  }

  // 웃기: 배를 잡고 들썩들썩, 고개는 살짝 뒤로
  const lg = pose.laugh;
  if (lg > 0.001) {
    if (root) root.position.y = mix(root.position.y, Math.abs(Math.sin(since * 13)) * 0.05, lg);
    if (head) head.rotation.x = mix(head.rotation.x, -0.22 + Math.sin(since * 13) * 0.05, lg);
    if (armL) {
      armL.rotation.x = mix(armL.rotation.x, -0.75, lg);
      armL.rotation.z = mix(armL.rotation.z, 0.35, lg);
    }
    if (armR) {
      armR.rotation.x = mix(armR.rotation.x, -0.75, lg);
      armR.rotation.z = mix(armR.rotation.z, -0.35, lg);
    }
  }

  // 춤추기: 통통 뛰며 좌우로 흔들고, 두 팔을 번갈아 위로
  const dn = pose.dance;
  if (dn > 0.001) {
    const beat = since * 7;
    if (root) {
      root.position.y = mix(root.position.y, Math.abs(Math.sin(beat)) * 0.14, dn);
      root.rotation.z = mix(root.rotation.z, Math.sin(beat / 2) * 0.18, dn);
      root.rotation.y = mix(root.rotation.y, Math.sin(beat / 4) * 0.5, dn);
    }
    if (armL) armL.rotation.z = mix(armL.rotation.z, -(1.9 + Math.sin(beat) * 0.6), dn);
    if (armR) armR.rotation.z = mix(armR.rotation.z, 1.9 - Math.sin(beat) * 0.6, dn);
    if (legL) legL.rotation.x = mix(legL.rotation.x, Math.max(0, Math.sin(beat)) * -0.5, dn);
    if (legR) legR.rotation.x = mix(legR.rotation.x, Math.max(0, -Math.sin(beat)) * -0.5, dn);
    if (head) head.rotation.z = mix(head.rotation.z, Math.sin(beat / 2) * -0.15, dn);
  } else if (root) {
    root.rotation.y = 0;
  }

  // 앉기: 엉덩이를 바닥에 붙이고 다리를 앞으로 쭉
  const st = pose.sit;
  if (st > 0.001) {
    if (root) root.position.y = mix(root.position.y, -0.2, st);
    if (legL) legL.rotation.x = mix(legL.rotation.x, -1.45, st);
    if (legR) legR.rotation.x = mix(legR.rotation.x, -1.45, st);
    if (armL) armL.rotation.z = mix(armL.rotation.z, -0.35, st);
    if (armR) armR.rotation.z = mix(armR.rotation.z, 0.35, st);
    if (body) body.rotation.x = mix(body.rotation.x, -0.06, st);
    if (head) head.rotation.z = mix(head.rotation.z, Math.sin(t * 0.9) * 0.1, st);
  } else if (body) {
    body.rotation.x = 0;
  }
}

/**
 * 활동·주민 행동 자세.
 * 팔은 rotation.x 를 음수로 하면 앞으로 들린다 (-1.6 ≈ 수평으로 앞).
 */
function applyActionPoses(rig: AvatarRig, pose: Record<Pose, number>, t: number, since: number, bite: boolean, swingS = CHOP_SWING_S) {
  const { root, body, head, armL, armR, legL, legR, earL, earR } = rig;

  // 낚시: 두 손으로 낚싯대를 앞으로. 입질이 오면 낚싯대가 파르르
  const fs = pose.fish;
  if (fs > 0.001) {
    const jerk = bite ? Math.sin(since * 40) * 0.12 : Math.sin(t * 1.3) * 0.03;
    if (armR) {
      armR.rotation.x = mix(armR.rotation.x, -1.95 + jerk, fs);
      armR.rotation.z = mix(armR.rotation.z, 0.05, fs);
    }
    if (armL) {
      armL.rotation.x = mix(armL.rotation.x, -1.55 + jerk, fs);
      armL.rotation.z = mix(armL.rotation.z, 0.45, fs);
    }
    if (head) head.rotation.x = mix(head.rotation.x, 0.12, fs);
  }

  // 채집: 앞으로 손을 쭉 뻗어 톡 따기
  const ga = pose.gather;
  if (ga > 0.001) {
    const pick = Math.sin(Math.min(since, 1) * Math.PI * 2) * 0.25;
    if (armR) armR.rotation.x = mix(armR.rotation.x, -1.35 + pick, ga);
    if (armL) armL.rotation.x = mix(armL.rotation.x, -1.2 - pick, ga);
    if (body) body.rotation.x = mix(body.rotation.x, 0.15, ga);
    if (head) head.rotation.x = mix(head.rotation.x, 0.2, ga);
  }

  // 나무 베기 (업데이트 4): 두 손으로 도끼를 머리 위로 들었다가 쿵! 세 번 내려친다 (한 번에 약 0.65초)
  const ch0 = pose.chop;
  if (ch0 > 0.001) {
    const phase = (since % swingS) / swingS; // 0~1
    // 0~0.6: 천천히 들어 올림, 0.6~0.75: 빠르게 내려침, 나머지: 잠깐 멈춤
    const up = phase < 0.6 ? phase / 0.6 : phase < 0.75 ? 1 - (phase - 0.6) / 0.15 : 0;
    const eased = up * up * (3 - 2 * up);
    const armX = mix(-0.7, -2.7, eased);
    if (armR) {
      armR.rotation.x = mix(armR.rotation.x, armX, ch0);
      armR.rotation.z = mix(armR.rotation.z, 0.15, ch0);
    }
    if (armL) {
      armL.rotation.x = mix(armL.rotation.x, armX + 0.1, ch0);
      armL.rotation.z = mix(armL.rotation.z, -0.15, ch0);
    }
    if (body) body.rotation.x = mix(body.rotation.x, mix(0.22, -0.12, eased), ch0);
    if (head) head.rotation.x = mix(head.rotation.x, 0.15, ch0);
  }

  // 동전 던지기 (업데이트 1): 오른팔을 뒤로 젖혔다가 분수 쪽으로 휙 튕겨 던지고, 잠깐 손을 앞으로 둔 채 바라본다
  const tc = pose.throwCoin;
  if (tc > 0.001) {
    const wind = Math.min(since / 0.3, 1); // 0~0.3초: 뒤로 젖히기
    const fling = since < 0.3 ? 0 : Math.min((since - 0.3) / (COIN_RELEASE_S - 0.3 + 0.06), 1); // 앞으로 휙
    const back = wind * wind * (3 - 2 * wind);
    const fwd = fling * fling * (3 - 2 * fling);
    const armX = mix(mix(-0.2, 0.75, back), -2.05, fwd);
    if (armR) {
      armR.rotation.x = mix(armR.rotation.x, armX, tc);
      armR.rotation.z = mix(armR.rotation.z, 0.25, tc);
    }
    if (armL) armL.rotation.x = mix(armL.rotation.x, mix(0, -0.6, back) * (1 - fwd) + 0.25 * fwd, tc);
    if (body) body.rotation.x = mix(body.rotation.x, mix(-0.1 * back, 0.14, fwd), tc);
    if (head) head.rotation.x = mix(head.rotation.x, mix(-0.12, 0.05, fwd), tc);
  }

  // 심기: 쪼그려 앉아 두 손으로 흙을 토닥토닥
  const pl = pose.plant;
  if (pl > 0.001) {
    const pat = Math.abs(Math.sin(since * 9)) * 0.3;
    if (root) root.position.y = mix(root.position.y, -0.12, pl);
    if (legL) legL.rotation.x = mix(legL.rotation.x, -0.7, pl);
    if (legR) legR.rotation.x = mix(legR.rotation.x, -0.7, pl);
    if (armR) armR.rotation.x = mix(armR.rotation.x, -0.9 + pat, pl);
    if (armL) armL.rotation.x = mix(armL.rotation.x, -0.9 + (0.3 - pat), pl);
    if (head) head.rotation.x = mix(head.rotation.x, 0.3, pl);
  }

  // 물 주기: 물뿌리개를 앞으로 기울여 졸졸
  const wa = pose.water;
  if (wa > 0.001) {
    if (armR) {
      armR.rotation.x = mix(armR.rotation.x, -1.25 + Math.sin(since * 3) * 0.08, wa);
      armR.rotation.z = mix(armR.rotation.z, 0.1, wa);
    }
    if (head) head.rotation.x = mix(head.rotation.x, 0.22, wa);
  }

  // 업데이트 8-4 냠냠: 두 손을 입가로 모으고 고개를 끄덕끄덕 (작게)
  const et = pose.eat;
  if (et > 0.001) {
    const chew = Math.sin(since * 16);
    if (armL) {
      armL.rotation.x = mix(armL.rotation.x, -1.5, et);
      armL.rotation.z = mix(armL.rotation.z, 0.45, et);
    }
    if (armR) {
      armR.rotation.x = mix(armR.rotation.x, -1.5, et);
      armR.rotation.z = mix(armR.rotation.z, -0.45, et);
    }
    if (head) head.rotation.x = mix(head.rotation.x, 0.12 + chew * 0.06, et);
    if (root) root.position.y = mix(root.position.y, Math.abs(chew) * 0.025, et);
  }

  // 얻었다! 두 팔을 번쩍 들고 통통
  const ch = pose.cheer;
  if (ch > 0.001) {
    if (root) root.position.y = mix(root.position.y, Math.abs(Math.sin(since * 10)) * 0.12, ch);
    if (armL) armL.rotation.z = mix(armL.rotation.z, -2.6, ch);
    if (armR) armR.rotation.z = mix(armR.rotation.z, 2.6, ch);
  }

  // 깡총 (토끼·여우)
  const hp = pose.hop;
  if (hp > 0.001) {
    const k = Math.max(0, Math.sin(since * 8));
    if (root) root.position.y = mix(root.position.y, k * 0.32, hp);
    if (legL) legL.rotation.x = mix(legL.rotation.x, -k * 0.5, hp);
    if (legR) legR.rotation.x = mix(legR.rotation.x, -k * 0.5, hp);
    if (earL) earL.rotation.x = mix(earL.rotation.x, -k * 0.4, hp);
    if (earR) earR.rotation.x = mix(earR.rotation.x, -k * 0.4, hp);
  }

  // 기지개 (곰): 두 팔을 하늘로 쭉, 몸을 늘리며 하품
  const st = pose.stretch;
  if (st > 0.001) {
    const reach = Math.min(1, since / 0.8);
    if (armL) armL.rotation.z = mix(armL.rotation.z, -2.9 * reach, st);
    if (armR) armR.rotation.z = mix(armR.rotation.z, 2.9 * reach, st);
    if (body) body.scale.y = mix(body.scale.y, 1.06, st);
    if (head) head.rotation.x = mix(head.rotation.x, -0.3, st);
  }

  // 꼬리 쫓아 빙글빙글 (여우)
  const sp = pose.spin;
  if (sp > 0.001 && root) {
    root.rotation.y = mix(root.rotation.y, since * 6, sp);
    root.position.y = mix(root.position.y, Math.abs(Math.sin(since * 12)) * 0.05, sp);
  }

  // 킁킁 냄새 맡기
  const sn = pose.sniff;
  if (sn > 0.001 && head) {
    head.rotation.x = mix(head.rotation.x, 0.35 + Math.sin(since * 22) * 0.04, sn);
    head.rotation.y = mix(head.rotation.y, Math.sin(since * 2) * 0.4, sn);
  } else if (head) {
    head.rotation.y = 0;
  }

  // 꾸벅꾸벅 졸기 (곰)
  const np = pose.nap;
  if (np > 0.001 && head) {
    head.rotation.x = mix(head.rotation.x, 0.25 + Math.max(0, Math.sin(since * 1.4)) * 0.2, np);
    head.rotation.z = mix(head.rotation.z, 0.15, np);
  }
}
