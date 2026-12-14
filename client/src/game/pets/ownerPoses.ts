/**
 * 업데이트 6-1B: 캐릭터가 "화면에 그려진" 위치 (매 프레임 갱신, React 상태가 아님).
 * 내 캐릭터(LocalPlayer)와 다른 플레이어(RemotePlayer)가 적고, 반려동물이 읽어 주인을 따라간다.
 */
export interface OwnerPose {
  x: number;
  y: number;
  z: number;
  rotY: number;
  /** 움직이는 속도 */
  speed: number;
}

/** 내 캐릭터의 키 (다른 플레이어는 sessionId) */
export const SELF_POSE_KEY = 'self';

export const ownerPoses = new Map<string, OwnerPose>();

export function writeOwnerPose(key: string, x: number, y: number, z: number, rotY: number, speed: number): void {
  const p = ownerPoses.get(key);
  if (p) {
    p.x = x;
    p.y = y;
    p.z = z;
    p.rotY = rotY;
    p.speed = speed;
  } else ownerPoses.set(key, { x, y, z, rotY, speed });
}
