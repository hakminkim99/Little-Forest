import { memo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { radialGlowTexture, registerNightFade } from '../../environment/nightGlow';
import { useProgressStore, type PlacedDecoration } from '../../../progress/progressStore';
import { decorationPosition } from './decorationPlacement';

/**
 * 마을에 놓인 장식물 (서버 방 상태 → progressStore.decorations).
 * DB 에 저장된 것만 서버가 방 상태에 올리므로, 여기 보이는 것은 모두 저장된 장식물이다.
 * 모양은 기본 도형으로 만든 직접 만든 모델 (외부 에셋 없음).
 */
export function PlacedDecorations() {
  const decorations = useProgressStore((s) => s.decorations);
  return (
    <group>
      {decorations.map((d) => (
        <DecorationModel key={d.id} decoration={d} />
      ))}
    </group>
  );
}

const DecorationModel = memo(function DecorationModel({ decoration: d }: { decoration: PlacedDecoration }) {
  return (
    <group position={decorationPosition(d)} rotation={[0, d.rotY, 0]}>
      {d.itemId === 'flower_pot' && <FlowerPot />}
      {d.itemId === 'mushroom_lamp' && <MushroomLamp />}
      {d.itemId === 'pinwheel' && <Pinwheel />}
      {d.itemId === 'wood_crate' && <WoodCrate />}
      {d.itemId === 'fishing_flag' && <FishingFlag />}
      {d.itemId === 'flower_arch' && <FlowerArch />}
      {d.itemId === 'copper_lantern' && <CopperLantern />}
      {d.itemId === 'iron_weathervane' && <IronWeathervane />}
    </group>
  );
});

function FlowerPot() {
  const petals = ['#ff9eb5', '#ffd36e', '#b9a3ec'];
  return (
    <group>
      <mesh position={[0, 0.17, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[0.24, 0.18, 0.34, 14]} />
        <meshStandardMaterial color="#d98b63" roughness={0.85} />
      </mesh>
      <mesh position={[0, 0.345, 0]}>
        <cylinderGeometry args={[0.22, 0.22, 0.02, 14]} />
        <meshStandardMaterial color="#7b5a3e" roughness={1} />
      </mesh>
      {petals.map((c, i) => {
        const a = (i / petals.length) * Math.PI * 2;
        return (
          <group key={c} position={[Math.cos(a) * 0.09, 0.35, Math.sin(a) * 0.09]}>
            <mesh position={[0, 0.13, 0]}>
              <cylinderGeometry args={[0.012, 0.012, 0.26, 5]} />
              <meshStandardMaterial color="#6fb35d" />
            </mesh>
            <mesh position={[0, 0.28, 0]} castShadow>
              <sphereGeometry args={[0.075, 10, 8]} />
              <meshStandardMaterial color={c} roughness={0.6} />
            </mesh>
          </group>
        );
      })}
    </group>
  );
}

let mushroomHalo: THREE.SpriteMaterial | null = null;
/** 버섯 램프의 밤 불빛 (모든 버섯 램프가 같이 씀) */
function mushroomHaloMaterial(): THREE.SpriteMaterial {
  mushroomHalo ??= registerNightFade(
    new THREE.SpriteMaterial({ map: radialGlowTexture(), color: '#ffab80', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }),
    0.7,
  );
  return mushroomHalo;
}

// ───────────── 업데이트 25-B: 구리·철 장식 ─────────────

let lanternHalo: THREE.SpriteMaterial | null = null;
function lanternHaloMaterial(): THREE.SpriteMaterial {
  lanternHalo ??= registerNightFade(
    new THREE.SpriteMaterial({ map: radialGlowTexture(), color: '#ffc46b', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }),
    0.8,
  );
  return lanternHalo;
}

/** 🏮 구리 등불: 구리 기둥 위 작은 등. 밤이 되면 은은하게 켜진다 */
function CopperLantern() {
  const copper = '#c9773f';
  return (
    <group>
      <mesh position={[0, 0.04, 0]} receiveShadow>
        <cylinderGeometry args={[0.14, 0.17, 0.08, 12]} />
        <meshStandardMaterial color={copper} metalness={0.5} roughness={0.45} />
      </mesh>
      <mesh position={[0, 0.36, 0]} castShadow>
        <cylinderGeometry args={[0.03, 0.035, 0.6, 8]} />
        <meshStandardMaterial color={copper} metalness={0.5} roughness={0.45} />
      </mesh>
      {/* 등 몸통 (따뜻한 빛 유리) */}
      <mesh position={[0, 0.78, 0]} castShadow>
        <boxGeometry args={[0.2, 0.22, 0.2]} />
        <meshStandardMaterial color="#ffe2a0" emissive="#ffb347" emissiveIntensity={0.45} roughness={0.4} transparent opacity={0.92} />
      </mesh>
      {[-1, 1].flatMap((sx) =>
        [-1, 1].map((sz) => (
          <mesh key={`${sx}${sz}`} position={[sx * 0.1, 0.78, sz * 0.1]}>
            <boxGeometry args={[0.025, 0.24, 0.025]} />
            <meshStandardMaterial color={copper} metalness={0.5} roughness={0.45} />
          </mesh>
        )),
      )}
      {/* 뾰족 지붕 + 고리 */}
      <mesh position={[0, 0.95, 0]} castShadow>
        <coneGeometry args={[0.17, 0.14, 4]} />
        <meshStandardMaterial color={copper} metalness={0.55} roughness={0.4} />
      </mesh>
      <mesh position={[0, 1.04, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[0.035, 0.01, 6, 12]} />
        <meshStandardMaterial color={copper} metalness={0.55} roughness={0.4} />
      </mesh>
      <sprite position={[0, 0.78, 0]} scale={[1.4, 1.4, 1]} material={lanternHaloMaterial()} renderOrder={5} />
    </group>
  );
}

/** 🌀 철 풍향계: 철 기둥 위에서 화살표가 바람에 천천히 돈다 */
function IronWeathervane() {
  const vane = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    // 천천히 돌다가 이따금 방향을 바꾸는 느낌 (바람)
    if (vane.current) vane.current.rotation.y = clock.elapsedTime * 0.35 + Math.sin(clock.elapsedTime * 0.7) * 0.6;
  });
  const iron = '#7d8590';
  return (
    <group>
      <mesh position={[0, 0.05, 0]} receiveShadow>
        <cylinderGeometry args={[0.15, 0.18, 0.1, 12]} />
        <meshStandardMaterial color="#5f6670" metalness={0.6} roughness={0.5} />
      </mesh>
      <mesh position={[0, 0.55, 0]} castShadow>
        <cylinderGeometry args={[0.025, 0.03, 1, 8]} />
        <meshStandardMaterial color={iron} metalness={0.6} roughness={0.45} />
      </mesh>
      {/* 방위 십자 (고정) */}
      {[0, Math.PI / 2].map((r) => (
        <mesh key={r} position={[0, 0.9, 0]} rotation={[0, r, 0]}>
          <boxGeometry args={[0.36, 0.02, 0.02]} />
          <meshStandardMaterial color={iron} metalness={0.6} roughness={0.45} />
        </mesh>
      ))}
      {/* 도는 화살표 + 꼬리 깃 + 꼭대기 공 */}
      <group ref={vane} position={[0, 1.08, 0]}>
        <mesh>
          <boxGeometry args={[0.5, 0.025, 0.025]} />
          <meshStandardMaterial color={iron} metalness={0.6} roughness={0.45} />
        </mesh>
        <mesh position={[0.28, 0, 0]} rotation={[0, 0, -Math.PI / 2]}>
          <coneGeometry args={[0.05, 0.1, 4]} />
          <meshStandardMaterial color="#c9773f" metalness={0.5} roughness={0.45} />
        </mesh>
        <mesh position={[-0.24, 0.02, 0]}>
          <boxGeometry args={[0.12, 0.12, 0.015]} />
          <meshStandardMaterial color="#c9773f" metalness={0.5} roughness={0.45} />
        </mesh>
      </group>
      <mesh position={[0, 1.13, 0]}>
        <sphereGeometry args={[0.035, 8, 6]} />
        <meshStandardMaterial color="#c9773f" metalness={0.5} roughness={0.45} />
      </mesh>
    </group>
  );
}

function MushroomLamp() {
  return (
    <group>
      <mesh position={[0, 0.22, 0]} castShadow>
        <cylinderGeometry args={[0.07, 0.09, 0.44, 10]} />
        <meshStandardMaterial color="#fff6e6" roughness={0.7} />
      </mesh>
      <mesh position={[0, 0.47, 0]} castShadow>
        <sphereGeometry args={[0.24, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2]} />
        <meshStandardMaterial color="#ff7f6e" emissive="#ff9a6e" emissiveIntensity={0.25} roughness={0.5} />
      </mesh>
      {/* 업데이트 7-A: 밤에는 버섯 램프 아래로 은은한 불빛 */}
      <sprite position={[0, 0.42, 0]} scale={[1.3, 1.3, 1]} material={mushroomHaloMaterial()} renderOrder={5} />
      {[0, 1, 2, 3].map((i) => {
        const a = (i / 4) * Math.PI * 2 + 0.4;
        return (
          <mesh key={i} position={[Math.cos(a) * 0.15, 0.6, Math.sin(a) * 0.15]}>
            <sphereGeometry args={[0.035, 8, 6]} />
            <meshStandardMaterial color="#ffffff" />
          </mesh>
        );
      })}
    </group>
  );
}

function Pinwheel() {
  const blades = useRef<THREE.Group>(null);
  useFrame((_, dt) => {
    if (blades.current) blades.current.rotation.z += dt * 2.2;
  });
  const colors = ['#8ec5f0', '#ffd36e', '#ff9eb5', '#9fd88a'];
  return (
    <group>
      <mesh position={[0, 0.45, 0]} castShadow>
        <cylinderGeometry args={[0.02, 0.025, 0.9, 6]} />
        <meshStandardMaterial color="#c99d74" />
      </mesh>
      <group ref={blades} position={[0, 0.88, 0.04]}>
        {colors.map((c, i) => (
          <mesh key={c} rotation={[0, 0, (i / 4) * Math.PI * 2]} position={[0, 0, 0]}>
            <boxGeometry args={[0.05, 0.3, 0.01]} />
            <meshStandardMaterial color={c} />
          </mesh>
        ))}
        <mesh>
          <sphereGeometry args={[0.035, 8, 6]} />
          <meshStandardMaterial color="#ffffff" />
        </mesh>
      </group>
    </group>
  );
}

function WoodCrate() {
  return (
    <group>
      <mesh position={[0, 0.22, 0]} castShadow receiveShadow>
        <boxGeometry args={[0.46, 0.44, 0.46]} />
        <meshStandardMaterial color="#c99d74" roughness={0.9} />
      </mesh>
      {[-0.1, 0.1].map((y) => (
        <mesh key={y} position={[0, 0.22 + y, 0]}>
          <boxGeometry args={[0.48, 0.05, 0.48]} />
          <meshStandardMaterial color="#a57b57" roughness={0.9} />
        </mesh>
      ))}
    </group>
  );
}

/** 업데이트 21-B: 주말 낚시 대회 한정 — 바람에 나부끼는 깃발 */
function FishingFlag() {
  const flag = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    if (flag.current) flag.current.rotation.y = Math.sin(clock.elapsedTime * 2.4) * 0.3;
  });
  return (
    <group>
      <mesh position={[0, 0.55, 0]} castShadow>
        <cylinderGeometry args={[0.025, 0.035, 1.1, 6]} />
        <meshStandardMaterial color="#c99d74" />
      </mesh>
      <mesh ref={flag} position={[0.2, 0.92, 0]}>
        <planeGeometry args={[0.4, 0.26]} />
        <meshStandardMaterial color="#6fb7e9" side={THREE.DoubleSide} roughness={0.7} />
      </mesh>
      <mesh position={[0.2, 0.92, 0.002]}>
        <planeGeometry args={[0.16, 0.08]} />
        <meshStandardMaterial color="#ffffff" side={THREE.DoubleSide} />
      </mesh>
      <mesh position={[0, 1.12, 0]}>
        <sphereGeometry args={[0.045, 8, 6]} />
        <meshStandardMaterial color="#ffd36e" />
      </mesh>
    </group>
  );
}

