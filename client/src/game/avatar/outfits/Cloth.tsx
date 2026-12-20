/** 옷 도형 재질 (캐릭터와 같은 부드러운 질감) */
export function Cloth({ color, roughness = 0.7 }: { color: string; roughness?: number }) {
  return <meshStandardMaterial color={color} roughness={roughness} metalness={0} />;
}
