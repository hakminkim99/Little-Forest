import { WEATHER_INFO, formatGameClock, formatSeasonDay } from '@little-forest/shared';
import { useForestClock } from '../game/environment/gameClock';

/**
 * 업데이트 10: 오른쪽 위 숲의 시계 — "🌸 봄 3일 · 오전 9:20 · 🌧️".
 * 숲의 하루는 실제 48분, 한 계절은 실제 하루. 날씨는 숲의 4시간(실제 8분)마다 바뀔 수 있다.
 */
export function ForestClock() {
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
