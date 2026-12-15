import { useEffect, useState } from 'react';
import { useServerWakeStore } from '../net/serverWake';
import { ForestPanel } from './ForestPanel';

/** 깨우기 시작한 뒤 지난 초 (1초마다 갱신) */
function useElapsedSeconds(): number {
  const startedAt = useServerWakeStore((s) => s.startedAt);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(id);
  }, []);
  return startedAt ? Math.max(0, Math.floor((now - startedAt) / 1_000)) : 0;
}

/** 잠든 서버가 깨어나는 동안 보여 주는 화면 */
export function WakingForest() {
  const seconds = useElapsedSeconds();
  // 보통 1분쯤 걸리므로 60초를 기준으로 채우고, 넘으면 95% 에서 기다린다
  const percent = Math.min(95, Math.round((seconds / 60) * 100));
  return (
    <ForestPanel title="숲을 깨우는 중…" subtitle="한동안 아무도 오지 않아서 숲이 잠들어 있었어요.">
      <div className="wake-moon" aria-hidden>
        🌙💤
      </div>
      <div className="wake-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
        <span style={{ width: `${percent}%` }} />
      </div>
      <p className="wake-hint">
        깨어나는 데 1분쯤 걸려요. 창을 닫지 말고 조금만 기다려 주세요.
        <br />
        <span className="wake-seconds">{seconds}초 지났어요</span>
      </p>
      {seconds >= 75 && <p className="wake-hint">평소보다 오래 걸리고 있어요. 조금만 더 기다려 볼게요.</p>}
    </ForestPanel>
  );
}

/** 로그인 화면 아래에 작게: 로그인하는 동안 숲이 깨어나고 있다는 안내 */
export function WakingNote() {
  const status = useServerWakeStore((s) => s.status);
  if (status !== 'waking') return null;
  return (
    <p className="wake-note" role="status">
      🌙 숲이 잠들어 있어서 깨우고 있어요. 로그인하는 동안 준비할게요.
    </p>
  );
}
