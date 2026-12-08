import { useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { findPlaceAt } from '@little-forest/shared';
import { useUiStore } from '../../store/uiStore';
import { cameraFocus } from './cameraFocus';
import { unobstructedDistance } from './occlusion';

const PITCH_MIN = 0.25; // 너무 낮으면 땅을 스침
const PITCH_MAX = 1.2;
const DIST_MIN = 4;
const DIST_MAX = 30;
const ROTATE_SPEED = 0.006;
const LOOK_HEIGHT = 1.0; // 캐릭터의 어디를 바라볼지 (발바닥 기준)

const DEFAULT_VIEW = { yaw: 0.2, pitch: 0.6, distance: 9 };
const PORTRAIT_DISTANCE = 12;

/**
 * 3인칭 추적 카메라.
 * - 캐릭터 뒤 약간 높은 곳에서 부드럽게 따라간다
 * - 마우스(터치) 드래그로 회전, 휠로 확대·축소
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
  const lastPlaceCheck = useRef(0);
  const tmp = useRef({ head: new THREE.Vector3(), desired: new THREE.Vector3() });

  useEffect(() => {
    view.current.goalDistance = isPortrait ? PORTRAIT_DISTANCE : DEFAULT_VIEW.distance;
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
      v.goalPitch = THREE.MathUtils.clamp(v.goalPitch + (e.clientY - lastY) * ROTATE_SPEED * 0.7, PITCH_MIN, PITCH_MAX);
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
      v.goalDistance = THREE.MathUtils.clamp(v.goalDistance * (1 + Math.sign(e.deltaY) * 0.1), DIST_MIN, DIST_MAX);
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

    if (cameraFocus.resetRequested) {
      cameraFocus.resetRequested = false;
      // 캐릭터 등 뒤로. 각도를 현재 yaw 근처로 맞춰 한 바퀴 휙 도는 것을 막는다
      const behind = (cameraFocus.follow?.rotation.y ?? 0) + Math.PI;
      v.goalYaw = v.yaw + Math.atan2(Math.sin(behind - v.yaw), Math.cos(behind - v.yaw));
      v.goalPitch = DEFAULT_VIEW.pitch;
      v.goalDistance = isPortrait ? PORTRAIT_DISTANCE : DEFAULT_VIEW.distance;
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
      setPlaceName(findPlaceAt(focus.x, focus.z)?.name ?? null);
    }

    if (import.meta.env.DEV) {
      (window as unknown as { __lfCamera?: object }).__lfCamera = {
        yaw: v.yaw,
        pitch: v.pitch,
        goalDistance: v.goalDistance,
        actualDistance: v.actualDistance,
      };
    }
  });

  return null;
}
