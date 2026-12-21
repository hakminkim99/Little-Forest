import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useProgressStore } from '../progress/progressStore';
import { CHAT_MAX_LENGTH, CHAT_MIN_INTERVAL_MS, SPECIES_INFO, chatLength, giftLabel, isSpecies, magicSwordNotice, withJosa, sanitizeChatText, type SocialEvent } from '@little-forest/shared';
import { useNetworkStore } from '../net/networkStore';
import { getVillageConnection } from '../net/villageConnection';
import { isVisibleLine, useSocialStore } from '../social/socialStore';
import { useCompactHud } from './compactHud';

/** 게임 중 Enter 키로 채팅 입력창에 들어가기 위한 연결점 */
let focusChatInput: (() => void) | null = null;
export function focusChat(): boolean {
  if (!focusChatInput) return false;
  focusChatInput();
  return true;
}

/** 맨 아래에서 이만큼 안쪽이면 "맨 아래를 보고 있다"고 본다 */
const STICK_PX = 24;

/**
 * 왼쪽 아래 작은 채팅창.
 * - 같은 마을 사람의 채팅 + 입장·퇴장·인사 알림 (모두 서버가 보낸 것만 표시)
 * - 새 메시지가 오면 맨 아래(최신)로 내려간다. 위로 올려 읽는 중이면 그대로 두고 "새 메시지" 버튼을 띄운다.
 * - 접으면 한 줄짜리 버튼만 남아 화면을 가리지 않는다.
 */
export function ChatWindow() {
  const lines = useSocialStore((s) => s.lines);
  const muted = useProgressStore((s) => s.settings.mutedUserIds);
  const status = useNetworkStore((s) => s.status);
  const selfSessionId = useNetworkStore((s) => s.selfSessionId);
  const online = status === 'connected';
  // 채팅창 펼침/접힘은 계정 설정으로 저장된다
  const savedOpen = useProgressStore((s) => s.settings.chatOpen);
  // 업데이트 13: 휴대폰에서는 화면을 가리지 않게 처음엔 접어 두고, 펼침 상태를 계정 설정(컴퓨터와 같이 씀)에 저장하지 않는다
  const compact = useCompactHud();
  const [phoneOpen, setPhoneOpen] = useState(false);
  const open = compact ? phoneOpen : savedOpen;
  const setOpen = (value: boolean) => {
    if (compact) {
      setPhoneOpen(value);
      return;
    }
    if (useProgressStore.getState().settings.chatOpen !== value) useProgressStore.getState().updateSettings((st) => ({ ...st, chatOpen: value }));
  };
  const [text, setText] = useState('');
  const [unread, setUnread] = useState(0);
  const [stuck, setStuck] = useState(true);
  const listRef = useRef<HTMLUListElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const seen = useRef(0);
  const lastSentAt = useRef(0);

  const visible = useMemo(() => lines.filter((l) => isVisibleLine(l, muted, selfSessionId)), [lines, muted, selfSessionId]);
  const lastId = visible.at(-1)?.id ?? 0;

  // Enter 키로 채팅창 열고 입력창에 커서
  useEffect(() => {
    focusChatInput = () => {
      setOpen(true);
      requestAnimationFrame(() => inputRef.current?.focus());
    };
    return () => {
      focusChatInput = null;
    };
    // setOpen 은 compact(휴대폰 화면인지)에 따라서만 달라진다
  }, [compact]);

  // 새 줄이 오면: 맨 아래를 보고 있었으면 따라 내려가고, 아니면 안 읽은 수만 센다
  useLayoutEffect(() => {
    const el = listRef.current;
    const newCount = visible.filter((l) => l.id > seen.current).length;
    seen.current = Math.max(seen.current, lastId);
    if (!open) {
      if (newCount) setUnread((n) => n + newCount);
      return;
    }
    if (!el) return;
    if (stuck) el.scrollTop = el.scrollHeight;
    else if (newCount) setUnread((n) => n + newCount);
  }, [lastId, visible.length]);

  // 펼칠 때는 항상 최신으로
  useLayoutEffect(() => {
    if (!open) return;
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
    setStuck(true);
    setUnread(0);
  }, [open]);

  const onScroll = () => {
    const el = listRef.current;
    if (!el) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < STICK_PX;
    setStuck(atBottom);
    if (atBottom) setUnread(0);
  };

  const jumpToLatest = () => {
    const el = listRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    setStuck(true);
    setUnread(0);
  };

  const length = chatLength(text);
  const tooLong = length > CHAT_MAX_LENGTH;

  const send = () => {
    const checked = sanitizeChatText(text);
    if (!checked.ok) {
      // 빈 메시지에서 Enter → 입력을 끝내고 게임으로 돌아감
      if (!text.trim()) inputRef.current?.blur();
      else useSocialStore.getState().toast(checked.reason, 'warn');
      return;
    }
    // 너무 빨리 연달아 보내면 서버가 거절하므로, 입력한 글이 날아가지 않게 여기서 먼저 막는다 (최종 판단은 서버)
    if (performance.now() - lastSentAt.current < CHAT_MIN_INTERVAL_MS) {
      useSocialStore.getState().toast('조금 천천히 보내 주세요.', 'warn');
      return;
    }
    if (!getVillageConnection()?.sendChat(checked.text)) {
      useSocialStore.getState().toast('마을 서버와 연결되어 있을 때만 채팅할 수 있어요.', 'warn');
      return;
    }
    lastSentAt.current = performance.now();
    setText('');
    jumpToLatest();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return; // 한글 조합 중 Enter 는 글자 확정용
    if (e.key === 'Enter') {
      e.preventDefault();
      send();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      inputRef.current?.blur();
    }
  };

  if (!open) {
    return (
      <button type="button" className="hud-card chat-collapsed" onClick={() => setOpen(true)} aria-label="채팅창 펼치기">
        💬 <span className="chat-collapsed-label">채팅</span>
        {unread > 0 && <span className="chat-unread">{unread > 99 ? '99+' : unread}</span>}
      </button>
    );
  }

  return (
    <section className="hud-card chat-window" aria-label="마을 채팅">
      <header className="chat-head">
        <span>💬 마을 채팅</span>
        <button type="button" className="chat-fold" onClick={() => setOpen(false)} aria-label="채팅창 접기">
          ▾
        </button>
      </header>
      <ul className="chat-list" ref={listRef} onScroll={onScroll} aria-live="polite">
        {visible.length === 0 && <li className="chat-empty">아직 조용해요. 먼저 인사해 볼까요?</li>}
        {visible.map((e) => (
          <ChatLine key={e.id} event={e} />
        ))}
      </ul>
      {!stuck && unread > 0 && (
        <button type="button" className="chat-new" onClick={jumpToLatest}>
          새 메시지 {unread}개 ↓
        </button>
      )}
      <div className="chat-input-row">
        <input
          ref={inputRef}
          className="chat-input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          disabled={!online}
          placeholder={online ? 'Enter 로 채팅 (Esc 로 나가기)' : '서버에 연결되면 채팅할 수 있어요'}
          aria-label="채팅 입력"
          aria-invalid={tooLong}
          autoComplete="off"
          spellCheck={false}
        />
        <span className={tooLong ? 'chat-count over' : 'chat-count'} aria-label={`${length}/${CHAT_MAX_LENGTH}자`}>
          {length}/{CHAT_MAX_LENGTH}
        </span>
        <button type="button" className="chat-send" onClick={send} disabled={!online || !text.trim() || tooLong}>
          보내기
        </button>
      </div>
    </section>
  );
}

