import { useEffect } from 'react';
import { BOSSES, CAVE_ENTER_MESSAGE, bossEnterNoticeFor, isAdventureSpace } from '@little-forest/shared';
import { useNetworkStore } from '../net/networkStore';
import { getVillageConnection } from '../net/villageConnection';
import { useSocialStore } from '../social/socialStore';
import { runSpaceTransition } from '../game/space/spaceTransition';
import { cavePortalView, useCavePortalStore } from '../game/cave/cavePortal';
import { useCombatStore } from '../game/combat/combatStore';
import { monsterTargets } from '../game/monsters/monsterTargets';
import { playSfx } from '../sound/soundscape';

/**
 * 업데이트 23-C: 숲 포탈 앞 확인창. [들어가기] → 동굴로 (서버가 포탈 앞인지 다시 잰다), [다음에] → 닫기.
 * 숲을 떠나면(기절·나가기) 저절로 닫힌다.
 */
export function CavePortalDialog() {
  const open = useCavePortalStore((s) => s.open);
  const setOpen = useCavePortalStore((s) => s.setOpen);
  const inForest = useNetworkStore((s) => isAdventureSpace(s.selfSpace));
  const selfId = useNetworkStore((s) => s.selfSessionId);
  const gear = useCombatStore((s) => (selfId ? s.gear[selfId] : undefined));
  useEffect(() => {
    if (open && !inForest) setOpen(false);
  }, [open, inForest, setOpen]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, setOpen]);
  if (!open || !inForest) return null;
  const view = cavePortalView(gear?.weapon ?? 0, gear?.armor ?? 0);
  const enter = () => {
    setOpen(false);
    const connection = getVillageConnection();
    if (!connection) return;
    playSfx('portal');
    void runSpaceTransition(() => connection.enterCave()).then((ok) => {
      if (!ok) return;
      const toast = useSocialStore.getState().toast;
      toast(CAVE_ENTER_MESSAGE);
      const boss = monsterTargets.get(BOSSES.crystalking.id);
      if (boss) toast(bossEnterNoticeFor('crystalking', boss.state !== 'dead'));
    });
  };
  return (
    <div className="hud-card cave-portal" role="dialog" aria-modal="false" aria-label={view.title}>
      <div className="cave-portal-title">{view.title}</div>
      <p className="cave-portal-warning">{view.warning}</p>
      {view.advice && <p className="cave-portal-advice">{view.advice}</p>}
      <div className="cave-portal-actions">
        <button type="button" className="dialogue-next" onClick={enter} autoFocus>
          {view.enterLabel}
        </button>
        <button type="button" className="small-button" onClick={() => setOpen(false)}>
          {view.cancelLabel}
        </button>
      </div>
    </div>
  );
}
