import { useEffect, useMemo, useState } from 'react';
import { GIFT_DAILY_LIMIT, GIFT_MAX_QUANTITY, GIFT_NOTE_MAX_LENGTH, chatLength, getCollectible, giftLabel, isGiftableItem, withJosa } from '@little-forest/shared';
import { useNetworkStore } from '../net/networkStore';
import { useProgressStore } from '../progress/progressStore';
import { useFriendsStore } from '../friends/friendsStore';
import { closeGiftPanel, giftTargets, sendGift } from '../friends/friendsActions';

/**
 * 업데이트 18: 선물하기 창. 가까이 있는 친구를 고르고 → 가방에서 물건을 고르고 → 개수·쪽지 → 건네기.
 * 친구 목록은 0.5초마다 다시 본다 (멀어지면 빠진다). 실제로 건넬 수 있는지는 서버·DB 가 정한다.
 */
export function GiftPanel() {
  const open = useFriendsStore((s) => s.giftOpen);
  if (!open) return null;
  return <GiftPanelBody initialTarget={open.target} />;
}

function GiftPanelBody({ initialTarget }: { initialTarget: string | null }) {
  const online = useNetworkStore((s) => s.status === 'connected');
  const inventory = useProgressStore((s) => s.progress?.inventory ?? null);
  const pending = useFriendsStore((s) => s.giftPending);
  const notice = useFriendsStore((s) => s.giftNotice);
  const [friends, setFriends] = useState(() => giftTargets());
  const [target, setTarget] = useState<string | null>(initialTarget);
  const [itemId, setItemId] = useState<string | null>(null);
  const [quantity, setQuantity] = useState(1);
  const [note, setNote] = useState('');

  useEffect(() => {
    const id = setInterval(() => setFriends(giftTargets()), 500);
    return () => clearInterval(id);
  }, []);
  // 고른 친구가 없거나 멀어졌으면 가장 가까운 친구로
  useEffect(() => {
    if (target && friends.some((f) => f.sessionId === target)) return;
    setTarget(friends[0]?.sessionId ?? null);
  }, [friends, target]);

  const items = useMemo(() => (inventory ?? []).filter((s) => isGiftableItem(s.itemId) && s.quantity > 0), [inventory]);
  const have = items.find((s) => s.itemId === itemId)?.quantity ?? 0;
  const max = Math.min(have, GIFT_MAX_QUANTITY);
  // 가방이 바뀌어 고른 개수보다 적어지면 맞춘다
  useEffect(() => {
    if (itemId && have === 0) setItemId(null);
    else if (quantity > Math.max(1, max)) setQuantity(Math.max(1, max));
  }, [itemId, have, max, quantity]);

  const friend = friends.find((f) => f.sessionId === target) ?? null;
  const noteLen = chatLength(note.trim());
  const canSend = online && !pending && !!friend && !!itemId && have >= quantity && noteLen <= GIFT_NOTE_MAX_LENGTH;

  return (
    <div className="menu-backdrop" onClick={closeGiftPanel}>
      <div className="hud-card admin-panel shop-panel gift-panel" role="dialog" aria-modal="true" aria-label="선물하기" onClick={(e) => e.stopPropagation()}>
        <header className="admin-head">
          <div className="shop-title">
            <h2>🎁 선물하기</h2>
            <span className="shop-keeper">가까이 있는 친구에게 가방 속 물건을 건네요</span>
          </div>
          <button type="button" className="message-close" onClick={closeGiftPanel} aria-label="닫기">
            ✕
          </button>
        </header>
        {!online && <div className="gate-notice error">연결이 끊겨 있어요. 다시 연결되면 선물할 수 있어요.</div>}

        <section className="gift-section" aria-label="받을 친구">
          <h3 className="gift-step">1. 받을 친구</h3>
          {friends.length === 0 ? (
            <p className="gift-empty">선물하려면 친구 가까이(몇 걸음 안) 가 주세요. 🐾</p>
          ) : (
            <div className="gift-friends" role="radiogroup" aria-label="받을 친구">
              {friends.map((f) => (
                <button
                  key={f.sessionId}
                  type="button"
                  role="radio"
                  aria-checked={f.sessionId === target}
                  className={`gift-chip${f.sessionId === target ? ' selected' : ''}`}
                  onClick={() => setTarget(f.sessionId)}
                >
                  {f.name}
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="gift-section gift-items-section" aria-label="줄 물건">
          <h3 className="gift-step">2. 줄 물건</h3>
          {inventory === null ? (
            <p className="gift-empty">가방을 불러오는 중이에요…</p>
          ) : items.length === 0 ? (
            <p className="gift-empty">가방이 비어 있어요. 꽃이나 열매를 모아 보세요!</p>
          ) : (
            <ul className="gift-items" role="listbox" aria-label="가방">
              {items.map((s) => {
                const def = getCollectible(s.itemId);
                const selected = s.itemId === itemId;
                return (
                  <li key={s.itemId}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={selected}
                      className={`gift-item${selected ? ' selected' : ''}`}
                      onClick={() => {
                        setItemId(s.itemId);
                        setQuantity(1);
                      }}
                      title={def?.name}
                    >
                      <span className="gift-item-emoji" aria-hidden>
                        {def?.emoji ?? '🎁'}
                      </span>
                      <span className="gift-item-name">{def?.name ?? s.itemId}</span>
                      <span className="gift-item-count">×{s.quantity}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="gift-section gift-bottom" aria-label="개수와 쪽지">
          <div className="gift-qty">
            <span className="gift-step">3. 개수</span>
            <button type="button" className="small-button" onClick={() => setQuantity((q) => Math.max(1, q - 1))} disabled={!itemId || quantity <= 1} aria-label="하나 덜">
              −
            </button>
            <b aria-live="polite">{quantity}</b>
            <button type="button" className="small-button" onClick={() => setQuantity((q) => Math.min(max, q + 1))} disabled={!itemId || quantity >= max} aria-label="하나 더">
              +
            </button>
            <span className="admin-meta">최대 {GIFT_MAX_QUANTITY}개</span>
          </div>
          <label className="gift-note">
            <span className="sr-only">쪽지</span>
            <input
              type="text"
              value={note}
              maxLength={GIFT_NOTE_MAX_LENGTH * 2}
              placeholder="짧은 쪽지 (없어도 돼요)"
              onChange={(e) => setNote(e.target.value)}
              onKeyDown={(e) => e.stopPropagation()}
              enterKeyHint="send"
            />
            <span className={`gift-note-count${noteLen > GIFT_NOTE_MAX_LENGTH ? ' over' : ''}`}>
              {noteLen}/{GIFT_NOTE_MAX_LENGTH}
            </span>
          </label>
          <button
            type="button"
            className="menu-item primary gift-send"
            disabled={!canSend}
            onClick={() => {
              if (friend && itemId && sendGift(friend.sessionId, itemId, quantity, note)) setNote('');
            }}
          >
            {pending
              ? '건네는 중…'
              : friend && itemId
                ? `${friend.name} 님에게 ${withJosa(giftLabel(itemId, quantity), '을/를')} 건네기`
                : '친구와 물건을 골라 주세요'}
          </button>
        </section>
        <p className={`shop-notice${notice ? (notice.ok ? ' ok' : ' error') : ''}`} aria-live="polite">
          {notice?.text ?? ''}
        </p>
        <p className="admin-hint gift-hint">선물은 하루에 {GIFT_DAILY_LIMIT}번까지 할 수 있어요. 바로 옆(몇 걸음 안)에 있는 친구에게만 건넬 수 있어요.</p>
      </div>
    </div>
  );
}

/** 받은 선물 카드 (화면 위쪽 가운데). 누르면 닫힌다 */
export function ReceivedGifts() {
  const received = useFriendsStore((s) => s.received);
  const dismiss = useFriendsStore((s) => s.dismissGift);
  const first = received[0];
  useEffect(() => {
    if (!first) return;
    const id = setTimeout(() => dismiss(first.id), 12000);
    return () => clearTimeout(id);
  }, [first, dismiss]);
  if (!first) return null;
  return (
    <div className="hud-card gift-card" role="status">
      <div className="gift-card-emoji" aria-hidden>
        🎁
      </div>
      <div className="gift-card-body">
        <div className="gift-card-title">
          {first.fromName} 님이 {withJosa(giftLabel(first.itemId, first.quantity), '을/를')} 선물했어요!
        </div>
        {first.note && <div className="gift-card-note">“{first.note}”</div>}
        <div className="gift-card-hint">가방에 넣었어요{received.length > 1 ? ` · 선물 ${received.length - 1}개 더` : ''}</div>
      </div>
      <button type="button" className="message-close" onClick={() => dismiss(first.id)} aria-label="닫기">
        ✕
      </button>
    </div>
  );
}
