import { palette } from '../../../theme/palette';
import { Ball, Cylinder } from './parts';
import type { InteriorTheme } from './themes';

/** 전등이 실제로 비추는 빛 (따뜻하고 가까운 곳만, 그림자 없음 → 가볍다) */
const LAMP_LIGHT = '#ffd59a';

/** 침대 옆 작은 조명 (협탁 위). 바닥 = 협탁 윗면 */
export function TableLamp({ theme }: { theme: InteriorTheme }) {
  return (
    <group>
      <Cylinder top={0.07} bottom={0.08} height={0.03} segments={10} position={[0, 0.015, 0]} color={theme.woodDark} shadow={false} />
      <Cylinder top={0.018} height={0.2} segments={6} position={[0, 0.12, 0]} color={theme.woodDark} shadow={false} />
      <Cylinder
        top={theme.rounded ? 0.1 : 0.08}
        bottom={0.12}
        height={0.16}
        segments={10}
        position={[0, 0.3, 0]}
        color={theme.lampShade}
        emissive={palette.lampGlow}
        emissiveIntensity={0.55}
        shadow={false}
      />
      <pointLight position={[0, 0.3, 0.15]} color={LAMP_LIGHT} intensity={2.2} distance={3.2} decay={2} />
    </group>
  );
}

/** 거실 스탠드 조명 (바닥에 서는 키 큰 등) */
export function FloorLamp({ height, theme }: { height: number; theme: InteriorTheme }) {
  return (
    <group>
      <Cylinder top={0.15} bottom={0.17} height={0.04} segments={12} position={[0, 0.02, 0]} color={theme.woodDark} />
      <Cylinder top={0.022} height={height - 0.28} segments={6} position={[0, (height - 0.28) / 2, 0]} color={theme.woodDark} />
      <Cylinder
        top={0.12}
        bottom={0.18}
        height={0.28}
        segments={12}
        position={[0, height - 0.14, 0]}
        color={theme.lampShade}
        emissive={palette.lampGlow}
        emissiveIntensity={0.55}
      />
      <pointLight position={[0, height - 0.2, 0.2]} color={LAMP_LIGHT} intensity={2.6} distance={4} decay={2} />
    </group>
  );
}

/** 책상 위 스탠드 (작은 팔 + 갓). 빛은 내지 않고 은은하게 빛나는 갓만 */
export function DeskLamp({ theme }: { theme: InteriorTheme }) {
  return (
    <group>
      <Cylinder top={0.06} bottom={0.07} height={0.025} segments={10} position={[0, 0.0125, 0]} color={theme.accent} shadow={false} />
      <Cylinder top={0.014} height={0.26} segments={6} position={[0, 0.14, 0]} rotation={[0.25, 0, 0]} color={theme.woodDark} shadow={false} />
      <Cylinder
        top={0.035}
        bottom={0.08}
        height={0.09}
        segments={10}
        position={[0, 0.27, 0.07]}
        rotation={[0.5, 0, 0]}
        color={theme.accent}
        emissive={theme.accent}
        emissiveIntensity={0.15}
        shadow={false}
      />
      <Ball radius={0.03} position={[0, 0.24, 0.1]} color={palette.lampGlow} emissive={palette.lampGlow} emissiveIntensity={0.9} shadow={false} />
    </group>
  );
}
