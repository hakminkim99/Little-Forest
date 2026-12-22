import { useNetworkStore } from '../net/networkStore';
import { useCollectionStore } from '../collection/collectionStore';
import { setTitle } from '../collection/collectionActions';
import { useFriendshipStore } from '../friendship/friendshipStore';
import { friendToday } from '../friendship/friendshipActions';
import { friendRows } from '../friendship/friendshipModel';

/** 업데이트 26-B: 가방 → 도감 → "주민". ♥ · 다음 단계까지 · 알아낸 좋아하는 것 · ♥5 칭호 달기 */
export function VillagerFriendsList() {
  const online = useNetworkStore((s) => s.status === 'connected');
  const loaded = useFriendshipStore((s) => s.loaded);
  const friends = useFriendshipStore((s) => s.friends);
  const claimed = useCollectionStore((s) => s.claimed);
  const active = useCollectionStore((s) => s.activeTitle);
  const busy = useCollectionStore((s) => s.busy);
  const notice = useCollectionStore((s) => s.notice);
  if (!loaded) return <p className="admin-empty">{online ? '불러오는 중…' : '마을 서버에 연결되면 볼 수 있어요.'}</p>;
  return (
    <>
      <p className="admin-hint">매일 이야기하고, 선물하고, 부탁을 들어주면 친해져요. ♥는 줄어들지 않아요.</p>
      <ul className="admin-list villager-friends">
        {friendRows(friends, friendToday()).map((r) => (
          <li key={r.id} className="bag-row">
            <span className="bag-emoji" aria-hidden>
              {r.emoji}
            </span>
            <div className="bag-row-main">
              <strong>{r.name}</strong>
              <span className="pet-affinity">
                <span className="pet-affinity-hearts" aria-label={`친밀도 ${r.level}단계`}>
                  {r.hearts}
                </span>
                <span className="pet-affinity-bar" aria-hidden>
                  <span style={{ width: `${Math.round(r.ratio * 100)}%` }} />
                </span>
                <span>{r.nextText}</span>
              </span>
              <span className="villager-favorites">
                좋아하는 것:{' '}
                {r.found.map((f) => (
                  <span key={f.itemId} className="villager-favorite">
                    {f.emoji} {f.name}
                  </span>
                ))}
                {r.unknown > 0 && (
                  <span className="villager-favorite unknown" aria-label={`아직 모르는 것 ${r.unknown}가지`}>
                    {Array(r.unknown).fill('?').join(' ')}
                  </span>
                )}
              </span>
              {r.giftedToday && <span className="admin-meta">🎁 오늘 선물했어요</span>}
              {claimed.includes(r.title.id) && (
                <span className="villager-title">
                  「{r.title.emoji} {r.title.title}」{' '}
                  {active === r.title.id ? (
                    <span className="admin-meta">달고 있어요 ✨</span>
                  ) : (
                    <button type="button" className="small-button" disabled={!online || busy} onClick={() => setTitle(r.title.id)}>
                      달기
                    </button>
                  )}
                </span>
              )}
            </div>
          </li>
        ))}
      </ul>
      {notice && <p className={`shop-notice ${notice.ok ? 'ok' : 'error'}`}>{notice.text}</p>}
    </>
  );
}
