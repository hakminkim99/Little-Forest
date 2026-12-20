import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { WHIRL, bossInSpace, isBattleSpace, type CombatMove, type ConsumableId } from '@little-forest/shared';
import { useProgressStore } from '../progress/progressStore';
import { useNetworkStore } from '../net/networkStore';
import { useCombatStore } from '../game/combat/combatStore';
import { cooldownLeft, tryCombat, tryEat } from '../game/combat/combatActions';
import { monsterTargets } from '../game/monsters/monsterTargets';

/**
 * 업데이트 8-3B: 전투 화면 (모험의 숲 안에서만 보인다).
 * - CombatBars: 왼쪽 아래 플레이어 카드 위 HP(빨강~분홍)·MP(파랑) 바와 숫자. 기절하면 "어질어질" 안내
 * - CombatButtons: 오른쪽 아래 🍑 · 🍋 (업데이트 8-4, 개수 표시) · ⚔️ 공격 · 🌀 회오리 베기 (쿨다운 원형 표시). 터치·마우스 모두
 * 마을·집·광산에서는 바도 숫자도 숨긴다 (보이지 않아도 서버에서 천천히 찬다).
 */
export function useInAdventure(): boolean {
  return useNetworkStore((s) => isBattleSpace(s.selfSpace));
}

export function CombatBars() {
  const inForest = useInAdventure();
  const self = useCombatStore((s) => s.self);
  const fainted = useCombatStore((s) => s.faintUntil !== null) || (!!self && self.hp <= 0);
  if (!inForest || !self) return null;
  return (
    <div className="hud-card combat-bars" aria-label="체력과 마력">
      <Bar kind="hp" label="HP" value={self.hp} max={self.maxHp} />
      <Bar kind="mp" label="MP" value={self.mp} max={self.maxMp} />
      {fainted && (
        <div className="combat-faint" role="status">
          어질어질… 💫 곧 분수 옆에서 깨어나요
        </div>
      )}
    </div>
  );
}

function Bar({ kind, label, value, max }: { kind: 'hp' | 'mp'; label: string; value: number; max: number }) {
  const ratio = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  return (
    <div className={`combat-bar combat-bar-${kind}${kind === 'hp' && ratio <= 0.3 ? ' low' : ''}`}>
      <span className="combat-bar-label">{label}</span>
      <span className="combat-bar-track" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value}>
        <span className="combat-bar-fill" style={{ width: `${ratio * 100}%` }} />
      </span>
      <span className="combat-bar-num">
        {value} / {max}
      </span>
    </div>
  );
}

/**
 * 업데이트 17: 보스 체력바 (위쪽 가운데). 숲지기 고목왕과 싸우는 중(쫓거나 공격 중, 또는 체력이 줄었을 때)에만 보인다.
 * 업데이트 23-C: 지금 공간의 보스 (숲 = 고목왕, 동굴 = 수정 골렘왕).
 * 몬스터 값은 매 프레임 바뀌는 모듈 변수라 0.2초마다 한 번 읽는다.
 */
export function BossBar() {
  const inForest = useInAdventure();
  const def = useNetworkStore((s) => bossInSpace(s.selfSpace));
  const [boss, setBoss] = useState<{ hp: number; maxHp: number } | null>(null);
  useEffect(() => {
    if (!inForest || !def) {
      setBoss(null);
      return;
    }
    const read = () => {
      const t = monsterTargets.get(def.id);
      const fighting = !!t && t.state !== 'dead' && (t.state === 'chase' || t.state === 'attack' || t.hp < t.maxHp);
      setBoss((prev) => {
        if (!fighting || !t) return prev ? null : prev;
        return prev && prev.hp === t.hp && prev.maxHp === t.maxHp ? prev : { hp: t.hp, maxHp: t.maxHp };
      });
    };
    read();
    const id = window.setInterval(read, 200);
    return () => window.clearInterval(id);
  }, [inForest, def]);
  if (!inForest || !boss || !def) return null;
  const ratio = boss.maxHp > 0 ? Math.max(0, Math.min(1, boss.hp / boss.maxHp)) : 0;
  return (
    <div className="hud-card boss-bar" role="status" aria-label={`${def.name} 체력`}>
      <span className="boss-bar-name">👑 {def.name}</span>
      <span className="boss-bar-track" role="meter" aria-valuemin={0} aria-valuemax={boss.maxHp} aria-valuenow={boss.hp}>
        <span className="boss-bar-fill" style={{ width: `${ratio * 100}%` }} />
      </span>
      <span className="boss-bar-num">
        {boss.hp} / {boss.maxHp}
      </span>
    </div>
  );
}

