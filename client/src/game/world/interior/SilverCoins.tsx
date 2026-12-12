import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { GATHER_SPOTS, gatherSpotSpace } from '@little-forest/shared';
import { palette } from '../../theme/palette';
import { useActivityStore } from '../../../activity/activityStore';

/**
 * 집 안의 은색 동전 (업데이트 1). 바닥 위에 살짝 떠서 빙글빙글 돌며 반짝인다.
 * 자리는 shared(GATHER_SPOTS, space = 집 id). 누가 주우면 서버가 "사라짐"(gatherDepleted)으로 표시 → 모두의 화면에서 숨고,
 * 서버가 다시 나타나게 하면(5~10분 뒤) 다시 그린다. 좌표는 월드 좌표라 방 묶음(origin 이동) 밖에서 그린다.
 * 동전이 많아야 집마다 3개라 인스턴싱 없이 메시로 그린다. 회전·반짝임은 useFrame + ref.
 */
export function SilverCoins({ interiorId }: { interiorId: string }) {
  const depleted = useActivityStore((s) => s.gatherDepleted);
  const spots = useMemo(() => GATHER_SPOTS.filter((s) => s.kind === 'silverCoin' && gatherSpotSpace(s) === interiorId), [interiorId]);
  const visible = spots.filter((s) => !depleted.has(s.id));
  const geo = useMemo(
    () => ({
      coin: new THREE.CylinderGeometry(0.13, 0.13, 0.03, 16),
      rim: new THREE.TorusGeometry(0.13, 0.012, 4, 16),
      glint: new THREE.OctahedronGeometry(0.05, 0),
    }),
    [],
  );
  return (
    <group>
      {visible.map((s, i) => (
        <Coin key={s.id} x={s.x} z={s.z} phase={i * 1.7} geo={geo} />
      ))}
    </group>
  );
}

function Coin({ x, z, phase, geo }: { x: number; z: number; phase: number; geo: { coin: THREE.BufferGeometry; rim: THREE.BufferGeometry; glint: THREE.BufferGeometry } }) {
  const spin = useRef<THREE.Group>(null);
  const glint = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime + phase;
    if (spin.current) {
      spin.current.rotation.y = t * 1.8;
      spin.current.position.y = 0.22 + Math.sin(t * 2.2) * 0.04;
    }
    if (glint.current) {
      // 2초마다 한 번 반짝
      const k = (t % 2) / 2;
      const s = k < 0.18 ? Math.sin((k / 0.18) * Math.PI) : 0;
      glint.current.scale.setScalar(s * 1.2);
      glint.current.rotation.y = t * 3;
    }
  });
  return (
    <group position={[x, 0, z]}>
      {/* 바닥의 옅은 그림자 */}
      <mesh rotation-x={-Math.PI / 2} position-y={0.02}>
        <circleGeometry args={[0.15, 14]} />
        <meshBasicMaterial color="#000000" transparent opacity={0.16} depthWrite={false} />
      </mesh>
      <group ref={spin}>
        {/* 세워 놓은 동전 (옆면이 보이게 x 축으로 눕혔다가 세움) */}
        <group rotation-x={Math.PI / 2}>
          <mesh geometry={geo.coin} castShadow>
            <meshStandardMaterial color={palette.silverCoin} metalness={0.55} roughness={0.28} emissive={palette.silverCoinShine} emissiveIntensity={0.18} />
          </mesh>
          <mesh geometry={geo.rim} rotation-x={Math.PI / 2}>
            <meshStandardMaterial color={palette.silverCoinShine} metalness={0.4} roughness={0.25} emissive={palette.silverCoinShine} emissiveIntensity={0.3} />
          </mesh>
        </group>
        <mesh ref={glint} geometry={geo.glint} position={[0.09, 0.1, 0.03]}>
          <meshBasicMaterial color={palette.silverCoinShine} />
        </mesh>
      </group>
    </group>
  );
}
