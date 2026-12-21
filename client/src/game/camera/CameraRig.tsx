import { useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { ADVENTURE_NAME, ADVENTURE_ZONES, CAVE_NAME, CAVE_ZONES, HIDE_NAME, adventureZoneAt, caveZoneAt, isBattleSpace, isCaveSpace, findPlaceAt, getHouseInterior, isAdventureSpace, isHideSeekSpace, isMineSpace, isDeepMineSpace, MINE2_NAME } from '@little-forest/shared';
import { useUiStore } from '../../store/uiStore';
import { useNetworkStore } from '../../net/networkStore';
import { interiorPlaceName } from '../../net/guestHomeStore';
import { cameraFocus } from './cameraFocus';
import { unobstructedDistance } from './occlusion';
import { pointerRole } from '../combat/combatInput';
import { tryCombat } from '../combat/combatActions';

const PITCH_MIN = 0.25; // 너무 낮으면 땅을 스침
const PITCH_MAX = 1.2;
const DIST_MIN = 4;
const DIST_MAX = 30;
const ROTATE_SPEED = 0.006;
const LOOK_HEIGHT = 1.0; // 캐릭터의 어디를 바라볼지 (발바닥 기준)

const DEFAULT_VIEW = { yaw: 0.2, pitch: 0.6, distance: 9 };
const PORTRAIT_DISTANCE = 12;

/**
 * 집 안 카메라: 더 가깝고 더 높이서 내려다본다 (천장이 없어서 위에서 방 전체가 보이고,
 * 벽 너머로 나간 카메라 쪽 벽은 HouseInterior 가 반투명하게 만든다).
 */
const INDOOR_VIEW = { pitch: 0.72, distance: 8.5 };
const INDOOR_PORTRAIT_DISTANCE = 10;
const VILLAGE_LIMITS = { pitchMin: PITCH_MIN, pitchMax: PITCH_MAX, distMin: DIST_MIN, distMax: DIST_MAX };
/** 광산 안에서 화면 위에 보이는 장소 이름 */
const MINE_PLACE_NAME = '⛏️ 광산';
/** 업데이트 8-3A: 모험의 숲 안 장소 이름 (구역까지) */
function adventurePlaceName(x: number, z: number): string {
  const zone = ADVENTURE_ZONES.find((zn) => zn.id === adventureZoneAt(x, z));
  return `⚔️ ${ADVENTURE_NAME}${zone ? ` · ${zone.name}` : ''}`;
}
/** 업데이트 23-C: 수정 동굴 + 구역 */
function cavePlaceName(x: number, z: number): string {
  const zone = CAVE_ZONES.find((zn) => zn.id === caveZoneAt(x, z));
  return `🔮 ${CAVE_NAME}${zone ? ` · ${zone.name}` : ''}`;
}
const INDOOR_LIMITS = { pitchMin: 0.5, pitchMax: 1.25, distMin: 3.5, distMax: 11.5 };
/** 업데이트 18: 사진 찍기 모드 — 얼굴 가까이·땅 가까이 낮은 각도까지 */
const PHOTO_LIMITS = { pitchMin: 0.04, pitchMax: 1.35, distMin: 1.8, distMax: 32 };
/** 사진 모드 확대·축소 버튼 한 번 */
const PHOTO_ZOOM_STEP = 0.85;

/**
 * 3인칭 추적 카메라.
 * - 캐릭터 뒤 약간 높은 곳에서 부드럽게 따라간다
 * - 마우스 오른쪽 버튼 드래그(터치는 한 손가락 드래그)로 회전, 휠로 확대·축소 (업데이트 8-3B: 왼쪽 클릭은 모험의 숲 공격)
 * - 건물·나무가 카메라와 캐릭터 사이를 가리면 카메라를 앞으로 당긴다
 */
export function CameraRig() {
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
  const isPortrait = useThree((s) => s.size.width < s.size.height);
  const setPlaceName = useUiStore((s) => s.setPlaceName);

  const view = useRef({
    yaw: DEFAULT_VIEW.yaw,
    pitch: DEFAULT_VIEW.pitch,
    distance: DEFAULT_VIEW.distance,
    goalYaw: DEFAULT_VIEW.yaw,
    goalPitch: DEFAULT_VIEW.pitch,
    goalDistance: DEFAULT_VIEW.distance,
    /** 가림 처리 후 실제 사용하는 거리 */
    actualDistance: DEFAULT_VIEW.distance,
  });
  const smoothFocus = useRef(cameraFocus.position.clone());
  /** 지금 카메라 모드 (집 안인지). 바뀌는 순간 각 모드의 시점으로 바로 옮긴다 */
  const indoorMode = useRef(false);
  /** 업데이트 8-3A: 마지막으로 본 공간 (모험의 숲에 들어온 순간을 알기 위해) */
  const lastSpace = useRef<string | null>(null);
  const limits = useRef(VILLAGE_LIMITS);
  /** 집에 들어가기 직전 마을 시점 — 나올 때 그대로 되돌린다 */
  const savedVillageView = useRef<{ yaw: number; pitch: number; distance: number } | null>(null);
  const lastPlaceCheck = useRef(0);
  const tmp = useRef({ head: new THREE.Vector3(), desired: new THREE.Vector3() });

  useEffect(() => {
    if (indoorMode.current) view.current.goalDistance = isPortrait ? INDOOR_PORTRAIT_DISTANCE : INDOOR_VIEW.distance;
    else view.current.goalDistance = isPortrait ? PORTRAIT_DISTANCE : DEFAULT_VIEW.distance;
  }, [isPortrait]);

  // 마우스·터치 조작
  useEffect(() => {
    const el = gl.domElement;
    // 카메라를 돌리는 손가락(또는 마우스) 하나만 따라간다 (업데이트 4단계).
    // 다른 손가락이 화면을 더 눌러도 무시하고, 그 손가락이 떨어져도 지금 돌리는 손가락은 계속 돌린다.
    // 조이스틱·점프 버튼은 캔버스 밖 HTML 이라 그 손가락은 여기로 오지 않는다.
    let dragging: number | null = null;
    let lastX = 0;
    let lastY = 0;

    const down = (e: PointerEvent) => {
      // 업데이트 8-3B: 마우스는 오른쪽 버튼만 카메라, 왼쪽은 모험의 숲에서 공격 한 번 (터치·펜은 그대로 카메라)
      const role = pointerRole({ pointerType: e.pointerType, button: e.button, inAdventure: isBattleSpace(useNetworkStore.getState().selfSpace) });
      if (role === 'attack') {
        tryCombat('attack');
        return;
      }
      if (role !== 'camera') return;
      if (dragging !== null) return;
      dragging = e.pointerId;
      lastX = e.clientX;
      lastY = e.clientY;
      el.setPointerCapture(e.pointerId);
    };
    const move = (e: PointerEvent) => {
      if (e.pointerId !== dragging) return;
      const v = view.current;
      v.goalYaw -= (e.clientX - lastX) * ROTATE_SPEED;
      const l = limits.current;
      v.goalPitch = THREE.MathUtils.clamp(v.goalPitch + (e.clientY - lastY) * ROTATE_SPEED * 0.7, l.pitchMin, l.pitchMax);
      lastX = e.clientX;
      lastY = e.clientY;
    };
    const up = (e: PointerEvent) => {
      if (e.pointerId !== dragging) return;
      dragging = null;
      if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const v = view.current;
      const l = limits.current;
      v.goalDistance = THREE.MathUtils.clamp(v.goalDistance * (1 + Math.sign(e.deltaY) * 0.1), l.distMin, l.distMax);
    };
    const noMenu = (e: Event) => e.preventDefault();

    el.style.touchAction = 'none';
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('lostpointercapture', up);
    el.addEventListener('wheel', wheel, { passive: false });
    el.addEventListener('contextmenu', noMenu);
    return () => {
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      el.removeEventListener('lostpointercapture', up);
      el.removeEventListener('wheel', wheel);
      el.removeEventListener('contextmenu', noMenu);
    };
  }, [gl]);

  useFrame(({ clock }, rawDt) => {
    const dt = Math.min(rawDt, 0.1);
    const v = view.current;
    const focus = cameraFocus.position;
    if (cameraFocus.follow) focus.copy(cameraFocus.follow.position);

    // 마을 ↔ 집 안: 모드마다 시점을 따로 둔다. 들어갈 때 마을 시점을 기억했다가 나올 때 그대로 되돌린다
    const selfSpace = useNetworkStore.getState().selfSpace;
    const interior = getHouseInterior(selfSpace);
    // 업데이트 3-A: 광산도 실내처럼 가까운 시점 (벽이 낮은 동굴이라 같은 각도로 내려다본다)
    // 업데이트 24-B: 깊은 광산도 같은 시점
    const inMine = isMineSpace(selfSpace) || isDeepMineSpace(selfSpace);
    const indoor = interior !== null || inMine;
    let snap = cameraFocus.snapRequested;
    cameraFocus.snapRequested = false;
    // 업데이트 8-3A: 모험의 숲에 막 들어오면 캐릭터 등 뒤에서 숲 안쪽을 바라보게 (시점 범위는 마을과 같다)
    if (selfSpace !== lastSpace.current) {
      const entered = lastSpace.current !== null && (isAdventureSpace(selfSpace) || isCaveSpace(selfSpace) || isHideSeekSpace(selfSpace));
      lastSpace.current = selfSpace;
      if (entered) {
        v.goalYaw = (cameraFocus.follow?.rotation.y ?? Math.PI) + Math.PI;
        snap = true;
      }
    }
    if (indoor !== indoorMode.current) {
      indoorMode.current = indoor;
      limits.current = indoor ? INDOOR_LIMITS : VILLAGE_LIMITS;
      if (indoor) {
        savedVillageView.current = { yaw: v.goalYaw, pitch: v.goalPitch, distance: v.goalDistance };
        // 캐릭터 등 뒤 (들어오면 방 안쪽을 바라보므로 카메라는 현관 쪽)
        v.goalYaw = (cameraFocus.follow?.rotation.y ?? 0) + Math.PI;
        v.goalPitch = INDOOR_VIEW.pitch;
        v.goalDistance = isPortrait ? INDOOR_PORTRAIT_DISTANCE : INDOOR_VIEW.distance;
      } else {
        const saved = savedVillageView.current;
        savedVillageView.current = null;
        v.goalYaw = saved?.yaw ?? v.goalYaw;
        v.goalPitch = saved?.pitch ?? DEFAULT_VIEW.pitch;
        v.goalDistance = saved?.distance ?? (isPortrait ? PORTRAIT_DISTANCE : DEFAULT_VIEW.distance);
      }
      snap = true;
    }

    // 업데이트 18: 사진 찍기 모드는 범위를 넓히고, 끝나면 원래 범위 안으로 되돌린다
    const baseLimits = indoor ? INDOOR_LIMITS : VILLAGE_LIMITS;
    const wantLimits = cameraFocus.photoMode ? PHOTO_LIMITS : baseLimits;
    if (limits.current !== wantLimits) {
      limits.current = wantLimits;
      v.goalPitch = THREE.MathUtils.clamp(v.goalPitch, wantLimits.pitchMin, wantLimits.pitchMax);
      v.goalDistance = THREE.MathUtils.clamp(v.goalDistance, wantLimits.distMin, wantLimits.distMax);
    }
    if (cameraFocus.zoomSteps !== 0) {
      const l = limits.current;
      v.goalDistance = THREE.MathUtils.clamp(v.goalDistance * PHOTO_ZOOM_STEP ** cameraFocus.zoomSteps, l.distMin, l.distMax);
      cameraFocus.zoomSteps = 0;
    }
    if (cameraFocus.frontRequested) {
      cameraFocus.frontRequested = false;
      // 캐릭터 정면 (얼굴이 보이게). 가까운 쪽으로 돌아간다
      const front = cameraFocus.follow?.rotation.y ?? 0;
      v.goalYaw = v.yaw + Math.atan2(Math.sin(front - v.yaw), Math.cos(front - v.yaw));
      v.goalPitch = THREE.MathUtils.clamp(0.28, limits.current.pitchMin, limits.current.pitchMax);
      v.goalDistance = THREE.MathUtils.clamp(4.2, limits.current.distMin, limits.current.distMax);
    }

    if (cameraFocus.resetRequested) {
      cameraFocus.resetRequested = false;
      // 캐릭터 등 뒤로. 각도를 현재 yaw 근처로 맞춰 한 바퀴 휙 도는 것을 막는다
      const behind = (cameraFocus.follow?.rotation.y ?? 0) + Math.PI;
      v.goalYaw = v.yaw + Math.atan2(Math.sin(behind - v.yaw), Math.cos(behind - v.yaw));
      v.goalPitch = indoor ? INDOOR_VIEW.pitch : DEFAULT_VIEW.pitch;
      v.goalDistance = indoor
        ? isPortrait ? INDOOR_PORTRAIT_DISTANCE : INDOOR_VIEW.distance
        : isPortrait ? PORTRAIT_DISTANCE : DEFAULT_VIEW.distance;
    }

    if (snap) {
      // 화면이 어두운 동안 새 자리·시점으로 곧장 (부드럽게 따라가면 마을과 집 사이를 휙 지나가는 장면이 보임)
      v.yaw = v.goalYaw;
      v.pitch = v.goalPitch;
      v.distance = v.goalDistance;
      v.actualDistance = v.goalDistance;
      smoothFocus.current.copy(focus);
    }

    // 부드럽게 (프레임레이트와 무관한 감쇠)
    const k = (rate: number) => 1 - Math.exp(-rate * dt);
    v.yaw += (v.goalYaw - v.yaw) * k(12);
    v.pitch += (v.goalPitch - v.pitch) * k(12);
    v.distance += (v.goalDistance - v.distance) * k(8);
    smoothFocus.current.lerp(focus, k(10));
    cameraFocus.yaw = v.yaw;

    // 원하는 카메라 위치
    const f = smoothFocus.current;
    const head = tmp.current.head.set(f.x, f.y + LOOK_HEIGHT, f.z);
    const horizontal = Math.cos(v.pitch);
    const desired = tmp.current.desired.set(
      head.x + Math.sin(v.yaw) * horizontal * v.distance,
      head.y + Math.sin(v.pitch) * v.distance,
      head.z + Math.cos(v.yaw) * horizontal * v.distance,
    );

    // 가림 처리: 가리면 빠르게 당기고, 풀리면 천천히 원래 거리로
    const limit = unobstructedDistance(head, desired, DIST_MIN * 0.6);
    v.actualDistance += (limit - v.actualDistance) * (limit < v.actualDistance ? k(18) : k(3));

    const d = v.actualDistance;
    camera.position.set(
      head.x + Math.sin(v.yaw) * horizontal * d,
      head.y + Math.sin(v.pitch) * d,
      head.z + Math.cos(v.yaw) * horizontal * d,
    );
    camera.lookAt(head);

    // 현재 장소 이름 (UI 리렌더를 줄이려고 0.25초마다)
    if (clock.elapsedTime - lastPlaceCheck.current > 0.25) {
      lastPlaceCheck.current = clock.elapsedTime;
      setPlaceName(
        interior
          ? interiorPlaceName(interior.id, interior.building.name)
          : inMine
            ? isDeepMineSpace(selfSpace)
              ? `💎 ${MINE2_NAME}`
              : MINE_PLACE_NAME
            : isHideSeekSpace(selfSpace)
              ? `🙈 ${HIDE_NAME}`
              : isAdventureSpace(selfSpace)
              ? adventurePlaceName(focus.x, focus.z)
              : isCaveSpace(selfSpace)
              ? cavePlaceName(focus.x, focus.z)
              : (findPlaceAt(focus.x, focus.z)?.name ?? null),
      );
    }

    if (import.meta.env.DEV) {
      (window as unknown as { __lfCamera?: object }).__lfCamera = {
        yaw: v.yaw,
        pitch: v.pitch,
        goalDistance: v.goalDistance,
        actualDistance: v.actualDistance,
        indoor,
      };
    }
  });

  return null;
}
