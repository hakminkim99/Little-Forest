import { WEATHER_INFO, formatGameClock, formatSeasonDay } from '@little-forest/shared';
import { useForestClock } from '../game/environment/gameClock';
import { useUiStore } from '../store/uiStore';
import { useCompactHud } from './compactHud';
import { useHudPopup } from './hudPopup';

/**
 * 업데이트 10: 오른쪽 위 숲의 시계 — "🌸 봄 3일 · 오전 9:20 · 🌧️".
 * 숲의 하루는 실제 48분, 한 계절은 실제 하루. 날씨는 숲의 4시간(실제 8분)마다 바뀔 수 있다.
 */
export function ForestClock() {
  return useCompactHud() ? <CompactClock /> : <ClockCard />;
}

/** 업데이트 26-0: 휴대폰 — 날씨·시각만 (오전·오후는 창 안에). 누르면 장소·계절·날짜·날씨가 있는 작은 창 */
function CompactClock() {
  const { time, weather } = useForestClock();
  const place = useUiStore((s) => s.placeName);
  const [open, setOpen] = useHudPopup('clock');
  const w = WEATHER_INFO[weather];
  const clock = formatGameClock(time.hour);
  return (
    <div className="hud-chip-wrap" data-hud-popup="clock">
      <button
        type="button"
        className="hud-card hud-chip"
        aria-expanded={open}
        aria-label={`${formatSeasonDay(time)}, ${clock}, 날씨 ${w.name} — 눌러서 자세히 보기`}
        onClick={() => setOpen(!open)}
      >
        <span aria-hidden>{w.emoji}</span> {clock.replace(/^\S+ /, '')}
      </button>
      {open && (
        <div className="hud-card hud-popover hud-popover-left" role="dialog" aria-label="숲의 시계">
          <strong>📍 {place ?? '숲속 마을'}</strong>
          <span>
            {formatSeasonDay(time)} · {clock}
          </span>
          <span>
            {w.emoji} 지금 날씨: {w.name}
          </span>
          <small>숲의 하루는 실제 48분이에요.</small>
        </div>
      )}
    </div>
  );
}

function ClockCard() {
  const { time, weather } = useForestClock();
  const w = WEATHER_INFO[weather];
  return (
    <div
      className="hud-card hud-clock"
      title={`숲의 시계 — 하루는 실제 48분, 계절은 실제 하루마다 바뀌어요. 지금 날씨: ${w.name}`}
      aria-label={`${formatSeasonDay(time)}, ${formatGameClock(time.hour)}, 날씨 ${w.name}`}
    >
      <span>{formatSeasonDay(time)}</span>
      <span className="hud-clock-sep" aria-hidden>
        ·
      </span>
      <span>{formatGameClock(time.hour)}</span>
      <span className="hud-clock-sep" aria-hidden>
        ·
      </span>
      <span aria-hidden>{w.emoji}</span>
    </div>
  );
}