/** 업데이트 21-B: 꽃 축제 한정 — 꽃으로 엮은 둥근 아치 */
function FlowerArch() {
  const colors = ['#ff9eb5', '#ffd36e', '#b9a3ec', '#ffffff'];
  const flowers = Array.from({ length: 9 }, (_, i) => {
    const a = (i / 8) * Math.PI;
    return { x: Math.cos(a) * 0.5, y: 0.72 + Math.sin(a) * 0.5, c: colors[i % colors.length]! };
  });
  return (
    <group>
      {[-0.5, 0.5].map((x) => (
        <mesh key={x} position={[x, 0.36, 0]} castShadow>
          <cylinderGeometry args={[0.035, 0.045, 0.72, 6]} />
          <meshStandardMaterial color="#c99d74" />
        </mesh>
      ))}
      <mesh position={[0, 0.72, 0]} castShadow>
        <torusGeometry args={[0.5, 0.035, 6, 20, Math.PI]} />
        <meshStandardMaterial color="#6fb35d" roughness={0.9} />
      </mesh>
      {flowers.map((f, i) => (
        <mesh key={i} position={[f.x, f.y, 0]}>
          <sphereGeometry args={[0.07, 8, 6]} />
          <meshStandardMaterial color={f.c} roughness={0.6} />
        </mesh>
      ))}
    </group>
  );
}
