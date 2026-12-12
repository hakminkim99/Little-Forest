import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { FOUNTAIN } from '@little-forest/shared';
import { palette } from '../theme/palette';
import { playSfx } from '../../sound/soundscape';
import { localPose } from '../interaction/interactables';
import { COIN_RELEASE_S } from './useAvatarAnimation';

/**
 * 분수에 동전 던지기 연출 (업데이트 1). 캐릭터 동작이 'throwCoin' 인 동안 Avatar 안에 붙는다 → 모두의 화면에 보인다.
 * 손을 떠난 은색 동전이 포물선으로 날아가 분수 물에 "퐁" 떨어지고, 물결 고리·물방울·반짝임이 퍼진다.
 * 궤적은 월드 좌표로 계산해서(캐릭터 → 분수) 부모 묶음의 로컬 좌표로 바꿔 놓는다. 매 프레임 값은 ref 로만.
 */
const FLIGHT_S = 0.55;
const SPLASH_S = 0.9;
/** 분수 물 높이와, 동전이 떨어지는 곳(분수 가운데에서 캐릭터 쪽으로 이만큼) */
const WATER_Y = 0.58;
const LAND_FROM_CENTER = 0.85;
/** 이 거리 안에 있는 사람만 퐁 소리를 듣는다 */
const HEAR_RANGE = 14;

const DROPS = 7;
const SPARKS = 5;

export function CoinToss({ isLocal }: { isLocal: boolean }) {
  const root = useRef<THREE.Group>(null);
  const coin = useRef<THREE.Mesh>(null);
  const ring = useRef<THREE.Mesh>(null);
  const drops = useRef<(THREE.Mesh | null)[]>([]);
  const sparks = useRef<(THREE.Mesh | null)[]>([]);
  const st = useRef<{ start: number | null; from: THREE.Vector3; to: THREE.Vector3; tossed: boolean; plopped: boolean }>({
    start: null,
    from: new THREE.Vector3(),
    to: new THREE.Vector3(),
    tossed: false,
    plopped: false,
  });
  const tmp = useMemo(() => new THREE.Vector3(), []);
  const geo = useMemo(
    () => ({
      coin: new THREE.CylinderGeometry(0.075, 0.075, 0.018, 14),
      ring: new THREE.TorusGeometry(0.22, 0.025, 6, 20),
      drop: new THREE.SphereGeometry(0.04, 6, 4),
      spark: new THREE.OctahedronGeometry(0.06, 0),
    }),
    [],
  );

  useFrame(({ clock }) => {
    const g = root.current;
    const parent = g?.parent;
    if (!g || !parent) return;
    const s = st.current;
    if (s.start === null) {
      s.start = clock.elapsedTime;
      // 시작 위치(손 높이)와 떨어질 곳: 캐릭터와 분수를 잇는 선 위
      parent.getWorldPosition(s.from);
      const dx = s.from.x - FOUNTAIN.x;
      const dz = s.from.z - FOUNTAIN.z;
      const d = Math.hypot(dx, dz) || 1;
      s.to.set(FOUNTAIN.x + (dx / d) * LAND_FROM_CENTER, WATER_Y, FOUNTAIN.z + (dz / d) * LAND_FROM_CENTER);
      s.from.set(s.from.x - (dx / d) * 0.3, s.from.y + 1.15, s.from.z - (dz / d) * 0.3);
    }
    const since = clock.elapsedTime - s.start;
    const flight = (since - COIN_RELEASE_S) / FLIGHT_S;

    // 동전: 손을 떠나기 전에는 숨기고, 날아가는 동안 빙글빙글 돌며 포물선
    if (coin.current) {
      const flying = flight >= 0 && flight < 1;
      coin.current.visible = flying;
      if (flying) {
        tmp.lerpVectors(s.from, s.to, flight);
        tmp.y += Math.sin(flight * Math.PI) * 0.9;
        parent.worldToLocal(tmp);
        coin.current.position.copy(tmp);
        coin.current.rotation.x = since * 22;
        coin.current.rotation.z = 0.4;
      }
    }
    if (flight >= 0 && !s.tossed) {
      s.tossed = true;
      if (isLocal) playSfx('coinToss');
    }

    // 물에 닿은 뒤: 물결 고리가 퍼지고, 물방울이 튀었다 떨어지고, 반짝임이 깜빡인다
    const sp = (since - COIN_RELEASE_S - FLIGHT_S) / SPLASH_S;
    if (sp >= 0 && !s.plopped) {
      s.plopped = true;
      const near = Math.hypot(localPose.x - s.to.x, localPose.z - s.to.z) <= HEAR_RANGE;
      if (isLocal || near) playSfx('coinPlop');
    }
    const showSplash = sp >= 0 && sp < 1;
    tmp.copy(s.to);
    parent.worldToLocal(tmp);
    if (ring.current) {
      ring.current.visible = showSplash;
      if (showSplash) {
        ring.current.position.set(tmp.x, tmp.y + 0.01, tmp.z);
        ring.current.scale.setScalar(0.4 + sp * 2.2);
        (ring.current.material as THREE.MeshBasicMaterial).opacity = 0.75 * (1 - sp);
      }
    }
    drops.current.forEach((m, i) => {
      if (!m) return;
      const k = sp * 1.6; // 물방울은 조금 더 빨리 끝난다
      m.visible = sp >= 0 && k < 1;
      if (!m.visible) return;
      const a = (i / DROPS) * Math.PI * 2 + 0.4;
      const r = 0.08 + k * 0.32;
      m.position.set(tmp.x + Math.cos(a) * r, tmp.y + Math.sin(k * Math.PI) * (0.35 + (i % 3) * 0.08), tmp.z + Math.sin(a) * r);
      m.scale.setScalar(1 - k * 0.6);
    });
    sparks.current.forEach((m, i) => {
      if (!m) return;
      const k = sp - 0.1 - i * 0.07;
      m.visible = k >= 0 && k < 0.6;
      if (!m.visible) return;
      const a = (i / SPARKS) * Math.PI * 2 + 1.1;
      m.position.set(tmp.x + Math.cos(a) * 0.3, tmp.y + 0.25 + k * 0.5, tmp.z + Math.sin(a) * 0.3);
      m.scale.setScalar(Math.sin((k / 0.6) * Math.PI) * 1.1);
      m.rotation.y = since * 4;
    });
  });

  return (
    <group ref={root}>
      <mesh ref={coin} geometry={geo.coin} visible={false}>
        <meshStandardMaterial color={palette.silverCoin} metalness={0.55} roughness={0.3} emissive={palette.silverCoinShine} emissiveIntensity={0.15} />
      </mesh>
      <mesh ref={ring} geometry={geo.ring} rotation-x={-Math.PI / 2} visible={false}>
        <meshBasicMaterial color={palette.foam} transparent opacity={0.75} depthWrite={false} />
      </mesh>
      {Array.from({ length: DROPS }, (_, i) => (
        <mesh key={`d${i}`} ref={(m) => void (drops.current[i] = m)} geometry={geo.drop} visible={false}>
          <meshStandardMaterial color={palette.water} emissive={palette.foam} emissiveIntensity={0.35} transparent opacity={0.9} />
        </mesh>
      ))}
      {Array.from({ length: SPARKS }, (_, i) => (
        <mesh key={`s${i}`} ref={(m) => void (sparks.current[i] = m)} geometry={geo.spark} visible={false}>
          <meshBasicMaterial color={palette.silverCoinShine} />
        </mesh>
      ))}
    </group>
  );
}
