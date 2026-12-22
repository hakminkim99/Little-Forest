import { useCompactHud } from './compactHud';
import { useEffect, useMemo, useRef, useState } from 'react';
import { villagerSpace, ADVENTURE_NAME, CAVE_NAME, HIDE_NAME, MINE2_NAME, isDeepMineSpace, getHouseInterior, resolveMinimapOn, spawnSpace, MONSTER_SPAWNS, BOSS_SPAWN, CAVE_MONSTER_SPAWNS, CAVE_BOSS_SPAWN, type MonsterSpawn } from '@little-forest/shared';
import { useHideSeekStore } from '../hideseek/hideSeekStore';
import { showOtherPlayerDots } from '../hideseek/hideSeekModel';
import { useActivityStore, villagerShown } from '../activity/activityStore';
import { localPose } from '../game/interaction/interactables';
import { useHomeEditStore } from '../game/homeEdit/homeEditStore';
import {
  BG_COLORS,
  MINIMAP_COLORS,
  minimapBackground,
  minimapFrameFor,
  minimapLabels,
  minimapMarkers,
  worldToMinimap,
  type MinimapFrame,
  type MinimapInput,
} from '../game/minimap/minimapModel';
import { ownerPoses } from '../game/pets/ownerPoses';
import { monsterShown, monsterTargets } from '../game/monsters/monsterTargets';
import { useNetworkStore } from '../net/networkStore';
import { useProgressStore } from '../progress/progressStore';
import { useQuestStore } from '../quest/questStore';
import { useUiStore } from '../store/uiStore';

/**
 * 미니맵 (업데이트 8-1). 오른쪽 위에 늘 떠 있는 작은 동그란 지도 + 누르거나 M 으로 여는 큰 지도.
 * - 배경(지형)은 공간이 바뀔 때 한 번만 그려 두고, 점만 초당 약 12번 다시 그린다.
 * - 위치는 React 상태가 아니라 매 프레임 갱신되는 값(localPose·ownerPoses·villagerShown)을 직접 읽는다.
 */

const SMALL_SIZE = 140;
const SMALL_SIZE_TOUCH = 100;
/** 업데이트 26-0: 휴대폰 간단 화면 */
const SMALL_SIZE_COMPACT = 82;
/** 점을 다시 그리는 간격 (ms) — 초당 약 12번 */
const REDRAW_MS = 80;

/** 몬스터 id → 사는 공간 (업데이트 23-C: 모험의 숲 또는 수정 동굴) */
const ALL_SPAWNS: readonly MonsterSpawn[] = [...MONSTER_SPAWNS, BOSS_SPAWN, ...CAVE_MONSTER_SPAWNS, CAVE_BOSS_SPAWN];
const MONSTER_SPACE = new Map(ALL_SPAWNS.map((s) => [s.id, spawnSpace(s)]));

/** 몬스터 위치 (업데이트 8-3A): 화면에 그려진 자리 */
export function readMonsterPositions(): MinimapInput['monsters'] {
  const out: { x: number; z: number; space: string }[] = [];
  for (const [id, pos] of monsterShown) {
    const t = monsterTargets.get(id);
    const space = MONSTER_SPACE.get(id);
    if (t && t.state !== 'dead' && space) out.push({ x: pos.x, z: pos.z, space });
  }
  return out;
}

/** 지금 그릴 점에 넣을 값들을 모은다 */
function readInput(space: string): MinimapInput {
  const players: { x: number; z: number; space: string }[] = [];
  // 업데이트 20-C: 숨바꼭질 판 중에는 다른 사람 점을 찍지 않는다 (대기·결과 단계에서만)
  const dots = showOtherPlayerDots(space, useHideSeekStore.getState().state);
  for (const p of useNetworkStore.getState().players) {
    if (!dots || p.isSelf || !p.connected) continue;
    const pose = ownerPoses.get(p.sessionId);
    if (pose) players.push({ x: pose.x, z: pose.z, space: p.space });
  }
  return {
    space,
    me: { x: localPose.x, z: localPose.z, rotY: localPose.rotY },
    players,
    villagers: [...villagerShown].map(([id, v]) => ({ x: v.x, z: v.z, space: villagerSpace(id) })),
    monsters: readMonsterPositions(),
  };
}

function frameTitle(frame: MinimapFrame): string {
  if (frame.kind === 'village') return '숲속 마을';
  if (frame.kind === 'mine') return isDeepMineSpace(frame.space) ? MINE2_NAME : '광산';
  if (frame.kind === 'adventure') return ADVENTURE_NAME;
  if (frame.kind === 'cave') return CAVE_NAME;
  if (frame.kind === 'hide') return HIDE_NAME;
  return getHouseInterior(frame.space)?.building.name ?? '집 안';
}