function speciesEmoji(species: string): string {
  return isSpecies(species) ? SPECIES_INFO[species].emoji : '🐾';
}

function ChatLine({ event }: { event: SocialEvent }) {
  const selfSessionId = useNetworkStore((s) => s.selfSessionId);
  const mine = event.sessionId === selfSessionId;
  if (event.kind === 'chat') {
    return (
      <li className={mine ? 'chat-line mine' : 'chat-line'}>
        <span className="chat-icon" aria-hidden>
          {speciesEmoji(event.species)}
        </span>
        <span className="chat-body">
          <b className="chat-name">{event.name}</b>
          <span className="chat-text">{event.text}</span>
        </span>
      </li>
    );
  }
  let text = '';
  if (event.kind === 'join') text = `🌱 ${event.name} 님이 마을에 왔어요`;
  else if (event.kind === 'leave') text = `🍂 ${event.name} 님이 집으로 돌아갔어요`;
  else if (event.kind === 'greet') {
    const to = event.targetSessionId === selfSessionId ? '나' : `${event.targetName ?? '친구'} 님`;
    text = `👋 ${mine ? '내가' : `${event.name} 님이`} ${to}에게 인사했어요`;
  } else if (event.kind === 'gift') {
    // 업데이트 18: 선물 (쪽지 내용은 받은 사람에게만 간다)
    const to = event.targetSessionId === selfSessionId ? '나' : `${event.targetName ?? '친구'} 님`;
    const what = event.itemId ? withJosa(giftLabel(event.itemId, event.quantity ?? 1), '을/를') : '선물을';
    text = `🎁 ${mine ? '내가' : `${event.name} 님이`} ${to}에게 ${what} 선물했어요`;
  } else if (event.kind === 'magicsword') {
    // 업데이트 23-D: 마검 탄생
    text = magicSwordNotice(event.name);
  }
  return <li className="chat-line system">{text}</li>;
}
