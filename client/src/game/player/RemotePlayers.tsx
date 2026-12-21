import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import type * as THREE from 'three';
import { approachHeight, groundHeightAt, isBattleSpace, jumpOffset, lerpAngle, titleLabel } from '@little-forest/shared';
import { Avatar } from '../avatar/Avatar';
import type { AvatarMotion } from '../avatar/types';
import { useNetworkStore, type NetPlayer } from '../../net/networkStore';
import { useSocialStore } from '../../social/socialStore';
import { getVillageConnection } from '../../net/villageConnection';
import { furniturePoseFromKey, seatKeyOf } from '../avatar/furniturePose';
import { ownerPoses, writeOwnerPose } from '../pets/ownerPoses';
import { swings } from '../combat/combatFx';
import { useCombatStore, useGear } from '../combat/combatStore';

/** 같은 마을에 있는 다른 플레이어들 — 나와 같은 공간(마을 / 같은 집 안)에 있는 사람만 그린다 */
export function RemotePlayers() {
  const players = useNetworkStore((s) => s.players);
  const selfSpace = useNetworkStore((s) => s.selfSpace);
  return (
    <>
      {players
        .filter((p) => !p.isSelf && p.space === selfSpace)
        .map((p) => (
          <RemotePlayer key={p.sessionId} player={p} />
        ))}
    </>
  );
}

const TURN_RATE = 12;
/** 걷기 애니메이션 속도를 부드럽게 (위치 보간이 계단처럼 보이지 않도록) */
const SPEED_SMOOTHING = 10;
/** 앉거나 누울 때 그 자리로 미끄러져 가는 빠르기 */
const SEAT_EASE = 10;

/**
 * 다른 플레이어 한 명.
 * 서버 상태를 약 110ms 늦게(INTERPOLATION_DELAY_MS) 두 스냅샷 사이에서 보간해 그린다 → 패킷 간격과 상관없이 부드럽다.
 * 걷기/대기 애니메이션은 실제로 움직인 속도로 정하므로 멈추면 자연스럽게 대기 동작으로 돌아간다.
 */