/** 배경(지형)을 오프스크린 캔버스에 한 번 그린다 */
function drawBackground(frame: MinimapFrame, size: number, dpr: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(size * dpr);
  canvas.height = Math.round(size * dpr);
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  ctx.scale(dpr, dpr);
  const k = size / (frame.half * 2);
  ctx.fillStyle = frame.kind === 'village' ? BG_COLORS.sea : frame.kind === 'mine' ? '#3a332d' : frame.kind === 'adventure' ? '#3f6b48' : frame.kind === 'cave' ? '#1d2236' : frame.kind === 'hide' ? '#7fb46a' : '#d9c3a0';
  ctx.fillRect(0, 0, size, size);
  const at = (x: number, z: number) => worldToMinimap(frame, x, z, size);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const s of minimapBackground(frame)) {
    if (s.t === 'circle') {
      const c = at(s.x, s.z);
      ctx.fillStyle = s.fill;
      ctx.beginPath();
      ctx.arc(c.px, c.py, Math.max(0.6, s.r * k), 0, Math.PI * 2);
      ctx.fill();
    } else if (s.t === 'poly') {
      ctx.fillStyle = s.fill;
      ctx.beginPath();
      s.pts.forEach((p, i) => {
        const c = at(p.x, p.z);
        if (i === 0) ctx.moveTo(c.px, c.py);
        else ctx.lineTo(c.px, c.py);
      });
      ctx.closePath();
      ctx.fill();
    } else {
      ctx.strokeStyle = s.stroke;
      ctx.lineWidth = Math.max(1, s.width * k);
      ctx.beginPath();
      s.pts.forEach((p, i) => {
        const c = at(p.x, p.z);
        if (i === 0) ctx.moveTo(c.px, c.py);
        else ctx.lineTo(c.px, c.py);
      });
      if (s.closed) ctx.closePath();
      ctx.stroke();
    }
  }
  return canvas;
}

