import { useEffect, useState } from 'react';
import { useNetworkStore } from '../net/networkStore';
import { getVillageConnection } from '../net/villageConnection';
import { useProgressStore } from '../progress/progressStore';
import { useUiStore } from '../store/uiStore';

/** 이보다 오래 걸리면 "오래 걸려요" 안내 */
const SLOW_AFTER_MS = 12_000;

/**
 * 마을에 들어갈 때의 로딩 화면.
 * 단계: 게임 서버 연결 → 내 저장 데이터 받기 → 3D 마을 그리기. 셋 다 끝나면 부드럽게 사라진다.
 * 서버에 닿지 않거나 입장이 거절되면 여기서 이유와 할 수 있는 일을 보여 준다.
 */
export function LoadingOverlay({ onLeave }: { onLeave: () => void }) {
  const status = useNetworkStore((s) => s.status);
  const detail = useNetworkStore((s) => s.detail);
  const hasData = useProgressStore((s) => s.progress !== null);
  const sceneReady = useUiStore((s) => s.sceneReady);
  const [dismissed, setDismissed] = useState(false);
  const [slow, setSlow] = useState(false);
  const [fading, setFading] = useState(false);

  const connected = status === 'connected' || status === 'reconnecting';
  const done = connected && hasData && sceneReady;

  useEffect(() => {
    const id = setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    return () => clearTimeout(id);
  }, []);

  useEffect(() => {
    if (!done) return;
    setFading(true);
    const id = setTimeout(() => setDismissed(true), 450);
    return () => clearTimeout(id);
  }, [done]);

  if (dismissed) return null;

  const failed = status === 'offline' || status === 'rejected';
  const steps = [
    { label: '게임 서버에 연결', done: connected, active: !connected },
    { label: '내 정보 불러오기', done: hasData, active: connected && !hasData },
    { label: '숲속 마을 그리기', done: sceneReady, active: !sceneReady },
  ];

  return (
    <div className={fading ? 'loading-overlay fading' : 'loading-overlay'} role="dialog" aria-modal="true" aria-label="마을에 들어가는 중">
      <div className="loading-card">
        <div className="loading-brand">🌿 LITTLE FOREST</div>
        {!failed ? (
          <>
            <div className="loading-leaf" aria-hidden>
              🍃
            </div>
            <h2>숲으로 가는 중…</h2>
            <ul className="loading-steps">
              {steps.map((s) => (
                <li key={s.label} className={s.done ? 'done' : s.active ? 'active' : ''}>
                  <span aria-hidden>{s.done ? '✅' : s.active ? '⏳' : '·'}</span> {s.label}
                </li>
              ))}
            </ul>
            {slow && <p className="loading-hint">조금 오래 걸리고 있어요. 숲이 잠들어 있었다면 깨어나는 데 1분쯤 걸려요. 잠시만 기다려 주세요.</p>}
          </>
        ) : status === 'rejected' ? (
          <>
            <h2>마을에 들어갈 수 없어요</h2>
            <p className="loading-hint">{detail ?? '이 마을의 구성원이 아니거나 마을이 가득 찼어요.'}</p>
            <div className="loading-actions">
              <button type="button" className="start-button" onClick={() => window.location.reload()}>
                다시 시도
              </button>
              <button type="button" className="link-button" onClick={onLeave}>
                처음 화면으로
              </button>
            </div>
          </>
        ) : (
          <>
            <h2>게임 서버에 연결할 수 없어요</h2>
            <p className="loading-hint">
              {detail ?? ''} 서버가 잠깐 쉬고 있거나 인터넷이 끊겼을 수 있어요. 몇 초마다 자동으로 다시 시도해요.
            </p>
            <div className="loading-actions">
              <button type="button" className="start-button" onClick={() => getVillageConnection()?.retryNow()}>
                지금 다시 연결
              </button>
              <button type="button" className="link-button" onClick={() => setDismissed(true)}>
                혼자 둘러보기
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
