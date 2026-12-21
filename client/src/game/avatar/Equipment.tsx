import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { EQUIPMENT_TIERS, type EquipmentTier } from '@little-forest/shared';
import { useQualityStore } from '../quality/qualityLevels';
import { swordLook } from './swordLook';

/**
 * 업데이트 8-3C: 칼·갑옷 모습 (기본 도형, 등급 색: 나무 갈색 · 구리 주황 · 철 회색 · 금 노랑 · 다이아 하늘색 반짝).
 * 캐릭터 모습을 가리지 않게 작고 귀엽게. 등급 0 이면 아무것도 그리지 않는다.
 * 좌표는 PrimitiveAnimal 의 몸통 묶음(가운데 = 몸통 공 중심) / 오른팔 묶음(어깨 축, 손 = -y) 기준.
 */

const HILT = '#7a5236';
/** 업데이트 23-D: 마검 색 (보랏빛·푸른빛) */
const MAGIC = { blade: '#c9b8ff', glowA: new THREE.Color('#8f7bff'), glowB: new THREE.Color('#5fd4ff'), gem: '#ff7ad9', hilt: '#3b2f5c', guard: '#f2d27a' };

function bladeMaterial(tier: EquipmentTier, glow = 0.35) {
  const color = EQUIPMENT_TIERS[tier].color;
  if (tier === 1) return <meshStandardMaterial color={color} roughness={0.75} metalness={0} />;
  if (tier === 5) return <meshStandardMaterial color={color} roughness={0.15} metalness={0.2} emissive={color} emissiveIntensity={glow} />;
  return <meshStandardMaterial color={color} roughness={0.3} metalness={0.45} />;
}

/** 칼 한 자루. 원점 = 손잡이 가운데, 날은 -y 쪽. 23-D: 다이아 칼 강화 수치에 따라 빛·반짝이, +10 은 마검 */
export function Sword({ tier, plus = 0, swing = false }: { tier: EquipmentTier; plus?: number; swing?: boolean }) {
  const fx = useQualityStore((s) => s.fx);
  if (tier === 0) return null;
  const look = swordLook(tier, plus, fx);
  if (look.magic) return <MagicSword sparkles={look.sparkles} swing={swing} />;
  return (
    <group>
      {/* 손잡이 + 끝 장식 */}
      <mesh position-y={0.04}>
        <cylinderGeometry args={[0.022, 0.022, 0.12, 8]} />
        <meshStandardMaterial color={HILT} roughness={0.7} />
      </mesh>
      <mesh position-y={0.11}>
        <sphereGeometry args={[0.03, 10, 8]} />
        {bladeMaterial(tier, look.glow)}
      </mesh>
      {/* 날밑 */}
      <mesh position-y={-0.035}>
        <boxGeometry args={[0.17, 0.035, 0.05]} />
        {bladeMaterial(tier, look.glow)}
      </mesh>
      {/* 날 + 뾰족한 끝 */}
      <mesh position-y={-0.27}>
        <boxGeometry args={[0.065, 0.42, 0.022]} />
        {bladeMaterial(tier, look.glow)}
      </mesh>
      <mesh position-y={-0.515} rotation-z={Math.PI} scale={[1, 1, 0.34]}>
        <coneGeometry args={[0.046, 0.08, 4]} />
        {bladeMaterial(tier, look.glow)}
      </mesh>
      {look.sparkles > 0 && <BladeSparkles count={look.sparkles} color={EQUIPMENT_TIERS[5].color} />}
    </group>
  );
}

/** +7 부터: 칼날을 따라 오르내리는 작은 반짝이 (점 몇 개, ref 로만 움직인다) */
function BladeSparkles({ count, color, length = 0.5 }: { count: number; color: string; length?: number }) {
  const group = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    const g = group.current;
    if (!g) return;
    const t = clock.elapsedTime;
    g.children.forEach((c, i) => {
      const k = (t * 0.6 + i / count) % 1;
      c.position.set(Math.sin(t * 3 + i * 2.1) * 0.06, -0.05 - k * length, Math.cos(t * 3 + i * 2.1) * 0.04);
      const s = Math.sin(k * Math.PI);
      c.scale.setScalar(0.4 + s * 0.8);
    });
  });
  return (
    <group ref={group}>
      {Array.from({ length: count }, (_, i) => (
        <mesh key={i}>
          <octahedronGeometry args={[0.018, 0]} />
          <meshBasicMaterial color={color} toneMapped={false} />
        </mesh>
      ))}
    </group>
  );
}

