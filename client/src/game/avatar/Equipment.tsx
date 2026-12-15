import { EQUIPMENT_TIERS, type EquipmentTier } from '@little-forest/shared';

/**
 * 업데이트 8-3C: 칼·갑옷 모습 (기본 도형, 등급 색: 나무 갈색 · 구리 주황 · 철 회색 · 금 노랑 · 다이아 하늘색 반짝).
 * 캐릭터 모습을 가리지 않게 작고 귀엽게. 등급 0 이면 아무것도 그리지 않는다.
 * 좌표는 PrimitiveAnimal 의 몸통 묶음(가운데 = 몸통 공 중심) / 오른팔 묶음(어깨 축, 손 = -y) 기준.
 */

const HILT = '#7a5236';

function bladeMaterial(tier: EquipmentTier) {
  const color = EQUIPMENT_TIERS[tier].color;
  if (tier === 1) return <meshStandardMaterial color={color} roughness={0.75} metalness={0} />;
  if (tier === 5) return <meshStandardMaterial color={color} roughness={0.15} metalness={0.2} emissive={color} emissiveIntensity={0.35} />;
  return <meshStandardMaterial color={color} roughness={0.3} metalness={0.45} />;
}

/** 칼 한 자루. 원점 = 손잡이 가운데, 날은 -y 쪽 */
export function Sword({ tier }: { tier: EquipmentTier }) {
  if (tier === 0) return null;
  return (
    <group>
      {/* 손잡이 + 끝 장식 */}
      <mesh position-y={0.04}>
        <cylinderGeometry args={[0.022, 0.022, 0.12, 8]} />
        <meshStandardMaterial color={HILT} roughness={0.7} />
      </mesh>
      <mesh position-y={0.11}>
        <sphereGeometry args={[0.03, 10, 8]} />
        {bladeMaterial(tier)}
      </mesh>
      {/* 날밑 */}
      <mesh position-y={-0.035}>
        <boxGeometry args={[0.17, 0.035, 0.05]} />
        {bladeMaterial(tier)}
      </mesh>
      {/* 날 + 뾰족한 끝 */}
      <mesh position-y={-0.27}>
        <boxGeometry args={[0.065, 0.42, 0.022]} />
        {bladeMaterial(tier)}
      </mesh>
      <mesh position-y={-0.515} rotation-z={Math.PI} scale={[1, 1, 0.34]}>
        <coneGeometry args={[0.046, 0.08, 4]} />
        {bladeMaterial(tier)}
      </mesh>
    </group>
  );
}

/** 오른손에 든 칼 (팔 묶음 안). 칼끝이 살짝 앞을 본다 → 팔을 휘두르면 칼도 같이 */
export function SwordInHand({ tier }: { tier: EquipmentTier }) {
  if (tier === 0) return null;
  return (
    <group position={[0, -0.27, 0.04]} rotation-x={-0.9}>
      <Sword tier={tier} />
    </group>
  );
}

/** 등에 멘 칼 (몸통 묶음 안): 오른쪽 어깨 위로 손잡이, 왼쪽 아래로 날 */
export function SwordOnBack({ tier }: { tier: EquipmentTier }) {
  if (tier === 0) return null;
  return (
    <group position={[0.12, 0.22, -0.36]} rotation-z={0.65}>
      <Sword tier={tier} />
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
