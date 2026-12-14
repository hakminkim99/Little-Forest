import * as THREE from 'three';

/**
 * 업데이트 7-A: 밤에 켜지는 불빛 (가로등 전구·집 창문·버섯 램프·가로등 빛무리).
 * 같은 모양끼리 재질 하나를 같이 쓰고(StaticMerge 로 합쳐져도 그 재질 그대로 쓰인다),
 * DayNightDriver 가 매 프레임 applyNightGlow(밝기) 로 한꺼번에 바꾼다.
 */
interface GlowEntry {
  material: THREE.MeshStandardMaterial;
  dayColor: THREE.Color;
  nightColor: THREE.Color;
  dayIntensity: number;
  nightIntensity: number;
}

const entries = new Map<string, GlowEntry>();
const fades = new Set<{ material: THREE.Material & { opacity: number }; max: number }>();
let lastGlow = -1;

/** 낮에는 dayColor·dayIntensity, 밤에는 nightColor·nightIntensity 로 빛나는 공용 재질 */
export function glowMaterial(color: string, dayIntensity: number, nightColor: string, nightIntensity: number): THREE.MeshStandardMaterial {
  const key = `${color}|${dayIntensity}|${nightColor}|${nightIntensity}`;
  let e = entries.get(key);
  if (!e) {
    const material = new THREE.MeshStandardMaterial({
      color,
      emissive: color,
      emissiveIntensity: dayIntensity,
      roughness: 0.4,
      metalness: 0,
      flatShading: true,
    });
    e = { material, dayColor: new THREE.Color(color), nightColor: new THREE.Color(nightColor), dayIntensity, nightIntensity };
    entries.set(key, e);
    setEntry(e, Math.max(0, lastGlow));
  }
  return e.material;
}

/** 밤에만 보이는 빛무리용 재질 (투명도가 0 → max) */
export function registerNightFade<M extends THREE.Material & { opacity: number }>(material: M, max: number): M {
  fades.add({ material, max });
  material.opacity = Math.max(0, lastGlow) * max;
  material.visible = material.opacity > 0.001;
  return material;
}

function setEntry(e: GlowEntry, glow: number) {
  e.material.emissive.copy(e.dayColor).lerp(e.nightColor, glow);
  e.material.emissiveIntensity = e.dayIntensity + (e.nightIntensity - e.dayIntensity) * glow;
}

/** 0 = 낮, 1 = 한밤 */
export function applyNightGlow(glow: number): void {
  if (Math.abs(glow - lastGlow) < 0.002) return;
  lastGlow = glow;
  for (const e of entries.values()) setEntry(e, glow);
  for (const f of fades) {
    f.material.opacity = glow * f.max;
    f.material.visible = f.material.opacity > 0.001;
  }
}

/** 동그랗게 퍼지는 부드러운 빛 (빛무리·땅에 비친 불빛) */
let radialTexture: THREE.CanvasTexture | null = null;
export function radialGlowTexture(): THREE.Texture {
  if (radialTexture) return radialTexture;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.55)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  radialTexture = new THREE.CanvasTexture(canvas);
  radialTexture.colorSpace = THREE.SRGBColorSpace;
  return radialTexture;
}