/**
 * +10 마검 "별가름": 더 길고 가는 칼날 + 보랏빛·푸른빛이 흐르는 무늬 + 손잡이 보석 + 둘레를 도는 빛.
 * 휘두를 때(손에 들고 칼끝이 빨리 움직일 때)만 얇은 빛 궤적이 보인다. 모두 ref·useFrame (React 상태 없음).
 */
function MagicSword({ sparkles, swing }: { sparkles: number; swing: boolean }) {
  const blade = useRef<THREE.MeshStandardMaterial>(null);
  const runes = useRef<THREE.MeshBasicMaterial>(null);
  const orbit = useRef<THREE.Group>(null);
  const tip = useRef<THREE.Object3D>(null);
  const trail = useRef<THREE.Mesh>(null);
  const trailMat = useRef<THREE.MeshBasicMaterial>(null);
  const last = useRef(new THREE.Vector3());
  const now = useRef(new THREE.Vector3());
  const mix = useRef(new THREE.Color());

  useFrame(({ clock }, dt) => {
    const t = clock.elapsedTime;
    const k = (Math.sin(t * 1.6) + 1) / 2;
    mix.current.copy(MAGIC.glowA).lerp(MAGIC.glowB, k);
    if (blade.current) blade.current.emissive.copy(mix.current);
    if (runes.current) runes.current.color.copy(mix.current).offsetHSL(0, 0, 0.15);
    if (orbit.current) orbit.current.rotation.y = t * 2.2;
    // 빛 궤적: 칼끝이 빨리 움직일 때만 (손에 든 칼)
    if (swing && tip.current && trail.current && trailMat.current && dt > 0) {
      tip.current.getWorldPosition(now.current);
      const speed = now.current.distanceTo(last.current) / dt;
      last.current.copy(now.current);
      const target = Math.min(0.7, Math.max(0, (speed - 3) / 6));
      trailMat.current.opacity += (target - trailMat.current.opacity) * Math.min(1, dt * 18);
      trail.current.visible = trailMat.current.opacity > 0.02;
    }
  });

  return (
    <group>
      {/* 손잡이 (짙은 보라 + 금 고리) + 끝 보석 */}
      <mesh position-y={0.05}>
        <cylinderGeometry args={[0.02, 0.024, 0.14, 8]} />
        <meshStandardMaterial color={MAGIC.hilt} roughness={0.5} />
      </mesh>
      <mesh position-y={0.135}>
        <octahedronGeometry args={[0.035, 0]} />
        <meshStandardMaterial color={MAGIC.gem} emissive={MAGIC.gem} emissiveIntensity={0.8} roughness={0.2} />
      </mesh>
      {/* 날밑: 날개처럼 살짝 휜 금빛 두 갈래 + 가운데 보석 */}
      {[-1, 1].map((side) => (
        <mesh key={side} position={[side * 0.07, -0.03, 0]} rotation-z={side * 0.35}>
          <boxGeometry args={[0.11, 0.028, 0.045]} />
          <meshStandardMaterial color={MAGIC.guard} metalness={0.6} roughness={0.25} />
        </mesh>
      ))}
      <mesh position={[0, -0.035, 0.026]}>
        <sphereGeometry args={[0.022, 10, 8]} />
        <meshStandardMaterial color={MAGIC.gem} emissive={MAGIC.gem} emissiveIntensity={0.9} />
      </mesh>
      {/* 길고 가는 칼날 + 흐르는 무늬 */}
      <mesh position-y={-0.33}>
        <boxGeometry args={[0.055, 0.56, 0.018]} />
        <meshStandardMaterial ref={blade} color={MAGIC.blade} roughness={0.12} metalness={0.25} emissive={MAGIC.glowA} emissiveIntensity={1.1} />
      </mesh>
      <mesh position={[0, -0.33, 0.0095]}>
        <planeGeometry args={[0.014, 0.5]} />
        <meshBasicMaterial ref={runes} color={MAGIC.glowB} toneMapped={false} />
      </mesh>
      <mesh position-y={-0.645} rotation-z={Math.PI} scale={[1, 1, 0.34]}>
        <coneGeometry args={[0.04, 0.07, 4]} />
        <meshStandardMaterial color={MAGIC.blade} emissive={MAGIC.glowB} emissiveIntensity={1} />
      </mesh>
      <object3D ref={tip} position-y={-0.66} />
      {/* 둘레를 도는 작은 빛 */}
      {sparkles > 0 && (
        <group ref={orbit} position-y={-0.3}>
          {Array.from({ length: sparkles }, (_, i) => {
            const a = (i / sparkles) * Math.PI * 2;
            return (
              <mesh key={i} position={[Math.cos(a) * 0.09, (i - sparkles / 2) * 0.1, Math.sin(a) * 0.09]}>
                <octahedronGeometry args={[0.016, 0]} />
                <meshBasicMaterial color={i % 2 ? '#ffffff' : '#bfe9ff'} toneMapped={false} />
              </mesh>
            );
          })}
        </group>
      )}
      {/* 휘두를 때 빛 궤적 (칼날 뒤쪽 얇은 판) */}
      {swing && (
        <mesh ref={trail} position={[0, -0.36, -0.08]} rotation-x={0.35} visible={false}>
          <planeGeometry args={[0.05, 0.6]} />
          <meshBasicMaterial ref={trailMat} color="#bba8ff" transparent opacity={0} depthWrite={false} side={THREE.DoubleSide} blending={THREE.AdditiveBlending} toneMapped={false} />
        </mesh>
      )}
    </group>
  );
}

