import { useEffect } from 'react';
import { useHomeFarmStore } from '../game/homeFarm/homeFarmStore';
import { decoView } from '../game/homeFarm/homeFarmModel';
import { useProgressStore } from '../progress/progressStore';
import { useNetworkStore } from '../net/networkStore';
import { getVillageConnection } from '../net/villageConnection';

/**
 * 업데이트 21-A: 🎨 발코니 꾸미기 창 (집 주인이 뒤 난간 앞에서 `E`). 새 키 없음 — 모두 버튼 (휴대폰도 같다).
 * 울타리 색(무료) · 가구 놓기·치우기 · 밭 늘리기 · 친구 물 주기 허용. 가격·단계는 shared 표를 보여 줄 뿐이고,
 * 보내는 것은 색·자리·가구 종류뿐이다 (값·차감은 서버·DB). Esc·바깥 누르기로 닫기.
 */
export function BalconyDecoPanel() {
  const open = useHomeFarmStore((s) => s.decoOpen);
  const farm = useHomeFarmStore();
  const close = () => useHomeFarmStore.getState().setDecoOpen(false);
  const currency = useProgressStore((s) => s.progress?.currency ?? null);
  const online = useNetworkStore((s) => s.status === 'connected');
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        useHomeFarmStore.getState().setDecoOpen(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open]);
  if (!open) return null;
  const view = decoView(farm, currency);
  const conn = () => getVillageConnection();
  return (
    <div className="menu-backdrop" onClick={close}>
      <div className="hud-card admin-panel balcony-deco" role="dialog" aria-modal="true" aria-label="발코니 꾸미기" onClick={(e) => e.stopPropagation()}>
        <header className="admin-head">
          <h2>🎨 발코니 꾸미기</h2>
          <button type="button" className="message-close" onClick={close} aria-label="닫기">
            ✕
          </button>
        </header>

        <section className="bag-section" aria-label="울타리 색">
          <h3 className="bag-section-title">울타리 색 (무료)</h3>
          <div className="deco-fences">
            {view.fences.map((f) => (
              <button
                key={f.id}
                type="button"
                className={`deco-fence${f.selected ? ' selected' : ''}`}
                style={{ background: f.color }}
                aria-pressed={f.selected}
                aria-label={f.name}
                title={f.name}
                disabled={!online || f.selected}
                onClick={() => conn()?.homeFence(f.id)}
              />
            ))}
          </div>
        </section>

        <section className="bag-section" aria-label="발코니 가구">
          <h3 className="bag-section-title">가구 놓기</h3>
          <ul className="admin-list deco-slots">
            {view.slots.map((s) => (
              <li key={s.slot} className="bag-row">
                <span className="bag-emoji" aria-hidden>
                  {s.item?.emoji ?? '▫️'}
                </span>
                <div className="bag-row-main">
                  <strong>{s.item ? s.item.name : `${s.slot + 1}번 자리 (비어 있어요)`}</strong>
                  {!s.item && (
                    <div className="deco-shop">
                      {view.shop.map((g) => (
                        <button key={g.kind} type="button" className="small-button" disabled={!online || !g.affordable} onClick={() => conn()?.homeItem(s.slot, g.kind)} title={`${g.name} 🌰 ${g.price}`}>
                          {g.emoji} 🌰 {g.price}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                {s.item && (
                  <button type="button" className="small-button" disabled={!online} onClick={() => conn()?.homeItem(s.slot, null)}>
                    치우기
                  </button>
                )}
              </li>
            ))}
          </ul>
          <p className="admin-hint">치워도 도토리는 돌아오지 않아요. 가구는 걷는 길을 막지 않아요.</p>
        </section>

        <section className="bag-section" aria-label="밭 늘리기">
          <h3 className="bag-section-title">🌱 밭 ({view.plotCount}칸)</h3>
          {view.expand ? (
            <button type="button" className="small-button" disabled={!online || !view.expand.affordable} onClick={() => conn()?.homeExpand()}>
              {view.expand.label}
            </button>
          ) : (
            <p className="admin-hint">밭을 모두 늘렸어요! 🎉</p>
          )}
        </section>

        <section className="bag-section" aria-label="친구 물 주기">
          <h3 className="bag-section-title">🤝 친구 도움</h3>
          <button type="button" className="small-button" disabled={!online} aria-pressed={view.help} onClick={() => conn()?.homeHelpSet(!view.help)}>
            {view.help ? '켜져 있어요 (누르면 끄기)' : '꺼져 있어요 (누르면 켜기)'}
          </button>
          <p className="admin-hint">켜면 놀러 온 친구가 물만 대신 줄 수 있어요. 심기와 거두기는 나만 해요.</p>
        </section>
      </div>
    </div>
  );
}
