import type { Building } from '@little-forest/shared';
import { palette } from '../../theme/palette';
import { LowPolyMaterial } from '../../theme/materials';
import { glowMaterial } from '../../environment/nightGlow';

/** 밤에 켜지는 창문 불빛 색 */
const WINDOW_NIGHT = '#ffd58a';

export interface HouseStyle {
  wall: string;
  roof: string;
  door: string;
  trim: string;
  window: string;
  flowerBox: string;
}

const BASE_H = 0.3;
const WALL_H = 2.1;
const ROOF_H = 1.7;
const OVERHANG = 0.45;

/**
 * 작은 집 (임시 모델: 기본 도형 조합).
 * 나중에 GLB 모델로 바꿀 때는 이 컴포넌트 내부만 교체하면 된다. 위치·회전은 building 데이터가 정한다.
 * 로컬 좌표: 정면(문) = +z
 */
export function House({ building, style }: { building: Building; style: HouseStyle }) {
  const { width: w, depth: d } = building;
  const roofHalf = Math.max(w, d) / 2 + OVERHANG;
  const front = d / 2 + 0.03;
  const windowX = w / 2 - 0.8;

  return (
    <group position={[building.x, 0, building.z]} rotation-y={building.rotY}>
      {/* 돌 기초 */}
      <mesh position-y={BASE_H / 2} castShadow receiveShadow>
        <boxGeometry args={[w + 0.4, BASE_H, d + 0.4]} />
        <LowPolyMaterial color={palette.stoneDark} />
      </mesh>
      {/* 벽 */}
      <mesh position-y={BASE_H + WALL_H / 2} castShadow receiveShadow>
        <boxGeometry args={[w, WALL_H, d]} />
        <LowPolyMaterial color={style.wall} />
      </mesh>
      {/* 모서리 장식 */}
      {[
        [-1, -1],
        [1, -1],
        [-1, 1],
        [1, 1],
      ].map(([sx, sz], i) => (
        <mesh key={i} position={[(sx * w) / 2, BASE_H + WALL_H / 2, (sz * d) / 2]} castShadow>
          <boxGeometry args={[0.18, WALL_H, 0.18]} />
          <LowPolyMaterial color={style.trim} />
        </mesh>
      ))}
      {/* 지붕: 4각뿔을 집 비율에 맞게 늘림 */}
      <group position-y={BASE_H + WALL_H + ROOF_H / 2 - 0.05} scale={[(w / 2 + OVERHANG) / roofHalf, 1, (d / 2 + OVERHANG) / roofHalf]}>
        <mesh rotation-y={Math.PI / 4} castShadow receiveShadow>
          <coneGeometry args={[roofHalf * Math.SQRT2, ROOF_H, 4]} />
          <LowPolyMaterial color={style.roof} />
        </mesh>
      </group>
      {/* 굴뚝 */}
      <mesh position={[w / 4, BASE_H + WALL_H + 0.9, -d / 6]} castShadow>
        <boxGeometry args={[0.42, 1.1, 0.42]} />
        <LowPolyMaterial color={palette.stoneAlt} />
      </mesh>

      {/* 문 (윗부분이 둥근 문) */}
      <group position={[0, BASE_H, front]}>
        <mesh position-y={0.62} castShadow>
          <boxGeometry args={[0.84, 1.24, 0.1]} />
          <LowPolyMaterial color={style.door} />
        </mesh>
        <mesh position-y={1.24} rotation-x={Math.PI / 2} castShadow>
          <cylinderGeometry args={[0.42, 0.42, 0.1, 12, 1, false, Math.PI / 2, Math.PI]} />
          <LowPolyMaterial color={style.door} />
        </mesh>
        <mesh position={[0.25, 0.65, 0.07]}>
          <sphereGeometry args={[0.05, 8, 6]} />
          <LowPolyMaterial color={palette.lampGlow} />
        </mesh>
      </group>
      {/* 현관 디딤돌 */}
      <mesh position={[0, 0.07, d / 2 + 0.55]} receiveShadow castShadow>
        <boxGeometry args={[1.2, 0.14, 0.5]} />
        <LowPolyMaterial color={palette.stone} />
      </mesh>

      {/* 앞 창문 + 화분 */}
      {[-1, 1].map((side) => (
        <group key={side} position={[side * windowX, BASE_H + 1.25, front]}>
          <Window style={style} nightGlow />
          <mesh position={[0, -0.5, 0.12]} castShadow>
            <boxGeometry args={[0.8, 0.18, 0.24]} />
            <LowPolyMaterial color={style.flowerBox} />
          </mesh>
          {[-0.25, 0, 0.25].map((x, i) => (
            <mesh key={i} position={[x, -0.36, 0.14]}>
              <icosahedronGeometry args={[0.09, 0]} />
              <LowPolyMaterial color={palette.flower[(i + side + 3) % palette.flower.length]} />
            </mesh>
          ))}
        </group>
      ))}
      {/* 옆 창문 */}
      {[-1, 1].map((side) => (
        <group key={side} position={[(side * w) / 2 + side * 0.03, BASE_H + 1.25, 0]} rotation-y={(side * Math.PI) / 2}>
          <Window style={style} nightGlow />
        </group>
      ))}
    </group>
  );
}

/** 따뜻하게 빛나는 창문 (z=0 면에 붙어 +z 를 바라봄) */
/** nightGlow: 마을에 보이는 바깥 창문 — 업데이트 7-A 밤에는 노란 불빛이 켜진다 (집 안 창문은 그대로) */
export function Window({
  style,
  width = 0.8,
  height = 0.8,
  nightGlow = false,
}: {
  style: Pick<HouseStyle, 'trim' | 'window'>;
  width?: number;
  height?: number;
  nightGlow?: boolean;
}) {
  return (
    <group>
      <mesh castShadow>
        <boxGeometry args={[width, height, 0.08]} />
        <LowPolyMaterial color={style.trim} />
      </mesh>
      {nightGlow ? (
        <mesh position-z={0.03} material={glowMaterial(style.window, 0.35, WINDOW_NIGHT, 1.5)}>
          <boxGeometry args={[width - 0.18, height - 0.18, 0.06]} />
        </mesh>
      ) : (
        <mesh position-z={0.03}>
          <boxGeometry args={[width - 0.18, height - 0.18, 0.06]} />
          <LowPolyMaterial color={style.window} emissive={style.window} emissiveIntensity={0.35} roughness={0.4} />
        </mesh>
      )}
      <mesh position-z={0.065}>
        <boxGeometry args={[0.05, height - 0.18, 0.02]} />
        <LowPolyMaterial color={style.trim} />
      </mesh>
      <mesh position-z={0.065}>
        <boxGeometry args={[width - 0.18, 0.05, 0.02]} />
        <LowPolyMaterial color={style.trim} />
      </mesh>
    </group>
  );
}