/** 오른손에 든 칼 (팔 묶음 안). 칼끝이 살짝 앞을 본다 → 팔을 휘두르면 칼도 같이 */
export function SwordInHand({ tier, plus = 0 }: { tier: EquipmentTier; plus?: number }) {
  if (tier === 0) return null;
  return (
    <group position={[0, -0.27, 0.04]} rotation-x={-0.9}>
      <Sword tier={tier} plus={plus} swing />
    </group>
  );
}

/** 등에 멘 칼 (몸통 묶음 안): 오른쪽 어깨 위로 손잡이, 왼쪽 아래로 날. 마검은 등에서도 은은하게 빛난다 */
export function SwordOnBack({ tier, plus = 0 }: { tier: EquipmentTier; plus?: number }) {
  if (tier === 0) return null;
  return (
    <group position={[0.12, 0.22, -0.36]} rotation-z={0.65}>
      <Sword tier={tier} plus={plus} />
      {/* 멜빵 끈 */}
      <mesh position={[0, -0.12, 0.02]} rotation-z={-0.65 - 0.9}>
        <boxGeometry args={[0.03, 0.5, 0.012]} />
        <meshStandardMaterial color={HILT} roughness={0.8} />
      </mesh>
    </group>
  );
}

/** 갑옷: 앞가슴판 + 양 어깨판 (몸통 묶음 안) */
export function Armor({ tier }: { tier: EquipmentTier }) {
  if (tier === 0) return null;
  return (
    <group>
      {/* 몸통 공(반지름 0.34, 납작하게)보다 살짝 큰 앞쪽 껍데기 */}
      <mesh scale={[1, 1.1, 0.95]}>
        <sphereGeometry args={[0.37, 24, 14, Math.PI / 2 - 1.05, 2.1, 0.55, 1.25]} />
        {bladeMaterial(tier)}
      </mesh>
      {/* 가운데 장식 */}
      <mesh position={[0, 0.06, 0.345]} scale={[1, 1, 0.4]}>
        <sphereGeometry args={[0.045, 12, 8]} />
        <meshStandardMaterial color={tier === 4 ? '#fff4c2' : '#fff6ea'} roughness={0.3} />
      </mesh>
      {[-1, 1].map((side) => (
        <mesh key={side} position={[side * 0.28, 0.24, 0]} scale={[1, 0.55, 1]} rotation-z={side * -0.45}>
          <sphereGeometry args={[0.12, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2]} />
          {bladeMaterial(tier)}
        </mesh>
      ))}
    </group>
  );
}
