import { memo, useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { SMITHY, SMITHY_PARTS } from '@little-forest/shared';
import { palette } from '../../theme/palette';
import { LowPolyMaterial } from '../../theme/materials';

/**
 * 업데이트 8-3C: 뚝딱의 야외 대장간 (광산 입구 남쪽, 텃밭 너머 서쪽 외곽). 왼쪽부터 간판 · 화덕 · 모루 · 작업대.
 * 자리·크기는 shared(SMITHY, SMITHY_PARTS)가 정한다 → 충돌체와 그림이 같은 자리. 정면(+z) = 광장 쪽.
 * 화덕은 은은하게 숨 쉬듯 빛나고 가끔 불똥이 튄다 (매 프레임 값은 ref 로 직접 바꾼다, React 상태 아님).
 */
const SPARKS = 6;

export const Smithy = memo(function Smithy() {
  const { forge, anvil, bench } = SMITHY_PARTS;
  return (
    <group position={[SMITHY.x, 0, SMITHY.z]} rotation-y={SMITHY.rotY}>
      {/* 바닥 돌판 */}
      <mesh position={[0.05, 0.02, -0.1]} receiveShadow>
        <cylinderGeometry args={[2.2, 2.3, 0.04, 9]} />
        <LowPolyMaterial color={palette.stoneAlt} />
      </mesh>
      <Forge x={forge.x} z={forge.z} hw={forge.hw} hd={forge.hd} />
      {/* 모루: 그루터기 위 쇠 덩어리 */}
      <group position={[anvil.x, 0, anvil.z]}>
        <mesh position-y={0.22} castShadow>
          <cylinderGeometry args={[0.26, 0.3, 0.44, 8]} />
          <LowPolyMaterial color={palette.trunk} />
        </mesh>
        <mesh position-y={0.52} castShadow>
          <boxGeometry args={[0.22, 0.16, 0.18]} />
          <LowPolyMaterial color={palette.smithy.anvil} />
        </mesh>
        <mesh position-y={0.64} castShadow>
          <boxGeometry args={[0.46, 0.09, 0.22]} />
          <LowPolyMaterial color={palette.smithy.anvilTop} />
        </mesh>
        <mesh position={[0.29, 0.64, 0]} rotation-z={-Math.PI / 2}>
          <coneGeometry args={[0.07, 0.16, 6]} />
          <LowPolyMaterial color={palette.smithy.anvilTop} />
        </mesh>
      </group>
      {/* 작업대 + 망치·집게 */}
      <group position={[bench.x, 0, bench.z]}>
        <mesh position-y={0.62} castShadow receiveShadow>
          <boxGeometry args={[bench.hw * 2, 0.08, bench.hd * 2]} />
          <LowPolyMaterial color={palette.woodLight} />
        </mesh>
        {[-1, 1].flatMap((sx) =>
          [-1, 1].map((sz) => (
            <mesh key={`${sx}${sz}`} position={[sx * (bench.hw - 0.08), 0.3, sz * (bench.hd - 0.07)]} castShadow>
              <boxGeometry args={[0.08, 0.6, 0.08]} />
              <LowPolyMaterial color={palette.woodDark} />
            </mesh>
          )),
        )}
        {/* 망치 */}
        <group position={[-0.2, 0.7, 0.02]} rotation-y={0.4}>
          <mesh rotation-z={Math.PI / 2}>
            <cylinderGeometry args={[0.02, 0.02, 0.32, 6]} />
            <LowPolyMaterial color={palette.trunk} />
          </mesh>
          <mesh position-x={-0.16}>
            <boxGeometry args={[0.08, 0.08, 0.14]} />
            <LowPolyMaterial color={palette.smithy.anvil} />
          </mesh>
        </group>
        {/* 나무 칼 하나 (만들던 것) */}
        <mesh position={[0.22, 0.675, 0]} rotation-y={-0.3}>
          <boxGeometry args={[0.06, 0.03, 0.46]} />
          <LowPolyMaterial color={palette.wood} />
        </mesh>
        {/* 장작 더미 */}
        {[0, 1, 2].map((i) => (
          <mesh key={i} position={[-0.2 + i * 0.2, 0.08 + (i === 1 ? 0.14 : 0), 0.05]} rotation-x={Math.PI / 2}>
            <cylinderGeometry args={[0.07, 0.07, 0.5, 6]} />
            <LowPolyMaterial color={i % 2 ? palette.woodDark : palette.trunk} />
          </mesh>
        ))}
      </group>
      <Sign />
    </group>
  );
});

function Forge({ x, z, hw, hd }: { x: number; z: number; hw: number; hd: number }) {
  const glow = useRef<THREE.MeshStandardMaterial>(null);
  const sparks = useRef<(THREE.Mesh | null)[]>([]);
  const state = useMemo(
    () => Array.from({ length: SPARKS }, () => ({ born: -10, life: 0.8, vx: 0, vz: 0, vy: 0 })),
    [],
  );
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    if (glow.current) glow.current.emissiveIntensity = 0.9 + Math.sin(t * 2.1) * 0.25 + Math.sin(t * 5.3) * 0.08;
    for (let i = 0; i < SPARKS; i++) {
      const s = state[i];
      const m = sparks.current[i];
      if (!m) continue;
      let age = t - s.born;
      // 가끔 (한 개씩 다른 때에) 새 불똥
      if (age > s.life + 1.2 + (i * 0.37) % 1.1) {
        s.born = t;
        s.life = 0.6 + ((i * 0.53 + t) % 0.5);
        const a = (t * 7.1 + i * 2.3) % (Math.PI * 2);
        s.vx = Math.cos(a) * 0.35;
        s.vz = Math.sin(a) * 0.35;
        s.vy = 1.4 + ((i * 0.71) % 0.6);
        age = 0;
      }
      const alive = age >= 0 && age < s.life;
      m.visible = alive;
      if (!alive) continue;
      m.position.set(s.vx * age, 1.02 + s.vy * age - 2.2 * age * age, s.vz * age);
      m.scale.setScalar(1 - age / s.life);
    }
  });
  return (
    <group position={[x, 0, z]}>
      {/* 돌 화덕 */}
      <mesh position-y={0.42} castShadow receiveShadow>
        <boxGeometry args={[hw * 2, 0.84, hd * 2]} />
        <LowPolyMaterial color={palette.smithy.stone} />
      </mesh>
      <mesh position-y={0.86} castShadow>
        <boxGeometry args={[hw * 2 + 0.08, 0.08, hd * 2 + 0.08]} />
        <LowPolyMaterial color={palette.smithy.stoneDark} />
      </mesh>
      {/* 빛나는 숯 */}
      <mesh position-y={0.92}>
        <boxGeometry args={[hw * 1.3, 0.06, hd * 1.2]} />
        <meshStandardMaterial ref={glow} color={palette.smithy.coal} emissive={palette.smithy.glow} emissiveIntensity={1} roughness={0.9} />
      </mesh>
      {/* 굴뚝 */}
      <mesh position={[-hw * 0.45, 1.4, -hd * 0.5]} castShadow>
        <cylinderGeometry args={[0.13, 0.17, 1.05, 7]} />
        <LowPolyMaterial color={palette.smithy.stoneDark} />
      </mesh>
      {/* 풀무 (가죽 주머니) */}
      <mesh position={[hw + 0.12, 0.5, 0.05]} rotation-z={0.3} scale={[0.6, 1, 1]} castShadow>
        <sphereGeometry args={[0.18, 8, 6]} />
        <LowPolyMaterial color={palette.smithy.leather} />
      </mesh>
      {/* 불똥 */}
      {Array.from({ length: SPARKS }, (_, i) => (
        <mesh
          key={i}
          ref={(el) => {
            sparks.current[i] = el;
          }}
          visible={false}
        >
          <sphereGeometry args={[0.025, 5, 4]} />
          <meshBasicMaterial color={palette.smithy.spark} toneMapped={false} />
        </mesh>
      ))}
    </group>
  );
}

