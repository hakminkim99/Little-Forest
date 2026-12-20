import { useEffect, useState } from 'react';
import { OUTFIT_SLOTS, OUTFIT_SLOT_INFO, type OutfitState } from '@little-forest/shared';
import { useNetworkStore } from '../net/networkStore';
import { useOutfitStore } from '../outfits/outfitStore';
import { wearOutfit } from '../outfits/outfitActions';
import { outfitChanged, outfitSummary, wearableOutfits } from '../outfits/outfitModel';
import { OutfitPreview } from './OutfitPreview';

/**
 * 업데이트 22-A: "👕 옷 입기" 창 (가방·Esc 메뉴에서 연다). 칸마다 가진 옷(무료 포함) 하나 또는 "벗기".
 * 고르는 동안은 미리보기에만 입히고, "입기"를 누르면 서버로 보낸다 → 성공하면 모두의 화면에 보인다.
 */
export function OutfitPanel() {
  const open = useOutfitStore((s) => s.panelOpen);
  if (!open) return null;
  return <OutfitPanelBody />;
}

function OutfitPanelBody() {
  const online = useNetworkStore((s) => s.status === 'connected');
  const worn = useOutfitStore((s) => s.outfit);
  const owned = useOutfitStore((s) => s.owned);
  const busy = useOutfitStore((s) => s.busy);
  const notice = useOutfitStore((s) => s.notice);
  const close = useOutfitStore((s) => s.closePanel);
  const [draft, setDraft] = useState<OutfitState>(worn);
  // 서버가 입은 옷을 바꿔 알려 오면 (입기 성공·다른 창) 고르던 것도 맞춘다
  useEffect(() => setDraft(worn), [worn]);

  const changed = outfitChanged(draft, worn);

  return (
    <div className="menu-backdrop" onClick={close}>
      <div className="hud-card admin-panel shop-panel outfit-panel" role="dialog" aria-modal="true" aria-label="옷 입기" onClick={(e) => e.stopPropagation()}>
        <header className="admin-head">
          <div className="shop-title">
            <h2>👕 옷 입기</h2>
            <span className="shop-keeper">{outfitSummary(worn)}</span>
          </div>
          <button type="button" className="message-close" onClick={close} aria-label="닫기">
            ✕
          </button>
        </header>
        {!online && <div className="gate-notice error">연결이 끊겨 있어요. 다시 연결되면 갈아입을 수 있어요.</div>}
        <OutfitPreview outfit={draft} />
        {OUTFIT_SLOTS.map((slot) => (
          <section key={slot} className="gift-section" aria-label={OUTFIT_SLOT_INFO[slot].name}>
            <h3 className="gift-step">
              {OUTFIT_SLOT_INFO[slot].emoji} {OUTFIT_SLOT_INFO[slot].name}
            </h3>
            <div className="gift-friends" role="radiogroup" aria-label={OUTFIT_SLOT_INFO[slot].name}>
              <button type="button" role="radio" aria-checked={draft[slot] === ''} className={`gift-chip${draft[slot] === '' ? ' selected' : ''}`} onClick={() => setDraft({ ...draft, [slot]: '' })}>
                벗기
              </button>
              {wearableOutfits(slot, owned).map((d) => (
                <button
                  key={d.id}
                  type="button"
                  role="radio"
                  aria-checked={draft[slot] === d.id}
                  className={`gift-chip${draft[slot] === d.id ? ' selected' : ''}`}
                  onClick={() => setDraft({ ...draft, [slot]: d.id })}
                >
                  {d.emoji} {d.name}
                </button>
              ))}
            </div>
          </section>
        ))}
        <p className="outfit-tip">더 많은 옷은 포근이 상점의 👒 옷 탭에서 살 수 있어요.</p>
        <div className="outfit-actions">
          <button type="button" className="small-button" disabled={!changed || busy} onClick={() => setDraft(worn)}>
            되돌리기
          </button>
          <button type="button" className="small-button shop-action" disabled={!online || !changed || busy} onClick={() => wearOutfit(draft)}>
            {busy ? '갈아입는 중…' : '입기'}
          </button>
        </div>
        {notice && <p className={`outfit-notice ${notice.ok ? 'ok' : 'error'}`}>{notice.text}</p>}
      </div>
    </div>
  );
}
