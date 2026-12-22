import { emptyFriend, getVillager } from '@little-forest/shared';
import { useProgressStore } from '../progress/progressStore';
import { useFriendshipStore } from '../friendship/friendshipStore';
import { giveVillagerGift } from '../friendship/friendshipActions';
import { villagerGiftOptions } from '../friendship/friendshipModel';

/**
 * 업데이트 26-B: 주민에게 줄 선물 고르기 (대화 끝의 "🎁 선물하기"). 누르면 1개를 바로 건넨다.
 * 알아낸 좋아하는 것에는 ❤. 실제로 줄 수 있는지는 서버·DB 가 정한다. Esc·바깥 누르기로 닫기.
 */
export function VillagerGiftPicker() {
  const villagerId = useFriendshipStore((s) => s.giftFor);
  const friends = useFriendshipStore((s) => s.friends);
  const pending = useFriendshipStore((s) => s.pending !== null);
  const notice = useFriendshipStore((s) => s.notice);
  const close = useFriendshipStore((s) => s.closeGift);
  const inventory = useProgressStore((s) => s.progress?.inventory);
  if (!villagerId) return null;
  const options = villagerGiftOptions(inventory ?? [], friends.find((f) => f.villagerId === villagerId) ?? emptyFriend(villagerId));
  return (
    <div className="menu-backdrop" onClick={close}>
      <div className="hud-card admin-panel seed-picker villager-gift" role="dialog" aria-modal="true" aria-label="주민에게 줄 선물 고르기" onClick={(e) => e.stopPropagation()}>
        <header className="admin-head">
          <h2>🎁 {getVillager(villagerId)?.name}에게 무엇을 줄까요?</h2>
          <button type="button" className="message-close" onClick={close} aria-label="닫기">
            ✕
          </button>
        </header>
        {options.length === 0 ? (
          <p className="admin-empty">가방에 선물할 것이 없어요.</p>
        ) : (
          <ul className="seed-picker-list villager-gift-list">
            {options.map((o) => (
              <li key={o.itemId}>
                <button type="button" className="seed-picker-choice" disabled={pending} onClick={() => giveVillagerGift(o.itemId)}>
                  <span className="seed-picker-emoji" aria-hidden>
                    {o.emoji}
                  </span>
                  <span className="seed-picker-name">
                    {o.name}
                    {o.loved && <span className="gift-loved" aria-label="좋아하는 선물"> ♥</span>}
                  </span>
                  <span className="seed-picker-count">{o.quantity}개</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {notice && <p className="shop-notice error">{notice}</p>}
        <p className="admin-hint">주민마다 하루에 한 번, 하나씩 줄 수 있어요. 좋아하는 걸 주면 더 많이 친해져요.</p>
      </div>
    </div>
  );
}