/** 왼쪽(화덕 옆) 간판 "🔨 대장간" */
function Sign() {
  const texture = useMemo(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 112;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#fff4dc';
      ctx.beginPath();
      ctx.roundRect(6, 6, 244, 100, 20);
      ctx.fill();
      ctx.lineWidth = 7;
      ctx.strokeStyle = '#8a5a36';
      ctx.stroke();
      ctx.fillStyle = '#6b3f22';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = 'bold 46px "Pretendard", "Apple SD Gothic Neo", "Malgun Gothic", "Segoe UI Emoji", sans-serif';
      ctx.fillText(SMITHY.label, 128, 58);
    }
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  }, []);
  useEffect(() => () => texture.dispose(), [texture]);
  return (
    <group position={[-2.05, 0, 0.4]} rotation-y={0.35}>
      <mesh position-y={0.7} castShadow>
        <cylinderGeometry args={[0.05, 0.06, 1.4, 6]} />
        <LowPolyMaterial color={palette.woodDark} />
      </mesh>
      <mesh position-y={1.45} castShadow>
        <boxGeometry args={[0.96, 0.44, 0.05]} />
        <LowPolyMaterial color={palette.woodLight} />
      </mesh>
      {[1, -1].map((side) => (
        <mesh key={side} position={[0, 1.45, side * 0.027]} rotation-y={side > 0 ? 0 : Math.PI}>
          <planeGeometry args={[0.9, 0.39]} />
          <meshStandardMaterial map={texture} roughness={0.85} />
        </mesh>
      ))}
    </group>
  );
}