/** 배경 + 점 (+ 큰 지도면 장소 이름) */
function drawFrame(ctx: CanvasRenderingContext2D, frame: MinimapFrame, size: number, dpr: number, bg: HTMLCanvasElement, big: boolean) {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, size, size);
  ctx.save();
  if (!big) {
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
    ctx.clip();
  }
  ctx.drawImage(bg, 0, 0, size, size);
  const at = (x: number, z: number) => worldToMinimap(frame, x, z, size);

  if (big) {
    ctx.font = 'bold 13px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.fillStyle = '#5b4636';
    for (const l of minimapLabels(frame)) {
      const c = at(l.x, l.z);
      ctx.strokeText(l.text, c.px, c.py - 14);
      ctx.fillText(l.text, c.px, c.py - 14);
    }
  }

  const scale = big ? 1.6 : 1;
  for (const m of minimapMarkers(readInput(frame.space))) {
    const c = at(m.x, m.z);
    ctx.globalAlpha = m.edge ? 0.75 : 1;
    if (m.kind === 'poi') {
      ctx.font = `${Math.round(11 * scale)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(m.icon ?? '', c.px, c.py);
      continue;
    }
    if (m.kind === 'me') {
      const r = 5 * scale;
      // 바라보는 방향 삼각형 (rotY 0 = +z = 미니맵 아래쪽)
      const dx = Math.sin(m.rotY ?? 0);
      const dy = Math.cos(m.rotY ?? 0);
      ctx.fillStyle = MINIMAP_COLORS.me;
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(c.px + dx * (r + 6 * scale), c.py + dy * (r + 6 * scale));
      ctx.lineTo(c.px - dy * r * 0.8, c.py + dx * r * 0.8);
      ctx.lineTo(c.px + dy * r * 0.8, c.py - dx * r * 0.8);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(c.px, c.py, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.stroke();
      continue;
    }
    const r = (m.kind === 'villager' ? 3 : 3.5) * scale;
    ctx.fillStyle = MINIMAP_COLORS[m.kind];
    ctx.strokeStyle = m.kind === 'villager' ? 'rgba(120, 90, 30, 0.8)' : '#fff';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(c.px, c.py, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.restore();
}

/** canvas 하나에 미니맵을 그리고 계속 다시 그린다 (공간·크기가 바뀌면 배경을 새로) */
function useMinimapCanvas(canvas: React.RefObject<HTMLCanvasElement | null>, frame: MinimapFrame | null, size: number, big: boolean) {
  useEffect(() => {
    const el = canvas.current;
    if (!el || !frame) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    el.width = Math.round(size * dpr);
    el.height = Math.round(size * dpr);
    const ctx = el.getContext('2d');
    if (!ctx) return;
    const bg = drawBackground(frame, size, dpr);
    let raf = 0;
    let last = -Infinity;
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      if (now - last < REDRAW_MS) return;
      last = now;
      drawFrame(ctx, frame, size, dpr, bg, big);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [canvas, frame, size, big]);
}

export function Minimap({ touch }: { touch: boolean }) {
  const space = useNetworkStore((s) => s.selfSpace);
  const enabled = useProgressStore((s) => resolveMinimapOn(s.settings));
  const open = useUiStore((s) => s.minimapOpen);
  const setOpen = useUiStore((s) => s.setMinimapOpen);
  const talking = useActivityStore((s) => s.dialogue !== null);
  const questPanel = useQuestStore((s) => s.panel !== null);
  const editing = useHomeEditStore((s) => s.target !== null);
  const dimmed = talking || questPanel || editing;
  const frame = useMemo(() => minimapFrameFor(space), [space]);
  const compact = useCompactHud();
  const size = compact ? SMALL_SIZE_COMPACT : touch ? SMALL_SIZE_TOUCH : SMALL_SIZE;
  const small = useRef<HTMLCanvasElement>(null);
  useMinimapCanvas(small, enabled ? frame : null, size, false);

  // 미니맵을 끄거나 그릴 수 없는 공간이면 큰 지도도 닫는다
  useEffect(() => {
    if (open && (!enabled || !frame)) setOpen(false);
  }, [open, enabled, frame, setOpen]);

  if (!enabled || !frame) return null;
  return (
    <>
      <button
        type="button"
        className={`hud-card hud-minimap${dimmed ? ' dimmed' : ''}`}
        style={{ width: size + 6, height: size + 6 }}
        aria-label="미니맵 — 눌러서 크게 보기 (M)"
        title="미니맵 (M)"
        disabled={dimmed}
        onClick={(e) => {
          e.currentTarget.blur();
          setOpen(true);
        }}
      >
        <canvas ref={small} style={{ width: size, height: size }} aria-hidden />
      </button>
    </>
  );
}

/** 크게 본 미니맵 (Hud 맨 바깥에 그려서 다른 HUD 위에 뜬다 — 퀘스트 창과 같은 자리) */
export function MinimapBigOverlay() {
  const space = useNetworkStore((s) => s.selfSpace);
  const enabled = useProgressStore((s) => resolveMinimapOn(s.settings));
  const open = useUiStore((s) => s.minimapOpen);
  const setOpen = useUiStore((s) => s.setMinimapOpen);
  const frame = useMemo(() => minimapFrameFor(space), [space]);
  if (!open || !enabled || !frame) return null;
  return <BigMap frame={frame} onClose={() => setOpen(false)} />;
}

function BigMap({ frame, onClose }: { frame: MinimapFrame; onClose: () => void }) {
  const [size] = useState(() => Math.round(Math.max(220, Math.min(560, window.innerWidth * 0.84, window.innerHeight * 0.68))));
  const canvas = useRef<HTMLCanvasElement>(null);
  useMinimapCanvas(canvas, frame, size, true);
  return (
    <div className="menu-backdrop minimap-backdrop" onClick={onClose}>
      <div className="hud-card minimap-big" role="dialog" aria-modal="true" aria-label="큰 지도" onClick={(e) => e.stopPropagation()}>
        <div className="minimap-big-head">
          <strong>🗺️ {frameTitle(frame)}</strong>
          <button type="button" className="small-button" onClick={onClose} aria-label="지도 닫기">
            닫기
          </button>
        </div>
        <canvas ref={canvas} style={{ width: size, height: size }} aria-hidden />
        <ul className="minimap-legend">
          <li>
            <i style={{ background: MINIMAP_COLORS.me }} /> 나
          </li>
          <li>
            <i style={{ background: MINIMAP_COLORS.player }} /> 친구
          </li>
          <li>
            <i style={{ background: MINIMAP_COLORS.villager }} /> 주민
          </li>
          <li>
            <i style={{ background: MINIMAP_COLORS.monster }} /> 몬스터
          </li>
        </ul>
        <p className="minimap-big-hint">
          <kbd>M</kbd> 또는 <kbd>Esc</kbd> 로 닫기
        </p>
      </div>
    </div>
  );
}
