import { useProgressStore } from '../progress/progressStore';
import { useUiStore } from '../store/uiStore';
import { ownedSeeds, seedSeasonText } from '../game/interaction/gardenSeeds';
import { useActivityStore } from '../activity/activityStore';
import { plantSeed } from '../game/interaction/interactables';
import { gameTimeAt, getCollectible, GARDEN_CROPS, isInSeason } from '@little-forest/shared';

/**
 * 업데이트 8-4: 텃밭 빈 칸에서 어떤 씨앗을 심을지 고르는 작은 창 (씨앗이 두 종류 이상일 때만 열린다).
 * 보이는 개수는 서버가 보낸 가방 그대로. 고르면 씨앗 id 만 보내고, 작물은 서버가 정한다. Esc·바깥 누르기로 닫기.
 */
export function SeedPicker() {
  const plotId = useUiStore((s) => s.seedPickerPlot);
  const close = useUiStore((s) => s.setSeedPickerPlot);
  const inventory = useProgressStore((s) => s.progress?.inventory);
  const offset = useActivityStore((s) => s.clockOffset);
  const seeds = ownedSeeds(inventory ?? []);
  if (!plotId) return null;
  // 업데이트 22-B: 지금 계절 (서버 시각 기준 — 실제 제철 판단은 심을 때 서버가 한다)
  const season = gameTimeAt(Date.now() - offset).season;
  const no = Number(plotId.split('-')[1]) + 1;
  return (
    <div className="menu-backdrop" onClick={() => close(null)}>
      <div className="hud-card admin-panel seed-picker" role="dialog" aria-modal="true" aria-label="심을 씨앗 고르기" onClick={(e) => e.stopPropagation()}>
        <header className="admin-head">
          <h2>🌱 {no}번 칸에 무엇을 심을까요?</h2>
          <button type="button" className="message-close" onClick={() => close(null)} aria-label="닫기">
            ✕
          </button>
        </header>
        {seeds.length === 0 ? (
          <p className="admin-empty">씨앗이 없어요.</p>
        ) : (
          <ul className="seed-picker-list">
            {seeds.map((s) => (
              <li key={s.seedId}>
                <button
                  type="button"
                  className="seed-picker-choice"
                  onClick={() => {
                    close(null);
                    plantSeed(plotId, s.seedId);
                  }}
                >
                  <span className="seed-picker-emoji" aria-hidden>
                    {getCollectible(GARDEN_CROPS[s.seedId].crop)?.emoji ?? '🌱'}
                  </span>
                  <span className="seed-picker-name">
                    {s.name}
                    {seedSeasonText(s.seedId, season) && (
                      <small className={isInSeason(s.seedId, season) ? 'seed-picker-season in' : 'seed-picker-season'}> {seedSeasonText(s.seedId, season)}</small>
                    )}
                  </span>
                  <span className="seed-picker-count">🌱 {s.count}개</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="admin-hint">물을 두 번 주면 쑥쑥 자라요. 다 자라면 심은 사람이 거둘 수 있어요. 제철 채소는 더 빨리 자라고 하나 더 거둬요.</p>
      </div>
    </div>
  );
}
