import { useEffect, useState } from 'react';
import { BOARD_COLORS, BOARD_COLOR_INFO, BOARD_DAILY_LIMIT, BOARD_TEXT_MAX_LENGTH, boardTimeAgo, chatLength, type BoardColor, type BoardPost } from '@little-forest/shared';
import { useNetworkStore } from '../net/networkStore';
import { useProgressStore } from '../progress/progressStore';
import { useFriendsStore } from '../friends/friendsStore';
import { closeBoard, deleteBoardPost, heartBoardPost, postToBoard } from '../friends/friendsActions';

/**
 * 업데이트 18: 마을 게시판. 쪽지 색을 고르고 80자까지 써서 붙인다. 누구나 하트를 누를 수 있고,
 * 쪽지는 붙인 사람(과 마을 관리자)만 뗄 수 있다. 목록은 서버가 보낸 그대로 (새것부터).
 */
export function BoardPanel() {
  const open = useFriendsStore((s) => s.boardOpen);
  if (!open) return null;
  return <BoardPanelBody />;
}

function BoardPanelBody() {
  const online = useNetworkStore((s) => s.status === 'connected');
  const posts = useFriendsStore((s) => s.posts);
  const loaded = useFriendsStore((s) => s.boardLoaded);
  const busy = useFriendsStore((s) => s.boardBusy);
  const pendingId = useFriendsStore((s) => s.boardPendingId);
  const notice = useFriendsStore((s) => s.boardNotice);
  const userId = useProgressStore((s) => s.userId);
  const role = useProgressStore((s) => s.role);
  const [text, setText] = useState('');
  const [color, setColor] = useState<BoardColor>('yellow');
  const [writing, setWriting] = useState(false);
  // "3분 전" 이 흘러가도록 30초마다 다시 그린다
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);
  // 내가 붙인 쪽지가 저장되면 입력칸을 비운다
  const [sentId, setSentId] = useState<string | null>(null);
  useEffect(() => {
    if (sentId && !pendingId) {
      if (notice?.ok) {
        setText('');
        setWriting(false);
      }
      setSentId(null);
    }
  }, [sentId, pendingId, notice]);

  const len = chatLength(text.trim());
  const canPost = online && !busy && len > 0 && len <= BOARD_TEXT_MAX_LENGTH;
  const mineToday = posts.filter((p) => p.userId === userId && now - p.createdAt < 24 * 3600_000).length;
  const submit = () => {
    if (!canPost) return;
    if (postToBoard(text.trim(), color)) setSentId(useFriendsStore.getState().boardPendingId);
  };

  return (
    <div className="menu-backdrop" onClick={closeBoard}>
      <div className="hud-card admin-panel shop-panel board-panel" role="dialog" aria-modal="true" aria-label="마을 게시판" onClick={(e) => e.stopPropagation()}>
        <header className="admin-head">
          <div className="shop-title">
            <h2>📌 마을 게시판</h2>
            <span className="shop-keeper">이웃에게 쪽지를 남겨요</span>
          </div>
          <button type="button" className="message-close" onClick={closeBoard} aria-label="닫기">
            ✕
          </button>
        </header>
        {!online && <div className="gate-notice error">연결이 끊겨 있어요. 다시 연결되면 쪽지를 붙일 수 있어요.</div>}

        {writing ? (
          <form
            className="board-write"
            style={{ background: BOARD_COLOR_INFO[color].paper, color: BOARD_COLOR_INFO[color].ink }}
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <textarea
              value={text}
              rows={2}
              maxLength={BOARD_TEXT_MAX_LENGTH * 2}
              placeholder="예) 내일 저녁에 연못에서 같이 낚시해요! 🎣"
              onChange={(e) => setText(e.target.value)}
              autoFocus
              aria-label="쪽지 내용"
            />
            <div className="board-write-row">
              <div className="board-colors" role="radiogroup" aria-label="쪽지 색">
                {BOARD_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    role="radio"
                    aria-checked={c === color}
                    aria-label={`${BOARD_COLOR_INFO[c].name} 쪽지`}
                    className={`board-color${c === color ? ' selected' : ''}`}
                    style={{ background: BOARD_COLOR_INFO[c].paper }}
                    onClick={() => setColor(c)}
                  />
                ))}
              </div>
              <span className={`gift-note-count${len > BOARD_TEXT_MAX_LENGTH ? ' over' : ''}`}>
                {len}/{BOARD_TEXT_MAX_LENGTH}
              </span>
            </div>
            <div className="board-write-row">
              <button type="button" className="small-button" onClick={() => setWriting(false)}>
                그만 쓰기
              </button>
              <button type="submit" className="small-button board-post-button" disabled={!canPost}>
                {pendingId ? '붙이는 중…' : '📌 붙이기'}
              </button>
            </div>
          </form>
        ) : (
          <button type="button" className="menu-item primary board-new" disabled={!online} onClick={() => setWriting(true)}>
            ✏️ 쪽지 쓰기 <span className="board-new-count">오늘 {Math.max(0, BOARD_DAILY_LIMIT - mineToday)}장 남음</span>
          </button>
        )}

        <div className="board-wall">
          {!loaded ? (
            <p className="gift-empty">쪽지를 불러오는 중이에요…</p>
          ) : posts.length === 0 ? (
            <p className="gift-empty">아직 붙은 쪽지가 없어요. 첫 쪽지를 남겨 보세요! 🌱</p>
          ) : (
            <ul className="board-notes">
              {posts.map((p, i) => (
                <BoardNote key={p.id} post={p} index={i} now={now} selfUserId={userId} canDelete={p.userId === userId || role === 'owner'} disabled={!online || busy} />
              ))}
            </ul>
          )}
        </div>
        <p className={`shop-notice${notice ? (notice.ok ? ' ok' : ' error') : ''}`} aria-live="polite">
          {notice?.text ?? ''}
        </p>
      </div>
    </div>
  );
}

