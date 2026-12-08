/** 지면(xz 평면) 위의 2D 좌표. +x = 동쪽, +z = 남쪽 (Three.js 기본 좌표계) */
export interface Vec2 {
  x: number;
  z: number;
}

export const vec2 = (x: number, z: number): Vec2 => ({ x, z });

export function distance(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

export function distanceToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const abx = b.x - a.x;
  const abz = b.z - a.z;
  const len2 = abx * abx + abz * abz;
  let t = len2 === 0 ? 0 : ((p.x - a.x) * abx + (p.z - a.z) * abz) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + abx * t), p.z - (a.z + abz * t));
}

export function distanceToPolyline(p: Vec2, points: readonly Vec2[], closed = false): number {
  const n = points.length;
  if (n === 0) return Infinity;
  if (n === 1) return distance(p, points[0]);
  const segments = closed ? n : n - 1;
  let min = Infinity;
  for (let i = 0; i < segments; i++) {
    min = Math.min(min, distanceToSegment(p, points[i], points[(i + 1) % n]));
  }
  return min;
}

/** 폴리라인을 일정 간격(step)의 점들로 촘촘하게 나눈다. */
export function densifyPolyline(points: readonly Vec2[], step: number, closed = false): Vec2[] {
  const out: Vec2[] = [];
  const n = points.length;
  const segments = closed ? n : n - 1;
  for (let i = 0; i < segments; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    const len = distance(a, b);
    const count = Math.max(1, Math.ceil(len / step));
    for (let k = 0; k < count; k++) {
      const t = k / count;
      out.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
    }
  }
  if (!closed && n > 0) out.push({ ...points[n - 1] });
  return out;
}

/** 시드 기반 난수 (mulberry32). 같은 시드 → 클라이언트와 서버에서 같은 결과. */
export function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 로컬 좌표(lx, lz)를 회전 rotY 후 (x, z)로 옮긴 월드 좌표. Three.js의 rotation.y 와 같은 규칙. */
export function localToWorld(x: number, z: number, rotY: number, lx: number, lz: number): Vec2 {
  const c = Math.cos(rotY);
  const s = Math.sin(rotY);
  return { x: x + lx * c + lz * s, z: z - lx * s + lz * c };
}

/** 월드 좌표를 (x, z, rotY) 기준 로컬 좌표로. localToWorld 의 역변환. */
export function worldToLocal(x: number, z: number, rotY: number, wx: number, wz: number): Vec2 {
  const dx = wx - x;
  const dz = wz - z;
  const c = Math.cos(rotY);
  const s = Math.sin(rotY);
  return { x: dx * c - dz * s, z: dx * s + dz * c };
}

/** (x, z)에서 (tx, tz)를 바라보는 rotY. 로컬 +z(정면)가 대상 쪽을 향한다. */
export function facing(x: number, z: number, tx = 0, tz = 0): number {
  return Math.atan2(tx - x, tz - z);
}
