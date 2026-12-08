import type { ColorRepresentation } from 'three';

interface LowPolyMaterialProps {
  color: ColorRepresentation;
  emissive?: ColorRepresentation;
  emissiveIntensity?: number;
  transparent?: boolean;
  opacity?: number;
  roughness?: number;
}

/** 로우폴리 카툰 느낌의 기본 재질: 각진 면(flatShading) + 매트한 표면 */
export function LowPolyMaterial({ color, roughness = 0.9, ...rest }: LowPolyMaterialProps) {
  return <meshStandardMaterial color={color} flatShading roughness={roughness} metalness={0} {...rest} />;
}