export function CombatButtons() {
  const inForest = useInAdventure();
  const mp = useCombatStore((s) => s.self?.mp ?? 0);
  if (!inForest) return null;
  return (
    <div className="combat-buttons">
      <WhetstoneBadge />
      <EatButton itemId="peach" emoji="🍑" name="복숭아 먹기" keyName="1" />
      <EatButton itemId="lemon" emoji="🍋" name="레몬 먹기" keyName="2" />
      <CombatButton move="whirl" emoji="🌀" name="회오리 베기" keyName="Shift" dim={mp < WHIRL.mpCost} note={`MP ${WHIRL.mpCost}`} />
      <CombatButton move="attack" emoji="⚔️" name="공격" keyName="클릭/J" big />
    </div>
  );
}

function CombatButton({ move, emoji, name, keyName, big = false, dim = false, note }: { move: CombatMove; emoji: string; name: string; keyName: string; big?: boolean; dim?: boolean; note?: string }) {
  const ring = useRef<HTMLSpanElement>(null);
  // 쿨다운 원형 표시: 매 프레임 바뀌는 값이라 React 상태 대신 스타일을 직접 고친다
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const left = cooldownLeft(move);
      if (ring.current) ring.current.style.setProperty('--cd', `${left * 360}deg`);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [move]);
  // 누르는 순간 한 번 (꾹 눌러도 연속 공격 안 됨). 버튼에 포커스가 남아 Space·Enter 가 다시 누르지 않게
  const press = (e: PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.currentTarget.blur();
    tryCombat(move);
  };
  return (
    <button
      type="button"
      className={`hud-card combat-button${big ? ' big' : ''}${dim ? ' dim' : ''}`}
      aria-label={`${name} (${keyName})`}
      onPointerDown={press}
      onKeyDown={(e) => e.preventDefault()}
    >
      <span className="combat-button-cd" ref={ring} aria-hidden />
      <span className="combat-button-emoji" aria-hidden>
        {emoji}
      </span>
      <span className="combat-button-key">{keyName}</span>
      {note && <span className="combat-button-note">{note}</span>}
    </button>
  );
}

/** 업데이트 8-4: 🍑 · 🍋 먹기 버튼 (개수 표시, 없으면 흐리게). 누르는 순간 한 번 */
function EatButton({ itemId, emoji, name, keyName }: { itemId: ConsumableId; emoji: string; name: string; keyName: string }) {
  const count = useProgressStore((s) => s.progress?.inventory.find((i) => i.itemId === itemId)?.quantity ?? 0);
  const press = (e: PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.currentTarget.blur();
    tryEat(itemId);
  };
  return (
    <button
      type="button"
      className={`hud-card combat-button eat${count <= 0 ? ' dim' : ''}`}
      aria-label={`${name} (${keyName}) — ${count}개`}
      onPointerDown={press}
      onKeyDown={(e) => e.preventDefault()}
    >
      <span className="combat-button-emoji" aria-hidden>
        {emoji}
      </span>
      <span className="combat-button-key">{keyName}</span>
      <span className="combat-button-note count">{count}</span>
    </button>
  );
}

/** 업데이트 20-B: 숫돌 남은 시간 (서버가 알려 준 시간으로 1초마다 다시 그린다). 없으면 아무것도 안 보인다 */
export function formatBuffLeft(ms: number): string {
  const sec = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}

function WhetstoneBadge() {
  const until = useCombatStore((s) => s.buffUntil);
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (until === null) return;
    const id = window.setInterval(() => {
      const t = performance.now();
      setNow(t);
      if (t >= until) useCombatStore.getState().setBuff(null);
    }, 1000);
    return () => window.clearInterval(id);
  }, [until]);
  if (until === null || now >= until) return null;
  return (
    <div className="hud-card combat-buff" role="status" aria-label={`날 세우는 숫돌 효과 ${formatBuffLeft(until - now)} 남음`}>
      <span aria-hidden>🗡️</span> {formatBuffLeft(until - now)}
    </div>
  );
}
