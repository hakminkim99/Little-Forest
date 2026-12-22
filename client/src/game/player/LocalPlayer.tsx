import { useOutfitStore } from '../../outfits/outfitStore';
import { friendsPanelOpen } from '../../friends/friendsStore';
import { villagerGiftOpen } from '../../friendship/friendshipStore';
import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import type * as THREE from 'three';
import {
  INPUT_DT,
  MovementPredictor,
  SPAWN_POINTS,
  approachHeight,
  groundHeightAt,
  getHouseInterior,
  isBattleSpace,
  lerpAngle,
  movementOptionsFor,
  titleLabel,
  type HouseInterior,
  type AvatarAppearance,
} from '@little-forest/shared';
import { Avatar } from '../avatar/Avatar';
import { useActivityStore, villagerTargets } from '../../activity/activityStore';
import { useProgressStore } from '../../progress/progressStore';
import { useQuestStore } from '../../quest/questStore';
import { updateListener } from '../../sound/soundscape';
import type { AvatarMotion } from '../avatar/types';
import { cameraFocus, setCameraFollow } from '../camera/cameraFocus';
import { keyboardInput } from '../../input/keyboardInput';
import { combineMoves, touchInput } from '../../input/touchInput';
import { useUiStore } from '../../store/uiStore';
import { useNetworkStore } from '../../net/networkStore';
import { useSocialStore } from '../../social/socialStore';
import { getVillageConnection } from '../../net/villageConnection';
import { findInteractable, localFacing, localPose } from '../interaction/interactables';
import { localJump } from './localJump';
import { SELF_POSE_KEY, writeOwnerPose } from '../pets/ownerPoses';
import { isSpaceTransitioning } from '../space/spaceTransition';
import { clearFurniturePending } from '../interaction/furniturePending';
import { furniturePoseFromKey, seatKeyOf } from '../avatar/furniturePose';
import { swings } from '../combat/combatFx';
import { isSelfFainted, useCombatStore, useGear } from '../combat/combatStore';
import { hidePoseRequest, useHideSeekStore } from '../../hideseek/hideSeekStore';
import { isHideFrozen, showHiddenSelf } from '../../hideseek/hideSeekModel';
import { villageMovementOptions } from './villageColliders';

const TURN_RATE = 14; // 이동 방향으로 몸을 돌리는 빠르기
/** 서버 보정이 이보다 크면 부드럽게 끌지 않고 바로 옮긴다 */
const SNAP_DISTANCE = 2;
/** 작은 보정을 화면에서 녹여 없애는 빠르기 */
const CORRECTION_DECAY = 12;
/** 앉기·일어나기로 자리가 바뀔 때 이보다 가까우면 미끄러지듯 옮기고, 멀면 바로 옮긴다 */
const SEAT_SLIDE_MAX = 3.5;

/**
 * 내 캐릭터 (서버 권위 + 예측 이동).
 * 1/30초마다: 키 입력 → 카메라 기준 방향 → 바로 내 화면에서 이동(예측) + 같은 입력을 서버로 전송.
 * 서버가 확정 위치를 보내면 MovementPredictor 가 아직 처리 안 된 입력만 다시 적용해 맞춘다.
 * 서버와 같은 규칙(shared/stepMovement)이라 보통은 보정이 0 이다.
 * 서버가 없으면(혼자 걷기 모드) 예측 이동만으로 3단계처럼 걸을 수 있다.
 */
