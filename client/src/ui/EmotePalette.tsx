import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { EMOTES, EMOTE_INFO, type Emote } from '@little-forest/shared';
import { useNetworkStore } from '../net/networkStore';
import { getVillageConnection } from '../net/villageConnection';
import { useSocialStore } from '../social/socialStore';
import { fitEmoteMenu } from './emoteMenuFit';
import { useCompactHud } from './compactHud';
import { enqueueToasts, toastShowMs, type QueuedToast } from './compactModel';
import { useHudPopup } from './hudPopup';

/** 감정 표현 보내기 (단축키 1~7 과 버튼이 같이 씀) */
export function sendEmote(emote: Emote): void {
  const connection = getVillageConnection();
  if (!connection || useNetworkStore.getState().status !== 'connected') {
    useSocialStore.getState().toast('마을 서버와 연결되어 있을 때만 감정 표현을 보여 줄 수 있어요.', 'warn');
    return;
  }
  connection.sendEmote(emote);
}

/** 오른쪽 아래 감정 표현 버튼. 누르면 7가지 표현이 펼쳐진다. */
export function EmotePalette() {
  const [open, setOpen] = useHudPopup('emote');
  const menuRef = useRef<HTMLDivElement>(null);

  // 펼칠 때와 화면 크기·방향이 바뀔 때마다 메뉴가 화면 안에 다 보이게 자리를 다시 잡는다
  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!open || !el) return;
    const place = () => {
      el.style.right = '';
      el.style.maxHeight = '';
      const r = el.getBoundingClientRect();
      // 펼침 애니메이션(오른쪽 아래 모서리 기준 scale) 중에도 원래 크기로 계산한다
      const width = el.offsetWidth;
      const height = el.offsetHeight;
      const fit = fitEmoteMenu({ left: r.right - width, right: r.right, top: r.bottom - height, height }, window.innerWidth);
      if (fit.shiftX) el.style.right = `${-fit.shiftX}px`;
      if (fit.maxHeight !== null) el.style.maxHeight = `${fit.maxHeight}px`;
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [open]);

  return (
    <div className="emote-palette" data-hud-popup="emote">
      {open && (
        <div ref={menuRef} className="hud-card emote-grid" role="menu" aria-label="감정 표현">
          {EMOTES.map((emote, i) => (
            <button
              key={emote}
              type="button"
              role="menuitem"
              className="emote-item"
              onClick={() => {
                sendEmote(emote);
                setOpen(false);
              }}
              title={`${EMOTE_INFO[emote].name} (${i + 1})`}
            >
              <span className="emote-item-emoji" aria-hidden>
                {EMOTE_INFO[emote].emoji}
              </span>
              <span className="emote-item-name">{EMOTE_INFO[emote].name}</span>
              <kbd>{i + 1}</kbd>
            </button>
          ))}
        </div>
      )}
      <button
        type="button"
        className={open ? 'hud-card emote-toggle open' : 'hud-card emote-toggle'}
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-label="감정 표현 열기"
      >
        😊
      </button>
    </div>
  );
}

/** 화면 위쪽 가운데 짧은 알림 (인사 받음, 채팅 거절 이유 등) */
export function SocialToasts() {
  return useCompactHud() ? <OneByOneToasts /> : <StackedToasts />;
}

/** 업데이트 26-0: 휴대폰 — 한 번에 하나씩 차례로 (기다리는 알림이 있으면 빨리 넘긴다) */
function OneByOneToasts() {
  const toasts = useSocialStore((s) => s.toasts);
  const [showing, setShowing] = useState<QueuedToast | null>(null);
  const [queue, setQueue] = useState<QueuedToast[]>([]);
  const lastId = useRef(0);

  useEffect(() => {
    const newest = toasts.reduce((m, t) => Math.max(m, t.id), lastId.current);
    if (newest === lastId.current) return;
    const before = lastId.current;
    lastId.current = newest;
    setQueue((q) => enqueueToasts(q, toasts, before, showing));
  }, [toasts, showing]);

  const waiting = queue.length;
  useEffect(() => {
    if (!showing) {
      const first = queue[0];
      if (first) {
        setShowing(first);
        setQueue((q) => q.slice(1));
      }
      return;
    }
    const id = setTimeout(() => setShowing(null), toastShowMs(waiting));
    return () => clearTimeout(id);
  }, [showing, waiting]);

  if (!showing) return null;
  return (
    <div className="social-toasts" aria-live="polite">
      <div key={showing.id} className={`hud-card social-toast tone-${showing.tone}`}>
        {showing.text}
      </div>
    </div>
  );
}

function StackedToasts() {
  const toasts = useSocialStore((s) => s.toasts);
  if (!toasts.length) return null;
  return (
    <div className="social-toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`hud-card social-toast tone-${t.tone}`}>
          {t.text}
        </div>
      ))}
    </div>
  );
}
