import { useState } from 'react';
import { CURRENCY, OUTFIT_SLOTS, OUTFIT_SLOT_INFO, type OutfitSlot } from '@little-forest/shared';
import { useProgressStore } from '../progress/progressStore';
import { useOutfitStore } from '../outfits/outfitStore';
import { buyOutfit } from '../outfits/outfitActions';
import { outfitShopRows, previewOutfit } from '../outfits/outfitModel';
import { OutfitPreview } from './OutfitPreview';

/**
 * 업데이트 22-A: 포근이 상점 "👒 옷" 탭.
 * 줄을 누르면 내 캐릭터에 입혀 본다 (사지 않아도). 무료 옷은 처음부터 가짐, 산 옷은 "가짐" (되팔 수 없다).
 * 잔액·가진 옷은 서버가 보낸 값, 사기 버튼은 서버 답이 올 때까지 잠근다.
 */
export function OutfitShopTab({ disabled }: { disabled: boolean }) {
  const [slot, setSlot] = useState<OutfitSlot>('hat');
  const [tryId, setTryId] = useState<string | null>(null);
  const currency = useProgressStore((s) => s.progress?.currency ?? null);
  const worn = useOutfitStore((s) => s.outfit);
  const owned = useOutfitStore((s) => s.owned);
  const busy = useOutfitStore((s) => s.busy);
  const notice = useOutfitStore((s) => s.notice);
  const rows = outfitShopRows(slot, owned, currency);

  return (
    <div className="outfit-shop">
      <OutfitPreview outfit={previewOutfit(worn, tryId)} />
      <div className="outfit-slot-tabs" role="tablist" aria-label="옷 칸">
        {OUTFIT_SLOTS.map((s) => (
          <button key={s} type="button" role="tab" aria-selected={slot === s} onClick={() => setSlot(s)}>
            {OUTFIT_SLOT_INFO[s].emoji} {OUTFIT_SLOT_INFO[s].name}
          </button>
        ))}
      </div>
      <ul className="shop-rows">
        {rows.map(({ def, status, label }) => (
          <li key={def.id} className={`bag-row shop-row outfit-row${tryId === def.id ? ' trying' : ''}`}>
            <button type="button" className="outfit-try" onClick={() => setTryId(tryId === def.id ? null : def.id)} aria-pressed={tryId === def.id}>
              <span className="bag-emoji" aria-hidden>
                {def.emoji}
              </span>
              <span className="bag-row-main">
                <span className="bag-name">{def.name}</span>
                <span className="bag-qty">{tryId === def.id ? '입혀 보는 중' : '눌러서 입혀 보기'}</span>
              </span>
            </button>
            {status === 'free' || status === 'owned' ? (
              <span className="shop-price outfit-owned">{label}</span>
            ) : (
              <>
                <span className="shop-price">
                  {CURRENCY.emoji} {def.price}
                </span>
                <button type="button" className="small-button shop-action" disabled={disabled || busy || status === 'short'} onClick={() => buyOutfit(def.id)}>
                  {busy ? '확인 중…' : status === 'short' ? '도토리 부족' : '사기'}
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
      {notice && <p className={`outfit-notice ${notice.ok ? 'ok' : 'error'}`}>{notice.text}</p>}
    </div>
  );
}