function RemotePlayer({ player }: { player: NetPlayer }) {
  const group = useRef<THREE.Group>(null);
  const motion = useRef<AvatarMotion>({ speed: 0 });
  const view = useRef<{ x: number; z: number; y: number; rotY: number } | null>(null);
  const chat = useSocialStore((s) => s.bubbles[player.sessionId] ?? null);
  // 업데이트 8-3C: 장비 (모험의 숲에서는 칼을 손에, 마을에서는 등에)
  const gear = useGear(player.sessionId);
  const handsFull = isBattleSpace(player.space);
  const appearance = useMemo(
    () => ({
      species: player.species,
      colorId: player.colorId,
      name: player.name,
      gear: { weapon: gear.weapon, armor: gear.armor, inHand: handsFull, plus: gear.weaponPlus ?? 0 },
      // 업데이트 22-A: 입은 옷 (서버가 정한 값)
      outfit: { hat: player.hat ?? '', top: player.top ?? '', acc: player.acc ?? '', bottom: player.bottom ?? '' },
    }),
    [player.species, player.colorId, player.name, gear.weapon, gear.armor, gear.weaponPlus, handsFull, player.hat, player.top, player.acc, player.bottom],
  );
  // 앉기·눕기: 서버가 정한 가구 자리 (같은 집 사람만 여기까지 온다 — RemotePlayers 가 공간으로 거른다)
  // 업데이트 8-3B: 모험의 숲에서만 머리 위 HP 바, 기절하면 주저앉음
  const inForest = isBattleSpace(player.space);
  const vitals = useCombatStore((s) => s.others[player.sessionId]);
  const hpRatio = inForest && vitals && vitals.maxHp > 0 ? vitals.hp / vitals.maxHp : null;
  const dizzy = !!vitals && vitals.maxHp > 0 && vitals.hp <= 0;
  const seatKey = seatKeyOf(player);
  const furniture = useMemo(() => furniturePoseFromKey(seatKey), [seatKey]);

  useEffect(
    () => () => {
      if (import.meta.env.DEV) delete (window as unknown as { __lfRemote?: Record<string, object> }).__lfRemote?.[player.name];
    },
    [player.name],
  );
  // 업데이트 6-1B: 화면에서 사라지면 반려동물이 따라갈 위치도 지운다
  useEffect(
    () => () => {
      ownerPoses.delete(player.sessionId);
    },
    [player.sessionId],
  );

  useFrame((_, rawDt) => {
    const g = group.current;
    const connection = getVillageConnection();
    const buffer = connection?.buffers.get(player.sessionId);
    if (!g || !buffer || !connection) return;
    const dt = Math.min(rawDt, 0.1);
    // 네트워크가 고르면 110ms, 들쭉날쭉하면 최대 350ms 과거를 그린다 (끊김 없이 부드럽게)
    const sampleAt = performance.now() - connection.interpolationDelay(dt);
    const sample = buffer.sample(sampleAt);
    if (!sample) return;

    const v = view.current;
    if (furniture) {
      // 앉거나 누워 있으면 보간 버퍼 대신 공용 가구 데이터의 자리로 (모든 화면에서 같은 자리·같은 방향)
      if (!v) view.current = { x: furniture.x, z: furniture.z, y: 0, rotY: furniture.rotY };
      else {
        const k = 1 - Math.exp(-SEAT_EASE * dt);
        v.x += (furniture.x - v.x) * k;
        v.z += (furniture.z - v.z) * k;
        v.y += (0 - v.y) * k;
        v.rotY = lerpAngle(v.rotY, furniture.rotY, k);
      }
      motion.current.speed = 0;
      g.visible = true;
    } else if (!v) {
      // 처음 나타남: 바로 그 자리
      view.current = { x: sample.x, z: sample.z, y: groundHeightAt(sample.x, sample.z), rotY: sample.rotY };
      g.visible = true;
    } else {
      const moved = Math.hypot(sample.x - v.x, sample.z - v.z);
      const speed = dt > 0 ? moved / dt : 0;
      motion.current.speed += (speed - motion.current.speed) * (1 - Math.exp(-SPEED_SMOOTHING * dt));
      if (moved < 1e-4 && motion.current.speed < 0.05) motion.current.speed = 0;
      v.x = sample.x;
      v.z = sample.z;
      v.rotY = lerpAngle(v.rotY, sample.rotY, 1 - Math.exp(-TURN_RATE * dt));
      // 발 높이: 보간된 (x, z) 로 내 캐릭터와 같은 규칙을 계산 (서버는 높이를 보내지 않는다)
      v.y = approachHeight(v.y, groundHeightAt(v.x, v.z), dt);
    }
    g.position.set(view.current!.x, view.current!.y, view.current!.z);
    g.rotation.y = view.current!.rotY;
    writeOwnerPose(player.sessionId, view.current!.x, view.current!.y, view.current!.z, view.current!.rotY, motion.current.speed);
    // 점프: 서버가 승인한 점프(jumpSeq 증가)가 도착한 시각을 위치와 같은 "과거 시점"으로 그린다
    // → 위치 보간과 점프가 같은 순간에 맞고, 끝난 점프는 다시 그려지지 않는다
    const jumpStart = connection.remoteJumpStart(player.sessionId);
    const jumpElapsed = jumpStart === undefined ? Infinity : sampleAt - jumpStart;
    motion.current.jumpElapsed = jumpElapsed;
    motion.current.jumpY = jumpOffset(jumpElapsed);
    // 업데이트 8-3B: 공격하는 모습 (COMBAT_HIT 를 받은 순간)
    const swing = swings.get(player.sessionId);
    if (swing) {
      motion.current.swingAt = swing.at;
      motion.current.swingMove = swing.move;
    }

    if (import.meta.env.DEV) {
      // 브라우저 테스트용: 다른 플레이어가 "화면에 그려진" 위치
      const w = window as unknown as { __lfRemote?: Record<string, object> };
      w.__lfRemote ??= {};
      w.__lfRemote[player.name] = { ...view.current!, jumpY: motion.current.jumpY, speed: motion.current.speed, connected: player.connected, furniture: player.furnitureAction };
    }
  });

  return (
    <group ref={group} visible={false}>
      <Avatar appearance={appearance} motionRef={motion} emote={player.emote} away={!player.connected} chat={chat} action={player.action} furniture={furniture} dizzy={dizzy} hpRatio={hpRatio} title={titleLabel(player.title)} />
    </group>
  );
}
