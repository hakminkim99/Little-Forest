import { useForestClock } from '../game/environment/gameClock';
import { NO_COLLECTION, useProgressStore } from '../progress/progressStore';
import { nowAppearingView } from '../collection/nowAppearingModel';
import { useCompactHud } from './compactHud';
import { useHudPopup } from './hudPopup';

/**
 * 업데이트 22-C: HUD 시계 옆 "🔎 지금 나오는 것" — 지금 숲의 시계에 맞는 물고기·곤충 중 잡아 본 것만 보여 준다.
 * 실제로 무엇이 나오는지는 서버가 정한다 (여기는 안내만). 버튼이라 휴대폰에서도 누르기만 하면 된다.
 */
export function NowAppearing() {
  // 업데이트 26-0: 휴대폰에서는 아이콘만, 작은 창은 한 번에 하나
  const compact = useCompactHud();
  const [open, setOpen] = useHudPopup('now');
  const { time, weather } = useForestClock();
  const collection = useProgressStore((s) => s.progress?.collection ?? NO_COLLECTION);
  const view = open ? nowAppearingView(time, weather, collection.map((c) => c.itemId)) : null;
  return (
    <div className="now-appearing" data-hud-popup="now">
      <button type="button" className="hud-card now-appearing-button" aria-label="지금 나오는 것" aria-expanded={open} onClick={() => setOpen(!open)}>
        {compact ? '🔎' : '🔎 지금 나오는 것'}
      </button>
      {view && (
        <div className="now-appearing-panel" role="dialog" aria-label="지금 나오는 물고기와 곤충">
          <h4>🎣 물고기</h4>
          <Row items={view.fish} unseen={view.unseenFish} />
          <h4>🦋 곤충</h4>
          <Row items={view.bugs} unseen={view.unseenBugs} empty="지금은 곤충들이 쉬고 있어요." />
          <p className="now-appearing-more">시간·계절·날씨가 바뀌면 나오는 친구도 바뀌어요.</p>
        </div>
      )}
    </div>
  );
}

function Row({ items, unseen, empty }: { items: { id: string; label: string }[]; unseen: number; empty?: string }) {
  if (items.length === 0 && unseen === 0) return <p className="now-appearing-more">{empty ?? '지금은 없어요.'}</p>;
  return (
    <>
      {items.length > 0 && (
        <ul>
          {items.map((i) => (
            <li key={i.id}>{i.label}</li>
          ))}
        </ul>
      )}
      {unseen > 0 && <p className="now-appearing-more">아직 못 만난 친구 {unseen}마리</p>}
    </>
  );
}
