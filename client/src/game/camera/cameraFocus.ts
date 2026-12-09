import * as THREE from 'three';
import { SPAWN_POINTS } from '@little-forest/shared';

/**
 * 카메라와 플레이어 조작이 함께 쓰는 값 (매 프레임 바뀌므로 React 상태가 아닌 모듈 변수).
 * - follow: 카메라가 따라갈 대상 (내 캐릭터)
 * - yaw: 지금 카메라가 바라보는 수평 각도 → "W = 화면 안쪽" 이동 방향 계산에 사용
 */
export const cameraFocus = {
  position: new THREE.Vector3(SPAWN_POINTS[0].x, 0, SPAWN_POINTS[0].z),
  follow: null as THREE.Object3D | null,
  yaw: 0,
  /** 메뉴의 "카메라 시점 초기화" 요청 */
  resetRequested: false,
  /** 집 입장·퇴장 직후: 부드럽게 따라가지 않고 새 자리로 바로 옮긴다 (화면이 어두운 동안) */
  snapRequested: false,
};

export function setCameraFollow(target: THREE.Object3D | null) {
  cameraFocus.follow = target;
  if (target) cameraFocus.position.copy(target.position);
}

export function requestCameraReset() {
  cameraFocus.resetRequested = true;
}

export function requestCameraSnap() {
  cameraFocus.snapRequested = true;
}