function BoardNote({ post, index, now, selfUserId, canDelete, disabled }: { post: BoardPost; index: number; now: number; selfUserId: string | null; canDelete: boolean; disabled: boolean }) {
  const info = BOARD_COLOR_INFO[post.color] ?? BOARD_COLOR_INFO.yellow;
  const hearted = !!selfUserId && post.hearts.includes(selfUserId);
  // 쪽지마다 살짝 다른 기울기 (id 로 정해서 다시 그려도 같다)
  const tilt = ((post.id.charCodeAt(0) + post.id.charCodeAt(1) + index) % 5) - 2;
  // 떼기는 한 번 더 눌러야 (잘못 눌러 떼지 않게). 3초 지나면 돌아온다
  const [confirm, setConfirm] = useState(false);
  useEffect(() => {
    if (!confirm) return;
    const id = setTimeout(() => setConfirm(false), 3000);
    return () => clearTimeout(id);
  }, [confirm]);
  return (
    <li className="board-note" style={{ background: info.paper, color: info.ink, transform: `rotate(${tilt * 0.6}deg)` }}>
      <span className="board-pin" aria-hidden>
        📌
      </span>
      <p className="board-note-text">{post.text}</p>
      <div className="board-note-foot">
        <span className="board-note-who">
          {post.name || '이웃'} · {boardTimeAgo(post.createdAt, now)}
        </span>
        <span className="board-note-actions">
          <button
            type="button"
            className={`board-heart${hearted ? ' on' : ''}`}
            disabled={disabled}
            onClick={() => heartBoardPost(post.id)}
            aria-pressed={hearted}
            aria-label={hearted ? '하트 거두기' : '하트 보내기'}
          >
            {hearted ? '💗' : '🤍'} {post.hearts.length > 0 ? post.hearts.length : ''}
          </button>
          {canDelete && (
            <button
              type="button"
              className={`board-delete${confirm ? ' confirm' : ''}`}
              disabled={disabled}
              onClick={() => {
                if (!confirm) return setConfirm(true);
                setConfirm(false);
                deleteBoardPost(post.id);
              }}
              aria-label={confirm ? '한 번 더 누르면 쪽지를 떼요' : '쪽지 떼기'}
            >
              {confirm ? '정말 뗄까요?' : '떼기'}
            </button>
          )}
        </span>
      </div>
    </li>
  );
}