export function LocalPlayer({ appearance }: { appearance: AvatarAppearance }) {
  const group = useRef<THREE.Group>(null);
  const motion = useRef<AvatarMotion>({ speed: 0 });
  const sim = useRef({
    predictor: new MovementPredictor(SPAWN_POINTS[0]),
    /** 직전 이동 단계의 위치 (단계 사이를 부드럽게 그리기 위함) */
    prev: { x: SPAWN_POINTS[0].x, z: SPAWN_POINTS[0].z },
    accumulator: 0,
    /** 서버 보정으로 생긴 화면상의 어긋남 (서서히 0 으로) */
    offset: { x: 0, z: 0 },
    rotY: 0,
    lastInteractCheck: 0,
    drawn: { x: SPAWN_POINTS[0].x, z: SPAWN_POINTS[0].z },
    /** 그리는 발 높이 (나무다리 위에서는 발판 윗면, shared/world/height.ts) */
    drawnY: 0,
    /** 다음 프레임에 발 높이를 부드럽게 잇지 않고 바로 맞춘다 (입장·큰 보정) */
    snapY: true,
    lastCorrection: 0,
    sentInputs: 0,
    /** 내가 있는 공간 ('' = 마을). 서버가 바꾸면 예측 이동의 벽·이동 범위도 바꾼다 */
    space: '',
    /** 예측 이동에 쓰고 있는 실내 (개인 집 배치가 나중에 도착·변경되면 규칙을 다시 맞춘다) */
    interior: null as HouseInterior | null,
    /** 가구 사용 상태 ('' = 서 있음). 서버가 바꾸면 그 자리로 예측 위치를 맞춘다 */
    seat: '',
    /** 서지 않고 돌아설 방향 (앉기·일어나기 때 서버가 정한 방향, null = 없음) */
    wantRot: null as number | null,
  });
  const selfEmote = useNetworkStore((s) => s.players.find((p) => p.isSelf)?.emote ?? '');
  // 업데이트 10: 내 이름표 칭호 (서버가 정한 값)
  const selfTitle = useNetworkStore((s) => s.players.find((p) => p.isSelf)?.title ?? '');
  const selfAction = useNetworkStore((s) => s.players.find((p) => p.isSelf)?.action ?? '');
  // 가구에 앉거나 누운 모습 (위치·방향·높이 모두 서버가 정한 자리 = 공용 가구 데이터)
  const seatKey = useNetworkStore((s) => seatKeyOf(s.players.find((p) => p.isSelf)));
  const furniture = useMemo(() => furniturePoseFromKey(seatKey), [seatKey]);
  const selfSessionId = useNetworkStore((s) => s.selfSessionId);
  // 업데이트 8-3B: 기절 (HP 0)
  const dizzy = useCombatStore((s) => !!s.self && s.self.maxHp > 0 && s.self.hp <= 0);
  const chat = useSocialStore((s) => (selfSessionId ? s.bubbles[selfSessionId] : undefined) ?? null);
  // 업데이트 8-3C: 내 장비 (모험의 숲에서는 칼을 손에, 마을에서는 등에)
  const gear = useGear(selfSessionId);
  const inForest = useNetworkStore((s) => isBattleSpace(s.selfSpace));
  // 업데이트 22-A: 내가 입은 옷 (방 상태 = 서버가 정한 값)
  const selfHat = useNetworkStore((s) => s.players.find((p) => p.isSelf)?.hat ?? '');
  const selfTop = useNetworkStore((s) => s.players.find((p) => p.isSelf)?.top ?? '');
  const selfAcc = useNetworkStore((s) => s.players.find((p) => p.isSelf)?.acc ?? '');
  const selfBottom = useNetworkStore((s) => s.players.find((p) => p.isSelf)?.bottom ?? '');
  const modelAppearance = useMemo(
    () => ({ ...appearance, gear: { weapon: gear.weapon, armor: gear.armor, inHand: inForest, plus: gear.weaponPlus ?? 0 }, outfit: { hat: selfHat, top: selfTop, acc: selfAcc, bottom: selfBottom } }),
    [appearance, gear.weapon, gear.armor, gear.weaponPlus, inForest, selfHat, selfTop, selfAcc, selfBottom],
  );

  useEffect(() => {
    const g = group.current;
    if (!g) return;
    g.position.set(sim.current.drawn.x, 0, sim.current.drawn.z);
    setCameraFollow(g);
    return () => setCameraFollow(null);
  }, []);

  useFrame(({ clock }, rawDt) => {
    const g = group.current;
    if (!g) return;
    const dt = Math.min(rawDt, 0.1);
    const s = sim.current;
    const ui = useUiStore.getState();
    const connection = getVillageConnection();

    // 개인 집: 공간은 그대로인데 실내 배치가 나중에 도착했거나(다른 창에서 넘겨받음) 바뀌었으면 예측 이동 규칙을 다시 맞춘다
    const interiorNow = s.space ? getHouseInterior(s.space) : null;
    if (interiorNow !== s.interior) {
      s.interior = interiorNow;
      s.predictor.setOptions(movementOptionsFor(s.space));
    }

    // 업데이트 9: 마을에서는 주민·장식물에도 부딪힌다 (서버와 같은 공용 함수로 만든 충돌체, 주민은 서버가 보낸 최신 자리)
    if (!s.space) s.predictor.setOptions(villageMovementOptions(villagerTargets.values(), useProgressStore.getState().decorations));

    // 0) 서버 확정값 반영
    const update = connection?.takeSelfUpdate();
    if (update) {
      const spaceChanged = update.space !== s.space;
      if (spaceChanged) {
        // 집 입장·퇴장: 서버와 같은 공간 규칙(실내 벽·범위 / 마을)으로 예측한다
        s.space = update.space;
        s.interior = getHouseInterior(update.space);
        s.predictor.setOptions(update.space ? movementOptionsFor(update.space) : villageMovementOptions(villagerTargets.values(), useProgressStore.getState().decorations));
        s.rotY = update.rotY;
      }
      const seatChanged = update.seat !== s.seat;
      if (seatChanged) {
        s.seat = update.seat;
        clearFurniturePending();
      }
      if (seatChanged && !update.fresh && !spaceChanged) {
        // 앉기·일어나기: 서버가 정한 자리(앉은 자리 / 가구 바깥의 설 자리)로 예측 위치를 통째로 맞춘다.
        // 화면에서는 지금 보이는 곳에서 그 자리로 미끄러지듯 옮겨 카메라가 툭 튀지 않게 한다.
        const before = s.drawn;
        s.predictor.reset(update, update.lastInputSeq);
        s.prev = { ...s.predictor.position };
        const dx = before.x - s.predictor.position.x;
        const dz = before.z - s.predictor.position.z;
        s.offset = Math.hypot(dx, dz) < SEAT_SLIDE_MAX ? { x: dx, z: dz } : { x: 0, z: 0 };
        s.accumulator = 0;
        s.wantRot = update.rotY;
        localFacing.target = null;
      } else if (update.fresh || spaceChanged) {
        // 새로 입장 / 공간이 바뀜: 서버가 정한 자리(입장 지점·마지막 위치·문 앞)로 바로 이동
        s.predictor.reset(update, update.lastInputSeq);
        s.prev = { ...s.predictor.position };
        s.offset = { x: 0, z: 0 };
        s.accumulator = 0;
        s.snapY = true;
        localJump.reset();
      } else {
        const before = { ...s.predictor.position };
        s.lastCorrection = s.predictor.reconcile(update, update.lastInputSeq);
        const dx = s.predictor.position.x - before.x;
        const dz = s.predictor.position.z - before.z;
        if (s.lastCorrection > SNAP_DISTANCE) {
          s.offset = { x: 0, z: 0 };
          s.prev = { ...s.predictor.position };
          s.snapY = true;
        } else if (s.lastCorrection > 1e-6) {
          // 보정만큼 화면 위치를 뒤로 물려 두었다가 서서히 따라가게 → 툭 튀지 않음
          s.offset.x -= dx;
          s.offset.z -= dz;
          s.prev.x += dx;
          s.prev.z += dz;
        }
      }
    }

    // 업데이트 20-C: 서버가 같은 숲 안에서 내 자리를 옮겼다 (숨기·나오기·정자로 돌아오기) → 예측 이동을 그 자리로 맞춘다
    const hidePose = hidePoseRequest.pending;
    if (hidePose) {
      hidePoseRequest.pending = null;
      s.predictor.reset(hidePose, hidePose.lastInputSeq);
      s.prev = { ...s.predictor.position };
      s.offset = { x: 0, z: 0 };
      s.accumulator = 0;
      s.snapY = true;
      s.rotY = hidePose.rotY;
      s.wantRot = hidePose.rotY;
      localFacing.target = null;
    }

    // 1) 입력 (메뉴가 열려 있거나 다른 창에 넘겨준 상태면 멈춤)
    const status = useNetworkStore.getState().status;
    // 주민과 대화하는 동안에도 멈춰 선다
    const talking = Boolean(useActivityStore.getState().dialogue) || Boolean(useQuestStore.getState().panel);
    // 집에 들어가거나 나오는 화면 전환 중에도 멈춘다
    // 가구에 앉거나 누워 있는 동안에도 (일어나기는 E·상호작용 버튼으로)
    const seated = s.seat !== '';
    // 업데이트 8-3B: 기절(HP 0) 중에도 (서버도 입력을 버린다)
    const frozen = ui.menuOpen || ui.adminOpen || ui.bagOpen || ui.questJournalOpen || ui.minimapOpen || ui.shopOpen || ui.smithOpen || ui.cookOpen || friendsPanelOpen() || villagerGiftOpen() || useOutfitStore.getState().panelOpen || talking || status === 'replaced' || isSpaceTransitioning() || seated || isSelfFainted() || isHideFrozen(useHideSeekStore.getState().state);
    // 키보드 + 모바일 조이스틱 (PC 에서는 조이스틱이 없어 0). 같은 입력 흐름으로 서버에 보낸다
    const input = frozen ? { x: 0, forward: 0 } : combineMoves(keyboardInput.getMove(), touchInput.getMove());
    const yaw = cameraFocus.yaw;
    // 카메라는 캐릭터에서 (sin yaw, cos yaw) 쪽에 있으므로 화면 안쪽(앞) = (-sin, -cos), 오른쪽 = (cos, -sin)
    const dir = {
      x: input.forward * -Math.sin(yaw) + input.x * Math.cos(yaw),
      z: input.forward * -Math.cos(yaw) + input.x * -Math.sin(yaw),
    };
    const pressing = Math.hypot(dir.x, dir.z) > 0.01;

    // 2) 고정 간격(1/30초)으로 이동 + 서버 전송
    s.accumulator += dt;
    let steps = 0;
    while (s.accumulator >= INPUT_DT && steps < 6) {
      s.accumulator -= INPUT_DT;
      steps++;
      s.prev = { ...s.predictor.position };
      if (pressing) {
        const sent = s.predictor.applyInput(dir.x, dir.z);
        connection?.sendInput(sent);
        s.sentInputs++;
      }
    }
    if (steps === 6) s.accumulator = 0; // 너무 오래 멈췄던 프레임: 밀린 시간은 버림

    // 3) 화면 위치 = 두 이동 단계 사이 보간 + 남은 보정
    const k = Math.min(1, s.accumulator / INPUT_DT);
    const decay = Math.exp(-CORRECTION_DECAY * dt);
    s.offset.x *= decay;
    s.offset.z *= decay;
    const x = s.prev.x + (s.predictor.position.x - s.prev.x) * k + s.offset.x;
    const z = s.prev.z + (s.predictor.position.z - s.prev.z) * k + s.offset.z;
    // 자리로 미끄러져 가는 동안은 걷는 동작을 하지 않는다
    motion.current.speed = seated ? 0 : dt > 0 ? Math.hypot(x - s.drawn.x, z - s.drawn.z) / dt : 0;
    s.drawn = { x, z };

    // 4) 회전: 누르고 있는 방향을 바라본다 (벽에 막혀도 방향은 바뀜)
    //    인사할 때는 상대 쪽으로 돌아선다 (움직이기 시작하면 취소)
    if (pressing) {
      localFacing.target = null;
      s.wantRot = null;
      s.rotY = lerpAngle(s.rotY, Math.atan2(dir.x, dir.z), 1 - Math.exp(-TURN_RATE * dt));
    } else if (s.wantRot !== null) {
      // 앉은 자리·일어난 자리에서 서버가 정한 쪽으로 돌아선다 (앉아 있는 동안은 계속 그 방향)
      s.rotY = lerpAngle(s.rotY, s.wantRot, 1 - Math.exp(-TURN_RATE * dt));
      if (!seated && Math.abs(Math.atan2(Math.sin(s.wantRot - s.rotY), Math.cos(s.wantRot - s.rotY))) < 0.02) s.wantRot = null;
    } else if (localFacing.target) {
      const want = Math.atan2(localFacing.target.x - x, localFacing.target.z - z);
      s.rotY = lerpAngle(s.rotY, want, 1 - Math.exp(-TURN_RATE * dt));
      if (Math.abs(Math.atan2(Math.sin(want - s.rotY), Math.cos(want - s.rotY))) < 0.02) localFacing.target = null;
    }
    // 발 높이: 땅은 0, 다리·경사로 위는 발판 윗면. 걷기 애니메이션의 몸 흔들림은 아바타 안쪽(root)에서 따로 더해진다
    const groundY = groundHeightAt(x, z);
    s.drawnY = s.snapY ? groundY : approachHeight(s.drawnY, groundY, dt);
    s.snapY = false;
    g.position.set(x, s.drawnY, z);
    g.rotation.y = s.rotY;
    // 업데이트 20-C: 숨어 있는 동안은 몸을 낮춰 웅크린다 ("나를 못 찾겠지~")
    const squat = showHiddenSelf(useHideSeekStore.getState().state) ? 0.62 : 1;
    g.scale.y += (squat - g.scale.y) * (1 - Math.exp(-10 * dt));
    // 점프 높이는 지면 높이와 따로 더한다: 아바타 안쪽 묶음만 들어 올리므로 카메라(g 를 따라감)는 흔들리지 않는다
    const now = performance.now();
    const jumpY = localJump.offset(now);
    motion.current.jumpY = jumpY;
    motion.current.jumpElapsed = localJump.elapsed(now);
    // 업데이트 8-3B: 내가 휘두르는 모습 (누른 순간 바로)
    const swing = swings.get(useNetworkStore.getState().selfSessionId ?? SELF_POSE_KEY);
    if (swing) {
      motion.current.swingAt = swing.at;
      motion.current.swingMove = swing.move;
    }
    localPose.x = x;
    localPose.z = z;
    localPose.rotY = s.rotY;
    // 업데이트 6-1B: 내 반려동물이 따라올 위치
    writeOwnerPose(SELF_POSE_KEY, x, s.drawnY, z, s.rotY, motion.current.speed);
    updateListener(x, z);

    // 5) 주변 상호작용 대상 (0.15초마다)
    if (clock.elapsedTime - s.lastInteractCheck > 0.15) {
      s.lastInteractCheck = clock.elapsedTime;
      ui.setInteractTarget(findInteractable(x, z));
    }

    if (import.meta.env.DEV) {
      (window as unknown as { __lfPlayer?: object }).__lfPlayer = {
        x,
        z,
        y: s.drawnY,
        groundY,
        jumpY,
        /** 화면에 보이는 발 높이 = 지면 + 점프 */
        footY: s.drawnY + jumpY,
        rotY: s.rotY,
        speed: motion.current.speed,
        predicted: { ...s.predictor.position },
        pendingInputs: s.predictor.pendingCount,
        lastCorrection: s.lastCorrection,
        sentInputs: s.sentInputs,
        space: s.space,
        seat: s.seat,
      };
    }
  });

  return (
    <group ref={group}>
      <Avatar appearance={modelAppearance} motionRef={motion} isLocal emote={selfEmote} chat={chat} action={selfAction} furniture={furniture} dizzy={dizzy} title={titleLabel(selfTitle)} />
    </group>
  );
}
